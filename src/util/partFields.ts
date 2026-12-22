import { BadRequestException } from '@nestjs/common';

/**
 * color, texture and finish are multi-select: each holds an ARRAY.
 *
 * They did not always. `color` was a single object and `texture` a single string, so
 * the collection holds both shapes - every product written before this change still
 * carries the old one. A migration converts them
 * (scripts/migrations/2026-10-26-product-multiselect.js), but the readers below keep
 * tolerating the old shape anyway: a mobile app that has not been updated still sends
 * a bare string, and nothing here should throw on data it wrote yesterday.
 *
 * So: normalise on the way in and on the way out, and never assume the array.
 */

export interface ColorOption {
  Id?: string;
  name?: string;
  colorCode?: string;
}

/** Anything -> string[]. `"Textured"` -> `["Textured"]`, absent/blank -> `[]`. */
export function toStringArray(value: any): string[] {
  if (value === undefined || value === null) return [];
  const raw = Array.isArray(value) ? value : [value];
  return raw
    .filter((v) => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v !== '');
}

/**
 * texture / finish for a RESPONSE: like toStringArray, but text holding several names
 * comes back as several names. `"Carpet, Gloss"` -> `["Carpet", "Gloss"]`.
 *
 * Since 2026-12-04 AdminAPI saves several textures on a part made by the ORIGINAL app as
 * one comma-joined text value, because that app reads texture as text; a revise from the
 * admin panel had already been storing "Carpet,Gloss" (12 such parts on staging). Read
 * with toStringArray, either one is a single tag called "Carpet, Gloss".
 *
 * Safe because no Texture or Finish name contains a comma - checked on both databases'
 * OtherInfo lists and stored values, 2026-12-07. Repeats are dropped, ignoring case.
 *
 * Responses only. What the app sends is already one name per element and is stored as
 * sent (toStringArray), so a name typed under "Other" is never cut up on its way in.
 */
export function toNameList(value: any): string[] {
  const out: string[] = [];
  for (const item of toStringArray(value)) {
    for (const part of item.split(',')) {
      const name = part.trim();
      if (name !== '' && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
    }
  }
  return out;
}

/**
 * Anything -> object[]. A single `{Id, name, colorCode}` becomes `[{...}]`.
 *
 * `{}` is the old "no colour" value (product.service wrote it as the empty case) and
 * must come back as `[]`, not `[{}]` - otherwise the app renders an empty swatch.
 */
export function toObjectArray(value: any): ColorOption[] {
  if (value === undefined || value === null) return [];
  const raw = Array.isArray(value) ? value : [value];
  return raw.filter((v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0);
}

/**
 * Anything -> a number rounded to 2 decimal places, or undefined when not supplied.
 *
 * DECIMAL, not integer. A box measured at 12.5 inches has to stay 12.5: truncating it
 * loses half an inch silently, and these values feed shipping sizes, so the mistake
 * surfaces as a wrong quote rather than an error anybody can see.
 *
 * Rounding to 2 places is a guard, not a precision limit. Real dimensions land on .5,
 * .25 and .75, which are exact in binary floating point - but a value arriving as
 * 12.300000000000001 from a client's own arithmetic would otherwise be stored that way
 * and then shown to someone.
 *
 * undefined (not zero) for absent, so an app that does not send weights yet leaves the
 * stored value alone rather than overwriting it with 0.
 */
export function toNumber(value: any): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.round(n * 100) / 100;
}

/** The five measurement fields, normalised. Keys absent from the input stay absent. */
export function measurementFields(input: any): Record<string, number> {
  // `Height` is accepted as well as `height`: the API spec was written with a capital H
  // while the other four are lowercase. Stored as `height` either way.
  const sources: Array<[string, any]> = [
    ['lbs', input.lbs],
    ['oz', input.oz],
    ['length', input.length],
    ['width', input.width],
    ['height', input.height !== undefined ? input.height : input.Height],
  ];
  const out: Record<string, number> = {};
  for (const [key, raw] of sources) {
    const n = toNumber(raw);
    if (n !== undefined) out[key] = n;
  }
  return out;
}

/**
 * Type checking only - values are NOT checked against the OtherInfo lists.
 *
 * They cannot be: Texture and Finish both carry an "Other" option whose whole purpose
 * is to let a user type something that is not in the list. Rejecting unknown values
 * would break the feature that option exists for.
 *
 * What this does catch is a client sending the wrong SHAPE, which would otherwise be
 * stored and only surface later as a rendering bug on someone's screen.
 */
export function validatePartFields(input: any): void {
  const bad: string[] = [];

  for (const key of ['texture', 'finish']) {
    const v = input[key];
    if (v === undefined || v === null) continue;
    // A bare string is the OLD shape, still accepted - normalised by toStringArray.
    if (typeof v === 'string') continue;
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
      bad.push(`${key} must be an array of strings`);
    }
  }

  const color = input.color;
  if (color !== undefined && color !== null) {
    const isOldShape = !Array.isArray(color) && typeof color === 'object';
    if (!isOldShape) {
      if (!Array.isArray(color) || color.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) {
        bad.push('color must be an array of objects');
      }
    }
  }

  for (const key of ['lbs', 'oz', 'length', 'width', 'height', 'Height']) {
    const v = input[key];
    if (v === undefined || v === null || v === '') continue;
    if (!Number.isFinite(Number(v))) bad.push(`${key} must be a number`);
    else if (Number(v) < 0) bad.push(`${key} must not be negative`);
    // eBay's WeightMinor is 0-15: sixteen ounces is a pound, and a listing carries
    // the two as separate fields. Anything above 15 is not a weight eBay can hold,
    // so it is normalised or refused on the way out and our record stops matching
    // the listing. The admin panel already refuses it (ShippingDetailsTab.tsx,
    // `ozInvalid = ozNum > 15`); the phone did not, which is how part 21997867 came
    // to be stored as 25 lbs 35 oz - a weight that actually means 27 lbs 3 oz, and
    // matched nothing on eBay.
    else if (key === 'oz' && Number(v) > 15) bad.push('oz must be 15 or less - 16 oz is a pound');
  }

  if (bad.length) throw new BadRequestException(bad.join('; '));
}

/**
 * Activity-log entries derived on the SERVER, for fields the mobile app does not
 * report changes for.
 *
 * The history list is built from whatever the client sends in `changes` - it arrives
 * pre-formatted as "before -> after" and the API only records it. That means a field
 * the app does not know about is silently absent from a part's history, which is what
 * happened to finish and the five measurements when they were added.
 *
 * Deriving them here instead of waiting for an app release also makes them impossible
 * to skip: a client that forgets, or an older version still in the field, still
 * produces a complete history.
 *
 * The existing eleven types are deliberately NOT derived - the app already sends them,
 * and computing them here as well would log every change twice.
 */
export interface ActivityChange {
  Id: number;
  name: string;
  value: string;
  colorValue: any[];
}

/**
 * Ids continue past the ones the app already uses.
 *
 * These Ids are the server's, and where the app disagrees the server wins - see
 * mergeActivityChanges below for why that is not merely a preference. The app numbers
 * Finish 13, which is Lbs here, so letting the app's number through would file Finish
 * rows under Lbs and make both filters wrong.
 */
const DERIVED_FIELDS: Array<{ Id: number; name: string; key: string; list: boolean }> = [
  { Id: 12, name: 'Finish', key: 'finish', list: true },
  { Id: 13, name: 'Lbs', key: 'lbs', list: false },
  { Id: 14, name: 'Oz', key: 'oz', list: false },
  { Id: 15, name: 'Length', key: 'length', list: false },
  { Id: 16, name: 'Width', key: 'width', list: false },
  { Id: 17, name: 'Height', key: 'height', list: false },
];

/** "NA" for absent, matching what the app sends for an empty previous value. */
function display(value: any, list: boolean): string {
  if (list) {
    const items = toStringArray(value);
    return items.length ? items.join(',') : 'NA';
  }
  const n = toNumber(value);
  return n === undefined ? 'NA' : String(n);
}

/**
 * One entry per field that actually changed. A key the request did not send means
 * "leave it alone", not "cleared", so it produces no entry.
 */
/** The fields the SERVER records. An entry the app sends for one of these is dropped. */
const DERIVED_NAMES = new Set(DERIVED_FIELDS.map((f) => f.name.toLowerCase()));

/**
 * Quantity rows the server writes itself (2026-12-17: a restock logged no available or eBay
 * quantity change). Ids 18 and 19 are Part Number and Brand (AdminAPI), so these are 20 and 21.
 *
 * The server writes them because only it knows the final figures: an eBay revise moves the
 * available quantity again (total - eBay - website), after the app has sent its changes. The
 * app's own "Available Quantity" row is dropped by mergeActivityChanges; it was filed under
 * Id 15, which is Length.
 */
export const AVAILABLE_QUANTITY_ACTIVITY = { Id: 20, name: 'Available Quantity' };
export const EBAY_QUANTITY_ACTIVITY = { Id: 21, name: 'eBay Quantity' };

/**
 * The app's own "Quantity" row (Id 2) is dropped too (2026-12-22). A mobile save changes
 * stock only by adding partQuantity, and the server already logs that as Available Quantity,
 * so the app's row logged the same restock a second time: on staging, one save wrote
 * "Quantity 0 -> 3" and "Available Quantity 2 -> 3". The server's row is the one kept,
 * because it holds the real before and after.
 *
 * MobileAPI only. The website's Edit Quantity still writes Id 2 through AdminAPI.
 */
const APP_QUANTITY_NAME = 'quantity';
const SERVER_QUANTITY_NAMES = new Set(
  [AVAILABLE_QUANTITY_ACTIVITY.name, EBAY_QUANTITY_ACTIVITY.name, APP_QUANTITY_NAME].map((n) => n.toLowerCase()),
);

/** One "before -> after" quantity row, or none when the figure did not move. */
export function quantityActivity(kind: { Id: number; name: string }, before: any, after: any): ActivityChange[] {
  const from = Number(before) || 0;
  const to = Number(after) || 0;
  return from === to ? [] : [{ Id: kind.Id, name: kind.name, value: `${from} -> ${to}`, colorValue: [] }];
}

/**
 * One history row per change, however many copies arrive.
 *
 * The app sends its own `changes`, and these six fields are also derived here from the
 * record as it was before the update. Finish is in BOTH, so concatenating the two wrote
 * it twice - visible in the history as the same change a second apart in spelling,
 * "Primer, Textured" from the app against "Primer,Textured" from here.
 *
 * The server's copy is the one kept, and not by preference. The app numbers Finish 13,
 * which is Lbs in DERIVED_FIELDS, so the app's row lands under the wrong activityId:
 * filtering Lbs returns Finish changes and filtering Finish misses them. Normalising
 * here fixes both without waiting for an app release, and an app that keeps sending
 * Finish is then harmless rather than damaging.
 *
 * Matched on NAME, because the Ids are exactly what the two sides disagree about.
 */
export function mergeActivityChanges(
  appChanges: any,
  derived: ActivityChange[],
): ActivityChange[] {
  const fromApp = Array.isArray(appChanges) ? appChanges : [];
  const kept = fromApp.filter(
    (c) => {
      const name = String(c?.name ?? '').trim().toLowerCase();
      return !DERIVED_NAMES.has(name) && !SERVER_QUANTITY_NAMES.has(name);
    },
  );
  return [...kept, ...derived];
}

export function deriveFieldChanges(before: any, after: any): ActivityChange[] {
  const out: ActivityChange[] = [];
  if (!after || typeof after !== 'object') return out;
  const measured = measurementFields(after);

  for (const f of DERIVED_FIELDS) {
    let next: any;
    if (f.list) {
      if (after[f.key] === undefined || after[f.key] === null) continue;
      next = after[f.key];
    } else {
      if (!(f.key in measured)) continue;
      next = measured[f.key];
    }

    const from = display(before ? before[f.key] : undefined, f.list);
    const to = display(next, f.list);
    if (from === to) continue;

    out.push({ Id: f.Id, name: f.name, value: from + ' -> ' + to, colorValue: [] });
  }
  return out;
}

/**
 * A measurement for a RESPONSE: 0 when nothing is recorded.
 *
 * The API returns 0 rather than null for an unrecorded weight or dimension, so every
 * field in a product row has a value of its own type and no client has to guard for
 * null. The trade-off is deliberate and worth stating: a part weighing 0 lbs and a
 * part whose weight nobody has entered look identical on the wire.
 *
 * Storage keeps the distinction - measurementFields() omits a key the request did not
 * send, so an absent value is absent in the document rather than being written as 0,
 * and the activity log still reports "NA -> 2" the first time one is set.
 */
export function numberOrZero(value: any): number {
  const n = toNumber(value);
  return n === undefined ? 0 : n;
}

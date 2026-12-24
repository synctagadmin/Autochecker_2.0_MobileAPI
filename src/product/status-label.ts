import { colorCode } from '../util/constant';

/**
 * A part's status as the app shows it.
 *
 * statusText: the website's label (AutoChecker-AdminUI-React, inventoryStatus.ts), so the
 * phone and the browser name a status the same way.
 *
 * statusColor: ONE hex colour, in the WEBSITE's colour for each status (AutoChecker-AdminUI-React
 * src/pages/ecommerce/statusTone.ts: amber, sky, indigo, purple, slate, emerald, rose), at
 * the vivid 500 shade (Sabarish, 2026-12-17: the website's pale dark-mode text colours,
 * the 200 shade, looked dull as squares on the app's dark screen):
 *   Listed   amber   #F59E0B     Sold     emerald #10B981
 *   Revised  sky     #0EA5E9     Deleted  rose    #F43F5E
 *   Relisted indigo  #6366F1     Re6M     purple  #A855F7
 *   Ended    slate   #64748B (grey: the website gives Ended no colour of its own)
 *   Junk Data orange  #F97316 (Junk -1 and Deleted -2, the website's Junk Data page; the
 *            website gives it no colour, picked 2026-12-24 to stand apart from the rest)
 * Inventory (0, 1, 8 and anything unknown) is not on the website's Inventory page and
 * keeps the app's red (colorCode.Red).
 *
 * Status 4 is split by `autoRelisted`: a listing eBay relisted by itself after six months
 * is "Re6M" (purple), one a person relisted is "Relisted" (indigo).
 */
export interface StatusLabel {
    statusText: string;
    statusColor: string;
}

const INVENTORY: StatusLabel = { statusText: 'Inventory', statusColor: colorCode.Red };

/** The website's status colours (statusTone.ts), at the vivid 500 shade. */
export const WEBSITE_STATUS_COLOUR = {
    Listed: '#F59E0B',
    Revised: '#0EA5E9',
    Relisted: '#6366F1',
    Ended: '#64748B',
    Sold: '#10B981',
    Deleted: '#F43F5E',
    Re6M: '#A855F7',
    JunkData: '#F97316',
} as const;

const BY_STATUS: Record<number, StatusLabel> = {
    2: { statusText: 'Listed', statusColor: WEBSITE_STATUS_COLOUR.Listed },
    3: { statusText: 'Revised', statusColor: WEBSITE_STATUS_COLOUR.Revised },
    4: { statusText: 'Relisted', statusColor: WEBSITE_STATUS_COLOUR.Relisted },
    5: { statusText: 'Ended', statusColor: WEBSITE_STATUS_COLOUR.Ended },
    6: { statusText: 'Sold', statusColor: WEBSITE_STATUS_COLOUR.Sold },
    7: { statusText: 'Deleted', statusColor: WEBSITE_STATUS_COLOUR.Deleted },
    // A part search lists every record of a part number; a junk or deleted one showed as
    // "Inventory" and only refused once tapped (2026-12-24, MN149096).
    [-1]: { statusText: 'Junk Data', statusColor: WEBSITE_STATUS_COLOUR.JunkData },
    [-2]: { statusText: 'Junk Data', statusColor: WEBSITE_STATUS_COLOUR.JunkData },
};

/**
 * The statuses the app can filter by, one entry each, with label and colour - sent once in
 * the settings reply (GET /setting/id/:Type). `status` is the code to send back as
 * product/list's filteredStatusCode. Built from statusLabel() itself, so it cannot disagree
 * with the rows.
 *
 * Re6M is entry 8, after Relisted (Sabarish, 2026-12-17). 8 is a FILTER CODE, the website's
 * own: a Re6M part is stored as status 4 with autoRelisted true, and its row says status 4
 * with statusText "Re6M". So the app should colour and label a row from the row's own
 * statusText / statusColor, never by looking its status up in this list.
 * Not offered: 0 ("Inventory" is offered once, as 1, and filtering on 1 returns the 0s
 * too) and a stored legacy status 8, which part rows still label "Inventory".
 */
export interface StatusListEntry extends StatusLabel {
    status: number;
}

const RE6M_FILTER_CODE = 8;

export function statusList(): StatusListEntry[] {
    const entry = (status: number): StatusListEntry => ({ status, ...statusLabel(status) });
    return [
        ...[1, 2, 3, 4].map(entry),
        { status: RE6M_FILTER_CODE, ...statusLabel(4, true) },
        ...[5, 6, 7].map(entry),
    ];
}

/** 0, 1, 8 and anything unknown are "Inventory", as on the website; -1 and -2 are "Junk Data". */
export function statusLabel(status: unknown, autoRelisted?: unknown): StatusLabel {
    // Stored as a number on most records and a string on some.
    const s = Number(status);
    const label = BY_STATUS[s] || INVENTORY;
    if (s === 4 && (autoRelisted === true || autoRelisted === 'true')) {
        return { statusText: 'Re6M', statusColor: WEBSITE_STATUS_COLOUR.Re6M };
    }
    return { statusText: label.statusText, statusColor: label.statusColor };
}

/**
 * A record's autoRelisted, however it was read.
 *
 * MobileAPI's product schema does not declare autoRelisted (AdminAPI writes it), and
 * Mongoose hides an undeclared field on a loaded document: doc.autoRelisted is undefined
 * while doc.get('autoRelisted') and toObject() have it. So product/list and the UUID list,
 * which read find() documents, labelled every Re6M part "Relisted" (reported 2026-12-17,
 * A77EUESJBXHX). Plain objects (aggregate, toObject) are read directly.
 */
export function autoRelistedOf(record: any): unknown {
    if (!record) return undefined;
    return typeof record.get === 'function' ? record.get('autoRelisted') : record.autoRelisted;
}

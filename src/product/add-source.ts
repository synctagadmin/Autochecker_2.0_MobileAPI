/**
 * "Add as New Inventory" in the app: the user searches a part number, picks one of its
 * records, and adds a new inventory part with the same number.
 *
 * Reported 2026-12-24 (Box L133, part MN149096): the server decided by PART NUMBER. It took
 * the newest record with that number and make, and if that one was Junk or Deleted it refused
 * every add, even when the user had picked a good record. Now the app sends the picked
 * record's id as `objectId` (the same field partStatus takes), and only THAT record decides:
 * Junk (-1) or Deleted (-2) is refused, anything else may be added.
 *
 * An app build that sends no id keeps the old rule (newest record by part number), so older
 * phones behave as before.
 */

/** Junk (-1) and Deleted (-2): both sit on the website's Junk Data page. */
export const isJunkStatus = (status: unknown): boolean => {
    const s = Number(status);
    return s === -1 || s === -2;
};

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const NO_ID = new Set(['', 'NA', 'null', 'undefined']);

/**
 * The picked record's id from the add request. `asked` is whether the app sent one at all;
 * `id` is set only when it is a real record id (a malformed one would fail the ObjectId cast).
 */
export function readSourceId(body: any): { asked: boolean; id?: string } {
    const raw = body?.objectId;
    if (raw === undefined || raw === null) return { asked: false };
    const value = String(raw).trim();
    if (NO_ID.has(value)) return { asked: false };
    return OBJECT_ID.test(value) ? { asked: true, id: value } : { asked: true };
}

export interface AddSourceRecord {
    status?: unknown;
    partNumberTrim?: unknown;
}

/** null = go ahead. */
export type AddSourceProblem = 'junk' | 'not-found' | 'mismatch' | null;

const samePartNumber = (a: unknown, b: unknown) =>
    String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();

export function addSourceProblem(input: {
    /** The app sent a picked record id. */
    asked: boolean;
    /** That record, or null when it does not exist (or the id was malformed). */
    picked?: AddSourceRecord | null;
    /** The newest record with this part number and make: the old rule, for apps that send no id. */
    newest?: AddSourceRecord | null;
    /** The new part's trimmed part number. */
    partTrim: string;
}): AddSourceProblem {
    if (input.asked) {
        if (!input.picked) return 'not-found';
        if (!samePartNumber(input.picked.partNumberTrim, input.partTrim)) return 'mismatch';
        return isJunkStatus(input.picked.status) ? 'junk' : null;
    }
    return input.newest && isJunkStatus(input.newest.status) ? 'junk' : null;
}

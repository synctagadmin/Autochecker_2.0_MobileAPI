import { BadRequestException } from '@nestjs/common';

/**
 * product/list's `filteredStatusCode`: show only parts in the given status(es).
 *
 *   absent, null, "", "NA" (any case)  -> no filter; the list answers as it always has
 *   2 | "2" | [2, 3] | ["2", "3"] | "2,3" -> only those statuses
 *
 * The codes are the ones settings' statusList offers: 1-7, and 8 for Re6M.
 *  - 1 is "Inventory", stored as 0 AND 1, so asking for 1 returns both (INVENTORY_STATUSES);
 *    the app never sends 0 (Sabarish, 2026-12-15).
 *  - 8 is Re6M: not a stored status but status 4 with autoRelisted true - a listing eBay
 *    relisted by itself after six months. 8 is the code the WEBSITE uses for the same filter
 *    (AdminUI-React OldInventory, AdminAPI product list), so app and website agree
 *    (Sabarish, 2026-12-17). 4 (Relisted) then means the OTHER status-4 parts, the ones a
 *    person relisted, so each part is under one of the two, never both.
 * Anything else (0, 9, -2, "abc", 2.5) is refused with a 400 rather than ignored: a filter
 * that silently does nothing would hand the app the whole list while it shows "filtered by Sold".
 */
export const RE6M = 8;
export const FILTERABLE_STATUSES = [1, 2, 3, 4, 5, 6, 7, RE6M];

/** What "Inventory" (1) means in the database: never listed, stored as 0 or 1. */
export const INVENTORY_STATUSES = [0, 1];

/** autoRelisted as stored: a boolean on most records, text on some. */
const AUTO_RELISTED = [true, 'true'];

const isBlank = (v: unknown) => v === undefined || v === null || String(v).trim() === '' || String(v).trim().toUpperCase() === 'NA';

export function readStatusFilter(value: unknown): number[] | null {
    if (isBlank(value)) return null;
    const items: unknown[] = Array.isArray(value)
        ? value
        : typeof value === 'string' ? value.split(',') : [value];
    const statuses: number[] = [];
    for (const item of items) {
        if (isBlank(item)) continue;
        const text = String(item).trim();
        const n = Number(text);
        if (!/^\d+$/.test(text) || !FILTERABLE_STATUSES.includes(n)) {
            throw new BadRequestException(
                `filteredStatusCode must be NA, empty, or statuses 1-7, or 8 for Re6M (got "${text}")`,
            );
        }
        if (!statuses.includes(n)) statuses.push(n);
    }
    return statuses.length ? statuses : null;
}

/** A status list as stored: each as a number and as text, because some records store text. */
const storedAs = (statuses: number[]) => ({ $in: [...statuses, ...statuses.map(String)] });

/**
 * The status part of product/list's query, to spread into it.
 *
 * Without a filter: today's exclusion of the deleted (-2, -1) and the legacy 8 (a STORED
 * status 8 is old inventory, nothing to do with the Re6M filter code). With one: those
 * statuses, 1 widened to 0 and 1, and 4 / 8 split on autoRelisted. Several codes are any
 * of them ($or).
 */
export function statusQuery(filter: number[] | null): Record<string, any> {
    if (!filter) return { status: { $nin: [-2, -1, 8] } };
    const relisted = filter.includes(4);
    const re6m = filter.includes(RE6M);
    const plain: number[] = [];
    for (const s of filter) {
        if (s === 4 || s === RE6M) continue;
        for (const v of s === 1 ? INVENTORY_STATUSES : [s]) if (!plain.includes(v)) plain.push(v);
    }
    // Both halves of status 4 asked for: plain status 4, autoRelisted or not.
    if (relisted && re6m) plain.push(4);

    const clauses: Record<string, any>[] = [];
    if (plain.length) clauses.push({ status: storedAs(plain) });
    if (relisted && !re6m) clauses.push({ status: storedAs([4]), autoRelisted: { $nin: AUTO_RELISTED } });
    if (re6m && !relisted) clauses.push({ status: storedAs([4]), autoRelisted: { $in: AUTO_RELISTED } });
    return clauses.length === 1 ? clauses[0] : { $or: clauses };
}

import { BadRequestException } from '@nestjs/common';

/**
 * product/list's `filteredStatusCode`: show only parts in the given status(es).
 *
 *   absent, null, "", "NA" (any case)  -> no filter; the list answers as it always has
 *   2 | "2" | [2, 3] | ["2", "3"] | "2,3" -> only those statuses
 *
 * The statuses are the ones settings' statusList offers, 1-7. 1 is "Inventory", and
 * inventory is stored as 0 AND 1, so asking for 1 returns both (INVENTORY_STATUSES); the
 * app never sends 0 (Sabarish, 2026-12-15). Anything else (0, 8, -2, "abc", 2.5) is
 * refused with a 400 rather than ignored: a filter that silently does nothing would hand
 * the app the whole list while it shows "filtered by Sold".
 */
export const FILTERABLE_STATUSES = [1, 2, 3, 4, 5, 6, 7];

/** What "Inventory" (1) means in the database: never listed, stored as 0 or 1. */
export const INVENTORY_STATUSES = [0, 1];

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
                `filteredStatusCode must be NA, empty, or statuses ${FILTERABLE_STATUSES[0]}-` +
                `${FILTERABLE_STATUSES[FILTERABLE_STATUSES.length - 1]} (got "${text}")`,
            );
        }
        if (!statuses.includes(n)) statuses.push(n);
    }
    return statuses.length ? statuses : null;
}

/**
 * The `status` condition for product/list. Without a filter: today's exclusion of the
 * deleted (-2, -1) and the legacy 8. With one: those statuses, 1 widened to 0 and 1 - each
 * as a number and as text, because some records store status as a string.
 */
export function statusCondition(filter: number[] | null): any {
    if (!filter) return { $nin: [-2, -1, 8] };
    const stored: number[] = [];
    for (const s of filter) {
        for (const v of s === 1 ? INVENTORY_STATUSES : [s]) if (!stored.includes(v)) stored.push(v);
    }
    return { $in: [...stored, ...stored.map(String)] };
}

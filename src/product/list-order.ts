import { BadRequestException } from '@nestjs/common';

/**
 * product/list's `filteredDateOrder`: which date the list is sorted on, newest first.
 *
 *   1 | "1", absent, null, "", "NA"  -> createdDate (the default, and the order before this)
 *   2 | "2"                          -> modifiedDate
 *
 * Anything else is refused with a 400 rather than ignored, as filteredStatusCode is: an
 * order that silently falls back would show the app a list it believes is sorted otherwise.
 */
export type ListDateField = 'createdDate' | 'modifiedDate';

const ORDERS: Record<string, ListDateField> = { '1': 'createdDate', '2': 'modifiedDate' };

export function readDateOrder(value: unknown): ListDateField {
    if (value === undefined || value === null) return 'createdDate';
    const text = String(value).trim();
    if (text === '' || text.toUpperCase() === 'NA') return 'createdDate';
    const field = ORDERS[text];
    if (!field) {
        throw new BadRequestException(`filteredDateOrder must be NA, empty, 1 (created date) or 2 (modified date) (got "${text}")`);
    }
    return field;
}

/**
 * The database sort: newest first on the chosen date, then _id so rows with the same date
 * keep one order from page to page (without it, a tie could repeat or skip a part across
 * pages - many parts share a modifiedDate after a bulk update).
 */
export function listSort(field: ListDateField): Record<string, -1> {
    return { [field]: -1, _id: -1 } as Record<string, -1>;
}

/**
 * The same order for the rows already fetched (the reply is re-sorted after they are
 * shaped). A missing date counts as 0, so it sorts last instead of scrambling the list.
 */
export function compareNewestFirst(field: ListDateField) {
    return (a: any, b: any) => (Number(b?.[field]) || 0) - (Number(a?.[field]) || 0);
}

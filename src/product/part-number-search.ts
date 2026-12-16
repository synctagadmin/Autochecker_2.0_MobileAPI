/**
 * How product/list and partSearch match the part number the app's user types.
 *
 * NARROW, from the start (client request, 2026-12-17): "TEST123" finds TEST123,
 * TEST12345 and TEST1234567 - every part number that BEGINS with what was typed - and no
 * longer XTEST123 or A-TEST123-B, which the old "contains" match also returned.
 *
 *  - Typed the way partNumberTrim is stored: dashes, underscores and spaces dropped, so
 *    "TEST-123" and "TEST 123" find TEST123 as well.
 *  - Letter case is ignored.
 *  - Leading zeros are optional, as before: "0123" and "123" both find 0123, 00123, 1234.
 *  - Regex characters are taken literally ("A.B" is not "A anything B").
 */
export const normalizePartNumber = (typed: unknown): string => String(typed ?? '').replace(/-|_|\s/g, '').trim();

export const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The anchored pattern for partNumberTrim; "^" alone (everything) when nothing was typed. */
export function partNumberPrefix(typed: unknown): string {
    const value = normalizePartNumber(typed);
    const withoutZeros = value.replace(/^0+/, '');
    // Nothing but zeros (or nothing): match those characters from the start, as typed.
    return withoutZeros ? `^0*${escapeRegex(withoutZeros)}` : `^${escapeRegex(value)}`;
}

/** The partNumberTrim condition for a MongoDB find / $match. */
export const partNumberCondition = (typed: unknown) => ({ $regex: partNumberPrefix(typed), $options: 'i' });

/**
 * Exact matches first (client, 2026-12-17): searching TEST123 lists TEST123 before
 * TEST12345, whatever their dates. "Exact" follows the same rules as the search itself -
 * case, dashes, underscores, spaces and leading zeros do not matter.
 *
 * The anchored pattern for an exact match, or null when nothing was typed (no ranking then).
 */
export function exactPartNumberPattern(typed: unknown): string | null {
    const value = normalizePartNumber(typed);
    if (!value) return null;
    const withoutZeros = value.replace(/^0+/, '');
    return withoutZeros ? `^0*${escapeRegex(withoutZeros)}$` : `^${escapeRegex(value)}$`;
}

/** Is this stored part number exactly what was typed (by the rules above)? */
export function isExactPartNumber(typed: unknown, stored: unknown): boolean {
    const pattern = exactPartNumberPattern(typed);
    return pattern !== null && new RegExp(pattern, 'i').test(normalizePartNumber(stored));
}

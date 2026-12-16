import { exactPartNumberPattern, isExactPartNumber, normalizePartNumber, partNumberCondition, partNumberPrefix } from './part-number-search';

const matches = (typed: string, stored: string) => new RegExp(partNumberPrefix(typed), 'i').test(stored);

describe('part number search: narrow, from the start', () => {
    it('TEST123 finds TEST123, TEST12345 and TEST1234567', () => {
        for (const stored of ['TEST123', 'TEST12345', 'TEST1234567', 'test123abc']) expect(matches('TEST123', stored)).toBe(true);
    });

    it('but not part numbers that only contain it, or are shorter', () => {
        for (const stored of ['XTEST123', 'ATEST12345', 'TEST12', 'TES123']) expect(matches('TEST123', stored)).toBe(false);
    });

    it('typed with dashes, underscores or spaces, as partNumberTrim is stored without them', () => {
        expect(normalizePartNumber(' TEST-12_3 4 ')).toBe('TEST1234');
        expect(matches('TEST-123', 'TEST12345')).toBe(true);
        expect(matches('63101 W060P', '63101W060P')).toBe(true);
    });

    it('leading zeros are optional both ways, as before', () => {
        expect(matches('0123', '123456')).toBe(true);
        expect(matches('123', '00123')).toBe(true);
        expect(matches('123', '0456123')).toBe(false);
        expect(matches('000', '000123')).toBe(true);
    });

    it('regex characters are taken literally', () => {
        expect(matches('A.B', 'AXB')).toBe(false);
        expect(matches('A.B', 'A.B12')).toBe(true);
        expect(() => partNumberPrefix('(((')).not.toThrow();
    });

    it('nothing typed matches everything, as the old empty search did', () => {
        expect(partNumberPrefix('')).toBe('^');
        expect(partNumberPrefix(undefined)).toBe('^');
        expect(partNumberCondition('')).toEqual({ $regex: '^', $options: 'i' });
    });
});

describe('part number search: exact matches first', () => {
    it('TEST123 is exact for TEST123 (any case, dashes, leading zeros), not for TEST12345', () => {
        expect(isExactPartNumber('TEST123', 'TEST123')).toBe(true);
        expect(isExactPartNumber('test-123', 'TEST123')).toBe(true);
        expect(isExactPartNumber('TEST123', 'TEST-123')).toBe(true);
        expect(isExactPartNumber('123', '00123')).toBe(true);
        expect(isExactPartNumber('TEST123', 'TEST12345')).toBe(false);
    });

    it('nothing typed: no exact pattern, nothing is exact', () => {
        expect(exactPartNumberPattern('')).toBeNull();
        expect(isExactPartNumber('', 'TEST123')).toBe(false);
    });

    it('the pattern the database ranks with', () => {
        expect(exactPartNumberPattern('TEST-123')).toBe('^0*TEST123$');
        expect(exactPartNumberPattern('A.B')).toBe(String.raw`^0*A\.B$`);
    });
});

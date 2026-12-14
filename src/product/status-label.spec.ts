import { statusLabel } from './status-label';

describe('statusLabel: website label, app colour', () => {
    it.each([
        [0, 'Inventory', '#ff0000'],
        [1, 'Inventory', '#ff0000'],
        [8, 'Inventory', '#ff0000'],
        [2, 'Listed', '#FFFF00'],
        [3, 'Revised', '#FFFF00'],
        [4, 'Relisted', '#0000FF'],
        [5, 'Ended', '#0000FF'],
        [6, 'Sold', '#099521'],
        [7, 'Deleted on eBay', '#A569BD'],
    ])('status %s is %s in %s', (status, text, colour) => {
        expect(statusLabel(status)).toEqual({ statusText: text, statusColor: colour });
    });

    it('uses the colours the app already draws in its search dropdown', () => {
        // Red = in stock, yellow = listed, green = sold (MR500960 / MR500254 / MR508177, 2026-12-14).
        expect(statusLabel(1).statusColor.toUpperCase()).toBe('#FF0000');
        expect(statusLabel(2).statusColor).toBe('#FFFF00');
        expect(statusLabel(6).statusColor).toBe('#099521');
    });

    it('reads a status stored as text', () => {
        expect(statusLabel('5').statusText).toBe('Ended');
    });

    it('splits 4 by autoRelisted for the label only: Re6M stays blue', () => {
        expect(statusLabel(4, true)).toEqual({ statusText: 'Re6M', statusColor: '#0000FF' });
        expect(statusLabel(4, 'true').statusText).toBe('Re6M');
        expect(statusLabel(4, false).statusText).toBe('Relisted');
        expect(statusLabel(4, undefined).statusText).toBe('Relisted');
        // autoRelisted means nothing on any other status.
        expect(statusLabel(2, true).statusText).toBe('Listed');
    });

    it('anything unknown is Inventory, never an empty label', () => {
        for (const s of [undefined, null, '', 'abc', 99, -1, -2]) {
            expect(statusLabel(s)).toEqual({ statusText: 'Inventory', statusColor: '#ff0000' });
        }
    });
});

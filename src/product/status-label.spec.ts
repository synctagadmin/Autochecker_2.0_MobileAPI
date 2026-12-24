import { statusLabel } from './status-label';

describe('statusLabel: the website\'s label and colour', () => {
    it.each([
        [0, 'Inventory', '#ff0000'],
        [1, 'Inventory', '#ff0000'],
        [8, 'Inventory', '#ff0000'],
        [2, 'Listed', '#F59E0B'],
        [3, 'Revised', '#0EA5E9'],
        [4, 'Relisted', '#6366F1'],
        [5, 'Ended', '#64748B'],
        [6, 'Sold', '#10B981'],
        [7, 'Deleted', '#F43F5E'],
    ])('status %s is %s in %s', (status, text, colour) => {
        expect(statusLabel(status)).toEqual({ statusText: text, statusColor: colour });
    });

    it('uses the website\'s colours: Listed yellow, Revised/Relisted blue, Ended grey, Sold green, Deleted red, Re6M purple', () => {
        // Inventory is not on the website's Inventory page: it keeps the app's red.
        expect(statusLabel(1).statusColor.toUpperCase()).toBe('#FF0000');
        // Every listing status has its own colour, as on the website.
        const colours = [2, 3, 4, 5, 6, 7].map((s) => statusLabel(s).statusColor).concat(statusLabel(4, true).statusColor);
        expect(new Set(colours).size).toBe(7);
    });

    it('reads a status stored as text', () => {
        expect(statusLabel('5').statusText).toBe('Ended');
    });

    it('splits 4 by autoRelisted: Re6M is purple, Relisted indigo', () => {
        expect(statusLabel(4, true)).toEqual({ statusText: 'Re6M', statusColor: '#A855F7' });
        expect(statusLabel(4, false).statusColor).toBe('#6366F1');
        expect(statusLabel(4, 'true').statusText).toBe('Re6M');
        expect(statusLabel(4, false).statusText).toBe('Relisted');
        expect(statusLabel(4, undefined).statusText).toBe('Relisted');
        // autoRelisted means nothing on any other status.
        expect(statusLabel(2, true).statusText).toBe('Listed');
    });

    it('junk and deleted records are Junk Data, in orange', () => {
        for (const s of [-1, -2, '-1', '-2']) {
            expect(statusLabel(s)).toEqual({ statusText: 'Junk Data', statusColor: '#F97316' });
        }
    });

    it('anything unknown is Inventory, never an empty label', () => {
        for (const s of [undefined, null, '', 'abc', 99]) {
            expect(statusLabel(s)).toEqual({ statusText: 'Inventory', statusColor: '#ff0000' });
        }
    });
});

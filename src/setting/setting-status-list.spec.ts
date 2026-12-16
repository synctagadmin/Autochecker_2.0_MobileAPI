import { SettingService } from './setting.service';
import { statusLabel, statusList } from '../product/status-label';

describe('settings: status list for the app', () => {
    it('lists 1-7 once each, Inventory only as 1, and Re6M as code 8 after Relisted', () => {
        expect(statusList()).toEqual([
            { status: 1, statusText: 'Inventory', statusColor: '#ff0000' },
            { status: 2, statusText: 'Listed', statusColor: '#FDE68A' },
            { status: 3, statusText: 'Revised', statusColor: '#BAE6FD' },
            { status: 4, statusText: 'Relisted', statusColor: '#C7D2FE' },
            { status: 8, statusText: 'Re6M', statusColor: '#E9D5FF' },
            { status: 5, statusText: 'Ended', statusColor: '#E2E8F0' },
            { status: 6, statusText: 'Sold', statusColor: '#A7F3D0' },
            { status: 7, statusText: 'Deleted', statusColor: '#FECDD3' },
        ]);
    });

    it('agrees with the label every part row carries (Re6M: a status-4 row with autoRelisted)', () => {
        for (const e of statusList()) {
            const row = e.status === 8 ? statusLabel(4, true) : statusLabel(e.status);
            expect(row).toEqual({ statusText: e.statusText, statusColor: e.statusColor });
        }
    });

    it('part rows label themselves: Re6M is status 4 on the row; a stored 8 is old inventory', () => {
        expect(statusLabel(4, true).statusText).toBe('Re6M');
        expect(statusLabel(8).statusText).toBe('Inventory');
    });

    it('GET /setting/id/:Type includes it beside the existing fields', async () => {
        const svc = new SettingService(
            { findOne: jest.fn().mockResolvedValue({ Type: 0, Name: 'AutoChecker', OCRAccountUsage: 1 }) } as any,
            {} as any,
            {} as any,
        );
        const reply: any = await svc.findSetting(0);
        expect(reply.data.Type).toBe(0);
        expect(reply.data.Name).toBe('AutoChecker');
        expect(reply.data.OCRAccountUsage).toBe(1);
        expect(reply.data.statusList).toEqual(statusList());
    });
});

import { SettingService } from './setting.service';
import { statusLabel, statusList } from '../product/status-label';

describe('settings: status list for the app', () => {
    it('lists statuses 0-7 once each: no Re6M entry, no status 8', () => {
        expect(statusList()).toEqual([
            { status: 0, statusText: 'Inventory', statusColor: '#ff0000' },
            { status: 1, statusText: 'Inventory', statusColor: '#ff0000' },
            { status: 2, statusText: 'Listed', statusColor: '#FFFF00' },
            { status: 3, statusText: 'Revised', statusColor: '#FFFF00' },
            { status: 4, statusText: 'Relisted', statusColor: '#0000FF' },
            { status: 5, statusText: 'Ended', statusColor: '#0000FF' },
            { status: 6, statusText: 'Sold', statusColor: '#099521' },
            { status: 7, statusText: 'Deleted on eBay', statusColor: '#A569BD' },
        ]);
    });

    it('agrees with the label every part row carries', () => {
        for (const e of statusList()) {
            expect(statusLabel(e.status)).toEqual({ statusText: e.statusText, statusColor: e.statusColor });
        }
    });

    it('part rows still label Re6M and status 8 themselves', () => {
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

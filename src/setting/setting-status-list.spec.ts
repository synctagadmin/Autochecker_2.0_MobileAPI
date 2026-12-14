import { SettingService } from './setting.service';
import { statusLabel, statusList } from '../product/status-label';

describe('settings: status list for the app', () => {
    it('lists every status once, plus Re6M as 4 with autoRelisted', () => {
        expect(statusList()).toEqual([
            { status: 0, statusText: 'Inventory', statusColor: '#ff0000' },
            { status: 1, statusText: 'Inventory', statusColor: '#ff0000' },
            { status: 2, statusText: 'Listed', statusColor: '#FFFF00' },
            { status: 3, statusText: 'Revised', statusColor: '#FFFF00' },
            { status: 4, statusText: 'Relisted', statusColor: '#0000FF' },
            { status: 4, autoRelisted: true, statusText: 'Re6M', statusColor: '#0000FF' },
            { status: 5, statusText: 'Ended', statusColor: '#0000FF' },
            { status: 6, statusText: 'Sold', statusColor: '#099521' },
            { status: 7, statusText: 'Deleted on eBay', statusColor: '#A569BD' },
            { status: 8, statusText: 'Inventory', statusColor: '#ff0000' },
        ]);
    });

    it('agrees with the label every part row carries', () => {
        for (const e of statusList()) {
            expect(statusLabel(e.status, e.autoRelisted)).toEqual({ statusText: e.statusText, statusColor: e.statusColor });
        }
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

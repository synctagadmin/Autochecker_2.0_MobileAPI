jest.mock('./admin-restock.client', () => {
    class AdminRestockUnavailable extends Error {}
    return { AdminRestockUnavailable, adminRestock: { check: jest.fn(), apply: jest.fn() } };
});

import { HttpException } from '@nestjs/common';
import { adminRestock, AdminRestockUnavailable } from './admin-restock.client';
import { productService as ProductService } from './product.service';
import { ebayRequestProblem, readRestockRequest } from './restock-request';

/**
 * Restock -> eBay, in MobileAPI: the permission, the order of things (check, then stock, then
 * eBay), and a retried request adding nothing. AdminAPI and the database are stand-ins.
 */
const check = adminRestock.check as jest.Mock;
const apply = adminRestock.apply as jest.Mock;

const REVISE = { action: 'revise', code: 'OK', blocked: false, ebayEditable: true, message: '', currentEbayQuantity: 2, minEbayQuantity: 1, maxEbayQuantity: 6, suggestedEbayQuantity: 5 };

function service(opts: { canUpdateEbay?: boolean; existing?: any; quantities?: any[] } = {}) {
    const requests = new Map<string, any>();
    if (opts.existing) requests.set(opts.existing.requestId, opts.existing);
    const svc = Object.create(ProductService.prototype) as any;
    svc.usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
    svc.userDetailsModel = {
        findById: jest.fn(() => ({ select: () => ({ lean: () => ({ exec: async () => ({ canUpdateEbay: opts.canUpdateEbay ?? true, displayName: 'Pat Packer' }) }) }) })),
    };
    svc.restockRequests = {
        create: jest.fn(async (doc: any) => {
            if (requests.has(doc.requestId)) throw Object.assign(new Error('dup'), { code: 11000 });
            requests.set(doc.requestId, { ...doc });
        }),
        findOne: jest.fn((q: any) => ({ lean: () => ({ exec: async () => requests.get(q.requestId) ?? null }) })),
        deleteOne: jest.fn((q: any) => ({ exec: async () => { if (requests.get(q.requestId)?.status === 'pending') requests.delete(q.requestId); } })),
        updateOne: jest.fn((q: any, u: any) => ({ exec: async () => requests.set(q.requestId, { ...requests.get(q.requestId), ...u.$set }) })),
    };
    svc.updateLocation = jest.fn(async () => ({ isOk: true, data: { status: 1, message: 'Updated Sucessfully' } }));
    // The record's quantities, read before the restock and again once eBay has answered.
    const states = [...(opts.quantities ?? [{ availableQuantity: 0, ebayQuantity: 2 }, { availableQuantity: 1, ebayQuantity: 5 }])];
    svc.ProductDetails = { findById: jest.fn(() => ({ select: () => ({ lean: () => ({ exec: async () => states.shift() ?? null }) }) })) };
    svc.createActivityLog = jest.fn(async () => undefined);
    return { svc, requests };
}

const body = (over: any = {}) => ({ id: '64b0c0ffee0000000000abcd', partQuantity: 3, ebayQuantity: 5, requestId: 'req-0001-abcd', ...over });

// The server-wide switch is ON for these tests; its OFF behaviour has its own block below.
const SWITCH = process.env.MOBILE_EBAY_UPDATES;
beforeEach(() => {
    process.env.MOBILE_EBAY_UPDATES = 'on';
    check.mockReset().mockResolvedValue(REVISE);
    apply.mockReset().mockResolvedValue({ status: true, action: 'revise', ebayUpdated: true, ebayQuantity: 5, message: 'eBay now has 5.' });
});

describe('updateProduct', () => {
    it('without ebayQuantity or requestId it is the old stock-only save', async () => {
        const { svc } = service();
        await svc.updateProduct({ id: 'x', partQuantity: 1 }, 'u1');
        expect(svc.updateLocation).toHaveBeenCalled();
        expect(check).not.toHaveBeenCalled();
        expect(svc.restockRequests.create).not.toHaveBeenCalled();
    });

    it('checks, then adds the stock, then changes eBay, and reports both', async () => {
        const { svc, requests } = service();
        const res = await svc.updateProduct(body(), 'u1');
        expect(check).toHaveBeenCalledWith('64b0c0ffee0000000000abcd', 3);
        expect(apply).toHaveBeenCalledWith('64b0c0ffee0000000000abcd', 5, 'Pat Packer (mobile)');
        expect(svc.updateLocation.mock.invocationCallOrder[0]).toBeLessThan(apply.mock.invocationCallOrder[0]);
        expect(res.data).toMatchObject({ status: 1, ebay: { ebayUpdated: true, ebayQuantity: 5 } });
        expect(requests.get('req-0001-abcd').status).toBe('done');
    });

    it('the same requestId again returns the first answer and adds nothing', async () => {
        const { svc } = service();
        const first = await svc.updateProduct(body(), 'u1');
        const again = await svc.updateProduct(body(), 'u1');
        expect(again).toEqual(first);
        expect(svc.updateLocation).toHaveBeenCalledTimes(1);
        expect(apply).toHaveBeenCalledTimes(1);
    });

    it('a copy arriving while the first is still running is refused, not run twice', async () => {
        const { svc } = service({ existing: { requestId: 'req-0001-abcd', status: 'pending' } });
        await expect(svc.updateProduct(body(), 'u1')).rejects.toMatchObject({ status: 409 });
        expect(svc.updateLocation).not.toHaveBeenCalled();
    });

    it('without permission: refused before anything is added, and the request can be retried', async () => {
        const { svc, requests } = service({ canUpdateEbay: false });
        await expect(svc.updateProduct(body(), 'u1')).rejects.toMatchObject({ status: 403 });
        expect(svc.updateLocation).not.toHaveBeenCalled();
        expect(requests.has('req-0001-abcd')).toBe(false);
    });

    it('a quantity out of range is refused before anything is added', async () => {
        const { svc } = service();
        await expect(svc.updateProduct(body({ ebayQuantity: 9 }), 'u1')).rejects.toThrow(/at most 6/);
        await expect(svc.updateProduct(body({ ebayQuantity: 0, requestId: 'req-0002-abcd' }), 'u1')).rejects.toThrow(/at least 1/);
        expect(svc.updateLocation).not.toHaveBeenCalled();
    });

    it('deleted / ended 90+ days: the error from the check, nothing added', async () => {
        check.mockResolvedValue({ ...REVISE, action: 'none', blocked: true, message: 'This listing ended more than 90 days ago, so eBay will not relist it.' });
        const { svc } = service();
        await expect(svc.updateProduct(body(), 'u1')).rejects.toThrow(/more than 90 days/);
        expect(svc.updateLocation).not.toHaveBeenCalled();
    });

    it('a pending order: refused (the app should not have sent a quantity), nothing added', async () => {
        check.mockResolvedValue({ ...REVISE, action: 'none', ebayEditable: false, code: 'ORDER_PENDING', message: 'Order 12-345 on this item has not been invoiced yet.' });
        const { svc } = service();
        await expect(svc.updateProduct(body(), 'u1')).rejects.toThrow(/12-345/);
        expect(svc.updateLocation).not.toHaveBeenCalled();
    });

    it('AdminAPI unreachable at the check: 503, nothing added', async () => {
        check.mockRejectedValue(new AdminRestockUnavailable('down'));
        const { svc } = service();
        await expect(svc.updateProduct(body(), 'u1')).rejects.toMatchObject({ status: 503 });
        expect(svc.updateLocation).not.toHaveBeenCalled();
    });

    it('eBay failing AFTER the stock is in keeps the stock and says so', async () => {
        apply.mockRejectedValue(new AdminRestockUnavailable('down'));
        const { svc, requests } = service();
        const res = await svc.updateProduct(body(), 'u1');
        expect(svc.updateLocation).toHaveBeenCalled();
        expect(res.data.ebay).toMatchObject({ ebayUpdated: false });
        expect(res.data.ebay.message).toMatch(/stock is added/);
        expect(requests.get('req-0001-abcd').status).toBe('done');
    });

    it('ebayQuantity without a requestId is refused', async () => {
        const { svc } = service();
        await expect(svc.updateProduct(body({ requestId: undefined }), 'u1')).rejects.toBeInstanceOf(HttpException);
    });
});

describe('restockCheck', () => {
    it('a user without permission gets "stock only", and AdminAPI is not asked', async () => {
        const { svc } = service({ canUpdateEbay: false });
        const res = await svc.restockCheck({ id: 'p1', partQuantity: 2 }, 'u1');
        expect(res.data).toMatchObject({ canUpdateEbay: false, action: 'none' });
        expect(check).not.toHaveBeenCalled();
    });

    it('passes the decision through for a permitted user', async () => {
        const { svc } = service();
        const res = await svc.restockCheck({ id: 'p1', partQuantity: 2 }, 'u1');
        expect(res.data).toMatchObject({ canUpdateEbay: true, action: 'revise', maxEbayQuantity: 6 });
    });

    it('a refused part is an error', async () => {
        check.mockResolvedValue({ ...REVISE, blocked: true, message: 'This listing was deleted on eBay.' });
        const { svc } = service();
        await expect(svc.restockCheck({ id: 'p1', partQuantity: 2 }, 'u1')).rejects.toThrow(/deleted on eBay/);
    });

    it('AdminAPI down: stock can still be added', async () => {
        check.mockRejectedValue(new Error('down'));
        const { svc } = service();
        expect((await svc.restockCheck({ id: 'p1' }, 'u1')).data).toMatchObject({ ebayEditable: false, code: 'EBAY_UNAVAILABLE' });
    });
});

describe('activity log: available and eBay quantity rows', () => {
    const rows = (svc: any) => svc.createActivityLog.mock.calls.flatMap(([data, , , id]: any[]) => data.map((r: any) => ({ ...r, id })));

    it('a revise logs Available Quantity and eBay Quantity, from the final figures', async () => {
        const { svc } = service();
        await svc.updateProduct(body(), 'u1');
        expect(svc.updateLocation).toHaveBeenCalledWith(expect.anything(), 'u1', { quantityLogLater: true });
        expect(rows(svc)).toEqual([
            { Id: 20, name: 'Available Quantity', value: '0 -> 1', colorValue: [], id: body().id },
            { Id: 21, name: 'eBay Quantity', value: '2 -> 5', colorValue: [], id: body().id },
        ]);
        expect(svc.createActivityLog.mock.calls[0][2]).toBe('Pat Packer');
    });

    it('a relist logs eBay Quantity on the new record that holds the listing', async () => {
        apply.mockResolvedValue({ status: true, action: 'relist', ebayUpdated: true, ebayQuantity: 3, newItemID: '9001', newProductId: 'new-record', message: '' });
        const { svc } = service({ quantities: [{ availableQuantity: 4, ebayQuantity: 0 }, { availableQuantity: 4, ebayQuantity: 0 }] });
        await svc.updateProduct(body({ ebayQuantity: 3 }), 'u1');
        expect(rows(svc)).toEqual([{ Id: 21, name: 'eBay Quantity', value: '0 -> 3', colorValue: [], id: 'new-record' }]);
    });

    it('eBay refusing the change: the available row only', async () => {
        apply.mockResolvedValue({ status: false, action: 'revise', ebayUpdated: false, message: 'eBay did not accept the change.' });
        const { svc } = service({ quantities: [{ availableQuantity: 0, ebayQuantity: 2 }, { availableQuantity: 3, ebayQuantity: 2 }] });
        await svc.updateProduct(body(), 'u1');
        expect(rows(svc).map((r: any) => r.name + ' ' + r.value)).toEqual(['Available Quantity 0 -> 3']);
    });

    it('a stock-only save leaves the available row to updateLocation', async () => {
        const { svc } = service();
        await svc.updateProduct({ id: 'x', partQuantity: 1 }, 'u1');
        expect(svc.updateLocation).toHaveBeenCalledWith({ id: 'x', partQuantity: 1 }, 'u1');
        expect(svc.ProductDetails.findById).not.toHaveBeenCalled();
        expect(svc.createActivityLog).not.toHaveBeenCalled();
    });
});

describe('partStatus eBay flags: no eBay change while an order is not invoiced', () => {
    const LIVE = { _id: '6b23abad757745bd28dd9914', itemID: '860241062080', status: 3 };
    const ORDER = { action: 'none', code: 'ORDER_PENDING', blocked: false, ebayEditable: false,
        message: 'Order 15-15569-72197 on this item has not been invoiced yet, so the eBay quantity cannot be changed now. The stock is still added.' };

    it('a pending order makes canUpdateEbay false and says why (SIVA1)', async () => {
        check.mockResolvedValue(ORDER);
        const { svc } = service();
        expect(await svc.ebayRestockFlags(LIVE, 'u1')).toEqual({ canUpdateEbay: false, hasPendingOrder: true, ebayMessage: ORDER.message });
        expect(check).toHaveBeenCalledWith('6b23abad757745bd28dd9914', 0);
    });

    it('no order: the permission stands', async () => {
        const { svc } = service();
        expect(await svc.ebayRestockFlags(LIVE, 'u1')).toEqual({ canUpdateEbay: true, hasPendingOrder: false, ebayMessage: '' });
    });

    it('no permission: false, and AdminAPI is not asked', async () => {
        const { svc } = service({ canUpdateEbay: false });
        expect((await svc.ebayRestockFlags(LIVE, 'u1')).canUpdateEbay).toBe(false);
        expect(check).not.toHaveBeenCalled();
    });

    /** SIVA1, 2026-12-22: sold out on order 15-15569-72197, not invoiced; partStatus said canUpdateEbay true. */
    it.each([5, 6])('an ended or sold listing (status %i) is asked about orders too', async (status) => {
        check.mockResolvedValue(ORDER);
        const { svc } = service();
        expect(await svc.ebayRestockFlags({ ...LIVE, status }, 'u1')).toEqual({ canUpdateEbay: false, hasPendingOrder: true, ebayMessage: ORDER.message });
        expect(check).toHaveBeenCalledWith('6b23abad757745bd28dd9914', 0);
    });

    it.each([[{ ...LIVE, status: 1 }], [{ ...LIVE, status: 0 }], [{ ...LIVE, itemID: '' }]])('never listed: no order lookup (%o)', async (part) => {
        const { svc } = service();
        expect((await svc.ebayRestockFlags(part, 'u1')).canUpdateEbay).toBe(true);
        expect(check).not.toHaveBeenCalled();
    });

    it('AdminAPI down: the permission stands (restockCheck and updateProduct ask again)', async () => {
        check.mockRejectedValue(new Error('down'));
        const { svc } = service();
        expect(await svc.ebayRestockFlags(LIVE, 'u1')).toEqual({ canUpdateEbay: true, hasPendingOrder: false, ebayMessage: '' });
    });
});

describe('MOBILE_EBAY_UPDATES: on by default, off hides eBay and the server refuses it', () => {
    afterAll(() => { if (SWITCH === undefined) delete process.env.MOBILE_EBAY_UPDATES; else process.env.MOBILE_EBAY_UPDATES = SWITCH; });

    it.each(['off', 'OFF', ' off ', 'false', '0', 'no'])('%p switches it off even for a permitted user', async (value) => {
        process.env.MOBILE_EBAY_UPDATES = value;
        const { svc } = service({ canUpdateEbay: true });
        expect(await svc.canUpdateEbay('u1')).toBe(false);
    });

    it.each([undefined, '', 'on', 'ON', 'true', '1', 'yes'])('%p (on by default) lets the user permission decide', async (value) => {
        if (value === undefined) delete process.env.MOBILE_EBAY_UPDATES; else process.env.MOBILE_EBAY_UPDATES = value;
        expect(await service({ canUpdateEbay: true }).svc.canUpdateEbay('u1')).toBe(true);
        expect(await service({ canUpdateEbay: false }).svc.canUpdateEbay('u1')).toBe(false);
    });

    it('restockCheck says it is switched off, and AdminAPI is not asked', async () => {
        process.env.MOBILE_EBAY_UPDATES = 'off';
        const res = await service().svc.restockCheck({ id: 'p1', partQuantity: 2 }, 'u1');
        expect(res.data).toMatchObject({ canUpdateEbay: false, action: 'none', ebayEditable: false });
        expect(res.data.message).toMatch(/switched off/);
        expect(check).not.toHaveBeenCalled();
    });

    it('updateProduct with an eBay quantity is refused (403) and adds nothing', async () => {
        process.env.MOBILE_EBAY_UPDATES = 'off';
        const { svc } = service();
        await expect(svc.updateProduct(body(), 'u1')).rejects.toMatchObject({ status: 403 });
        expect(svc.updateLocation).not.toHaveBeenCalled();
        expect(apply).not.toHaveBeenCalled();
    });

    it('a stock-only restock still works', async () => {
        process.env.MOBILE_EBAY_UPDATES = 'off';
        const { svc } = service();
        await svc.updateProduct(body({ ebayQuantity: undefined, requestId: undefined }), 'u1');
        expect(svc.updateLocation).toHaveBeenCalled();
    });
});

describe('restock-request helpers', () => {
    it('reads the app fields; blank ebayQuantity means stock only', () => {
        expect(readRestockRequest({ partQuantity: '3', ebayQuantity: '5', requestId: ' r-12345678 ' })).toEqual({ addQuantity: 3, ebayQuantity: 5, requestId: 'r-12345678' });
        expect(readRestockRequest({ partQuantity: 2, ebayQuantity: '' }).ebayQuantity).toBeNull();
    });
    it('ebayRequestProblem refuses fractions', () => {
        expect(ebayRequestProblem(REVISE as any, 2.5)).toMatch(/whole number/);
        expect(ebayRequestProblem(REVISE as any, 3)).toBeNull();
    });
});

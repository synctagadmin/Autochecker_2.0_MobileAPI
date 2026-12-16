import { BadRequestException } from '@nestjs/common';
import { readStatusFilter, statusQuery } from './status-filter';
import { productService as ProductService } from './product.service';

describe('filteredStatusCode: reading the value', () => {
    it.each([undefined, null, '', '   ', 'NA', 'na', ' NA ', [], ['NA'], ['']])('%p means no filter', (v) => {
        expect(readStatusFilter(v)).toBeNull();
    });

    it.each([
        [2, [2]],
        ['2', [2]],
        [1, [1]],
        [7, [7]],
        [8, [8]],
        ['4,8', [4, 8]],
        [[2, 3], [2, 3]],
        [['2', '3'], [2, 3]],
        ['2,3', [2, 3]],
        [' 2 , 6 ', [2, 6]],
        ['2,2,3', [2, 3]],
    ])('%p filters to %p', (v, want) => {
        expect(readStatusFilter(v)).toEqual(want);
    });

    it.each([0, '0', '0,1', 9, -1, -2, '9', 'abc', 2.5, '2.5', '2,9', [2, 'x'], true])('%p is refused with a 400', (v) => {
        expect(() => readStatusFilter(v)).toThrow(BadRequestException);
    });
});

describe('filteredStatusCode: the status condition', () => {
    it('without a filter keeps today\'s exclusion of -2, -1 and a stored 8', () => {
        expect(statusQuery(null)).toEqual({ status: { $nin: [-2, -1, 8] } });
    });

    it('with a filter matches exactly those statuses, stored as number or text', () => {
        expect(statusQuery([2, 3])).toEqual({ status: { $in: [2, 3, '2', '3'] } });
    });

    it('1 (Inventory) also returns the parts stored as 0', () => {
        expect(statusQuery([1])).toEqual({ status: { $in: [0, 1, '0', '1'] } });
        expect(statusQuery([1, 6])).toEqual({ status: { $in: [0, 1, 6, '0', '1', '6'] } });
    });

    it('8 (Re6M) is status 4 relisted by eBay itself: autoRelisted true, stored as a boolean or text', () => {
        expect(statusQuery([8])).toEqual({ status: { $in: [4, '4'] }, autoRelisted: { $in: [true, 'true'] } });
    });

    it('4 (Relisted) is the other status-4 parts, so no part is under both', () => {
        expect(statusQuery([4])).toEqual({ status: { $in: [4, '4'] }, autoRelisted: { $nin: [true, 'true'] } });
    });

    it('4 and 8 together are every status-4 part', () => {
        expect(statusQuery([4, 8])).toEqual({ status: { $in: [4, '4'] } });
        expect(statusQuery([2, 4, 8])).toEqual({ status: { $in: [2, 4, '2', '4'] } });
    });

    it('Re6M with other statuses: either', () => {
        expect(statusQuery([2, 8])).toEqual({ $or: [
            { status: { $in: [2, '2'] } },
            { status: { $in: [4, '4'] }, autoRelisted: { $in: [true, 'true'] } },
        ] });
    });
});

describe('product/list with filteredStatusCode', () => {
    const run = async (extra: any) => {
        const seen: any[] = [];
        const svc = Object.create(ProductService.prototype) as ProductService;
        (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
        const chain: any = { sort: () => chain, skip: () => chain, limit: () => Promise.resolve([]) };
        (svc as any).ProductDetails = { find: jest.fn((q: any) => { seen.push(q); return chain; }) };
        const request = {
            user: '', partNo: '', boxNo: '', brand: '', partTitle: '',
            paginator: { nextPage: 1, pageSize: 5 },
            ...extra,
        };
        const reply: any = await svc.view(request, 'u1');
        return { query: seen[0], reply };
    };

    it('NA leaves the list exactly as before', async () => {
        const { query } = await run({ filteredStatusCode: 'NA' });
        expect(query.status).toEqual({ $nin: [-2, -1, 8] });
    });

    it('absent leaves the list exactly as before', async () => {
        const { query } = await run({});
        expect(query.status).toEqual({ $nin: [-2, -1, 8] });
    });

    it('a status asks only for that status', async () => {
        const { query } = await run({ filteredStatusCode: 6 });
        expect(query.status).toEqual({ $in: [6, '6'] });
    });

    it('1 asks for inventory stored as 0 and as 1', async () => {
        const { query } = await run({ filteredStatusCode: '1' });
        expect(query.status).toEqual({ $in: [0, 1, '0', '1'] });
    });

    it('several statuses ask for each of them', async () => {
        const { query } = await run({ filteredStatusCode: '2,3' });
        expect(query.status).toEqual({ $in: [2, 3, '2', '3'] });
    });

    it('8 asks for the Re6M parts', async () => {
        const { query } = await run({ filteredStatusCode: '8' });
        expect(query.status).toEqual({ $in: [4, '4'] });
        expect(query.autoRelisted).toEqual({ $in: [true, 'true'] });
    });

    it('the part number matches from the start, not anywhere: TEST123 finds TEST12345, not XTEST123', async () => {
        const { query } = await run({ partNo: 'TEST-123' });
        expect(query.partNumberTrim).toEqual({ $regex: '^0*TEST123', $options: 'i' });
        expect(query.$or).toBeUndefined();
    });

    it('a bad value is a 400 and the database is never asked', async () => {
        await expect(run({ filteredStatusCode: 9 })).rejects.toThrow(BadRequestException);
    });
});

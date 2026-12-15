import { BadRequestException } from '@nestjs/common';
import { readStatusFilter, statusCondition } from './status-filter';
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
        [[2, 3], [2, 3]],
        [['2', '3'], [2, 3]],
        ['2,3', [2, 3]],
        [' 2 , 6 ', [2, 6]],
        ['2,2,3', [2, 3]],
    ])('%p filters to %p', (v, want) => {
        expect(readStatusFilter(v)).toEqual(want);
    });

    it.each([0, '0', '0,1', 8, -1, -2, '8', 'abc', 2.5, '2.5', '2,9', [2, 'x'], true])('%p is refused with a 400', (v) => {
        expect(() => readStatusFilter(v)).toThrow(BadRequestException);
    });
});

describe('filteredStatusCode: the status condition', () => {
    it('without a filter keeps today\'s exclusion of -2, -1 and 8', () => {
        expect(statusCondition(null)).toEqual({ $nin: [-2, -1, 8] });
    });

    it('with a filter matches exactly those statuses, stored as number or text', () => {
        expect(statusCondition([2, 3])).toEqual({ $in: [2, 3, '2', '3'] });
    });

    it('1 (Inventory) also returns the parts stored as 0', () => {
        expect(statusCondition([1])).toEqual({ $in: [0, 1, '0', '1'] });
        expect(statusCondition([1, 6])).toEqual({ $in: [0, 1, 6, '0', '1', '6'] });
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

    it('a bad value is a 400 and the database is never asked', async () => {
        await expect(run({ filteredStatusCode: 9 })).rejects.toThrow(BadRequestException);
    });
});

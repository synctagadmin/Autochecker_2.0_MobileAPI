import { BadRequestException } from '@nestjs/common';
import { compareNewestFirst, listSort, readDateOrder } from './list-order';
import { productService as ProductService } from './product.service';

describe('filteredDateOrder: reading the value', () => {
    it.each([undefined, null, '', '  ', 'NA', 'na', 1, '1', ' 1 '])('%p sorts on created date (the default)', (v) => {
        expect(readDateOrder(v)).toBe('createdDate');
    });

    it.each([2, '2', ' 2 '])('%p sorts on modified date', (v) => {
        expect(readDateOrder(v)).toBe('modifiedDate');
    });

    it.each([0, 3, '3', 'abc', -1, 1.5, '1,2', true])('%p is refused with a 400', (v) => {
        expect(() => readDateOrder(v)).toThrow(BadRequestException);
    });
});

describe('filteredDateOrder: the sort', () => {
    it('newest first on the chosen date, _id breaking ties so pages do not overlap', () => {
        expect(listSort('createdDate')).toEqual({ createdDate: -1, _id: -1 });
        expect(listSort('modifiedDate')).toEqual({ modifiedDate: -1, _id: -1 });
    });

    it('rows without the date sort last instead of scrambling the list', () => {
        const rows = [{ id: 'a', modifiedDate: 100 }, { id: 'b' }, { id: 'c', modifiedDate: 300 }];
        expect(rows.sort(compareNewestFirst('modifiedDate')).map((r) => r.id)).toEqual(['c', 'a', 'b']);
    });
});

describe('product/list with filteredDateOrder', () => {
    const docs = [
        // Newest created is the oldest modified, so the two orders are told apart.
        { _id: 'x', createdDate: 300, modifiedDate: 310, status: 2, baseImageURL: 'a.jpg' },
        { _id: 'y', createdDate: 200, modifiedDate: 900, status: 2, baseImageURL: 'b.jpg' },
        { _id: 'z', createdDate: 100, modifiedDate: 500, status: 2, baseImageURL: 'c.jpg' },
    ];
    const run = async (extra: any) => {
        const sorts: any[] = [];
        const svc = Object.create(ProductService.prototype) as ProductService;
        (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
        const chain: any = {
            sort: (s: any) => { sorts.push(s); return chain; },
            skip: () => chain,
            limit: () => Promise.resolve(docs),
        };
        (svc as any).ProductDetails = { find: jest.fn(() => chain) };
        const request = {
            user: '', partNo: '', boxNo: '', brand: '', partTitle: '',
            paginator: { nextPage: 1, pageSize: 10 },
            ...extra,
        };
        const reply: any = await svc.view(request, 'u1');
        return { sort: sorts[0], ids: reply.data.list.map((r: any) => r._id) };
    };

    it('absent keeps the created-date order', async () => {
        const { sort, ids } = await run({});
        expect(sort).toEqual({ createdDate: -1, _id: -1 });
        expect(ids).toEqual(['x', 'y', 'z']);
    });

    it('NA keeps the created-date order', async () => {
        const { sort } = await run({ filteredDateOrder: 'NA' });
        expect(sort).toEqual({ createdDate: -1, _id: -1 });
    });

    it('2 sorts on modified date, in the query AND in the reply', async () => {
        const { sort, ids } = await run({ filteredDateOrder: 2 });
        expect(sort).toEqual({ modifiedDate: -1, _id: -1 });
        expect(ids).toEqual(['y', 'z', 'x']);
    });

    it('works together with filteredStatusCode', async () => {
        const { sort } = await run({ filteredDateOrder: '2', filteredStatusCode: '2' });
        expect(sort).toEqual({ modifiedDate: -1, _id: -1 });
    });

    it('a bad value is a 400 before the database is asked', async () => {
        await expect(run({ filteredDateOrder: 5 })).rejects.toThrow(BadRequestException);
    });
});

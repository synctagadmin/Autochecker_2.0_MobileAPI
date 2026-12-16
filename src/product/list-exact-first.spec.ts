import { productService as ProductService } from './product.service';

/**
 * product/list with a typed part number (client, 2026-12-17):
 *  - matches from the start: TEST123 finds TEST123, TEST12345, not XTEST123;
 *  - the exact part number first, then the rest, each newest first - on every page.
 * Searching test123 showed TEST12345 (edited later) above TEST123.
 */
const part = (id: string, partNumber: string, modifiedDate: number) => ({
    _id: id, partNumber, partNumberTrim: partNumber.replace(/-/g, ''), modifiedDate, createdDate: modifiedDate,
    status: 2, baseImageURL: 'https://img/x.jpg', partImages: [], color: [],
});

/** The parts the database holds; aggregate ranks them as Mongo would, find reads them back shuffled. */
const DB = [
    part('a', 'TEST12345', 900),
    part('b', 'TEST123', 100),
    part('c', 'TEST1234567', 500),
    part('d', 'TEST-123', 50),
];

const run = async (request: any) => {
    const pipelines: any[] = [];
    const svc = Object.create(ProductService.prototype) as ProductService;
    (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
    (svc as any).ProductDetails = {
        aggregate: jest.fn(async (p: any[]) => {
            pipelines.push(p);
            const exact = new RegExp(p[1].$addFields.exactPartNumber.$cond[0].$regexMatch.regex, 'i');
            const rows = [...DB].sort((x, y) => Number(exact.test(y.partNumberTrim)) - Number(exact.test(x.partNumberTrim)) || y.modifiedDate - x.modifiedDate);
            const skip = p.find((s) => s.$skip !== undefined).$skip;
            const limit = p.find((s) => s.$limit !== undefined).$limit;
            return rows.slice(skip, skip + limit).map((r) => ({ _id: r._id }));
        }),
        find: jest.fn(async (q: any) => DB.filter((r) => q._id.$in.includes(r._id)).reverse()),
    };
    const reply: any = await svc.view({
        user: '', boxNo: '', brand: '', partTitle: '', filteredDateOrder: '2',
        paginator: { nextPage: 1, pageSize: 10 }, ...request,
    }, 'u1');
    return { reply, pipelines };
};

const numbers = (reply: any) => reply.data.list.map((r: any) => r.partNumber);

describe('product/list: a typed part number', () => {
    it('matches from the start, case and dashes ignored', async () => {
        const { pipelines } = await run({ partNo: 'test-123' });
        expect(pipelines[0][0].$match.partNumberTrim).toEqual({ $regex: '^0*test123', $options: 'i' });
    });

    it('the exact part number first, then the rest newest first', async () => {
        const { reply } = await run({ partNo: 'test123' });
        // TEST123 and TEST-123 are both exact; among them and among the rest, newest first.
        expect(numbers(reply)).toEqual(['TEST123', 'TEST-123', 'TEST12345', 'TEST1234567']);
    });

    it('ranked in the database, so page 2 continues the same order', async () => {
        const first = await run({ partNo: 'TEST123', paginator: { nextPage: 1, pageSize: 2 } });
        const second = await run({ partNo: 'TEST123', paginator: { nextPage: 2, pageSize: 2 } });
        expect(numbers(first.reply)).toEqual(['TEST123', 'TEST-123']);
        expect(numbers(second.reply)).toEqual(['TEST12345', 'TEST1234567']);
        expect(first.pipelines[0].find((s: any) => s.$sort).$sort).toEqual({ exactPartNumber: -1, modifiedDate: -1, _id: -1 });
    });

    it('nothing found: an empty list, no second read', async () => {
        const svc = Object.create(ProductService.prototype) as ProductService;
        (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
        const find = jest.fn();
        (svc as any).ProductDetails = { aggregate: jest.fn().mockResolvedValue([]), find };
        const reply: any = await svc.view({ user: '', partNo: 'NOPE', boxNo: '', brand: '', partTitle: '', paginator: { nextPage: 1, pageSize: 5 } }, 'u1');
        expect(reply.data.list).toEqual([]);
        expect(find).not.toHaveBeenCalled();
    });
});

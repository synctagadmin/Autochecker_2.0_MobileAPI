import { productService as ProductService } from './product.service';

/**
 * partSearch returned its rows in no fixed order: the $sort on createdDate ran after a
 * $project that had already dropped createdDate, and a one-row-per-_id $group then
 * reshuffled them. Searching 63101W060P on production answered the 2023 ended copy first
 * on one call and the live relisted record first on the next (2026-12-07). It now orders
 * newest first, like /product/list, and the reply keeps its four fields.
 */
const serviceCapturing = () => {
    const seen: any[] = [];
    const svc = Object.create(ProductService.prototype) as ProductService;
    (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
    (svc as any).ProductDetails = { aggregate: jest.fn((p: any[]) => { seen.push(p); return Promise.resolve([]); }) };
    return { svc, seen };
};

describe('partSearch order', () => {
    it('closest part number first (exact, then longer, A-Z), copies of one part number newest first', async () => {
        const { svc, seen } = serviceCapturing();
        await svc.partSearch({ partNo: '63101W060P' }, 'u1');
        const pipeline = seen[0];
        const sortAt = pipeline.findIndex((s: any) => s.$sort);
        expect(pipeline[sortAt].$sort).toEqual({ pnLength: 1, pnSort: 1, createdDate: -1, _id: -1 });
        // Every stage before the sort that narrows fields must keep createdDate.
        for (const stage of pipeline.slice(0, sortAt)) {
            if (stage.$project) expect(stage.$project.createdDate).toBe(1);
        }
        // Nothing after the sort may reorder: no $group, no second $sort.
        for (const stage of pipeline.slice(sortAt + 1)) {
            expect(stage.$group).toBeUndefined();
            expect(stage.$sort).toBeUndefined();
        }
    });

    // The four fields as before, plus lastListedDate for the restock screen (2026-12-14);
    // autoRelisted rides along only to pick the Re6M label and is dropped from the reply.
    it('answers the same four fields as before, plus when it was last listed', async () => {
        const { svc, seen } = serviceCapturing();
        await svc.partSearch({ partNo: '63101W060P' }, 'u1');
        const last = seen[0][seen[0].length - 1];
        expect(last.$project).toEqual({ _id: 1, partNumber: '$partNumberTrim', condition: 1, status: 1, autoRelisted: 1, boxNumber: 1, createdDate: 1, modifiedDate: 1, lastListedDate: '$itemUploadDate' });
    });

    it('the first trim keeps itemUploadDate, so lastListedDate has something to read', async () => {
        const { svc, seen } = serviceCapturing();
        await svc.partSearch({ partNo: '63101W060P' }, 'u1');
        const first = seen[0].find((s: any) => s.$project);
        expect(first.$project.itemUploadDate).toBe(1);
    });

    it('each row: box, both dates, status label and colour, statusDate = modifiedDate; autoRelisted is not passed on', async () => {
        const svc = Object.create(ProductService.prototype) as ProductService;
        (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
        (svc as any).ProductDetails = {
            aggregate: jest.fn().mockResolvedValue([
                { _id: 'a', partNumber: '63101W060P', condition: 'New', status: 4, autoRelisted: true, boxNumber: 'E14192', createdDate: 100, modifiedDate: 200, lastListedDate: 150 },
                // A record missing all three still answers them, "" / 0.
                { _id: 'b', partNumber: '63101W060P', condition: 'Used', status: 5 },
            ]),
        };
        const reply: any = await svc.partSearch({ partNo: '63101W060P' }, 'u1');
        expect(reply.data).toEqual([
            { _id: 'a', partNumber: '63101W060P', condition: 'New', status: 4, boxNumber: 'E14192', createdDate: 100, modifiedDate: 200, lastListedDate: 150, statusText: 'Re6M', statusColor: '#E9D5FF', statusDate: 200 },
            { _id: 'b', partNumber: '63101W060P', condition: 'Used', status: 5, boxNumber: '', createdDate: 0, modifiedDate: 0, statusText: 'Ended', statusColor: '#E2E8F0', statusDate: 0 },
        ]);
    });

    it('the first trim keeps the box and both dates, so the last stage has them to pass on', async () => {
        const { svc, seen } = serviceCapturing();
        await svc.partSearch({ partNo: '63101W060P' }, 'u1');
        const first = seen[0].find((s: any) => s.$project);
        expect(first.$project).toMatchObject({ boxNumber: 1, createdDate: 1, modifiedDate: 1 });
    });

    it('keeps only part numbers that BEGIN with what was typed, right after the Atlas search', async () => {
        const { svc, seen } = serviceCapturing();
        await svc.partSearch({ partNo: 'TEST123' }, 'u1');
        expect(seen[0][1]).toEqual({ $match: { partNumberTrim: { $regex: '^0*TEST123', $options: 'i' } } });
    });

    it('searches the part number as it is stored: no dashes, underscores or spaces', async () => {
        const { svc, seen } = serviceCapturing();
        await svc.partSearch({ partNo: ' TEST-12_3 ' }, 'u1');
        const queries = seen[0][0].$search.compound.should.map((x: any) => x.autocomplete.query);
        expect(queries).toEqual(['TEST123', 'TEST123', '0TEST123']);
        expect(seen[0][1].$match.partNumberTrim.$regex).toBe('^0*TEST123');
    });

    it('nothing typed: an empty list, the database is not asked', async () => {
        const { svc, seen } = serviceCapturing();
        const reply: any = await svc.partSearch({ partNo: ' - ' }, 'u1');
        expect(reply.data).toEqual([]);
        expect(seen).toHaveLength(0);
    });
});

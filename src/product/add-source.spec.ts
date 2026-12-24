import { addSourceProblem, isJunkStatus, readSourceId } from './add-source';
import { productService as ProductService } from './product.service';
import { AUTO_ERRORMSG } from '../util/constant';

/**
 * "Add as New Inventory" (reported 2026-12-24, Box L133, part MN149096): the record the user
 * picked decides, not the newest record with the same part number.
 */

const GOOD = '6361fbebce3845e35b2027da';
const DELETED = '6361fbebce3845e35b2027db';

describe('which record decides an add', () => {
    it('treats Junk and Deleted alike', () => {
        expect(isJunkStatus(-1)).toBe(true);
        expect(isJunkStatus('-2')).toBe(true);
        for (const s of [0, 1, 2, 5, 6, 7, undefined, null]) expect(isJunkStatus(s)).toBe(false);
    });

    it('reads the picked id; blank, NA and missing mean the app sent none', () => {
        expect(readSourceId({ objectId: GOOD })).toEqual({ asked: true, id: GOOD });
        expect(readSourceId({ objectId: ` ${GOOD} ` })).toEqual({ asked: true, id: GOOD });
        for (const none of [{}, { objectId: '' }, { objectId: 'NA' }, { objectId: null }, { objectId: 'undefined' }]) {
            expect(readSourceId(none)).toEqual({ asked: false });
        }
        expect(readSourceId({ objectId: 'abc' })).toEqual({ asked: true });
    });

    it('a picked good record may be added even when the newest copy is deleted', () => {
        expect(addSourceProblem({ asked: true, picked: { status: 5, partNumberTrim: 'MN149096' }, newest: { status: -2 }, partTrim: 'MN149096' })).toBeNull();
    });

    it('a picked junk or deleted record is refused', () => {
        expect(addSourceProblem({ asked: true, picked: { status: -2, partNumberTrim: 'MN149096' }, newest: { status: 0 }, partTrim: 'MN149096' })).toBe('junk');
        expect(addSourceProblem({ asked: true, picked: { status: -1, partNumberTrim: 'mn149096' }, partTrim: 'MN149096' })).toBe('junk');
    });

    it('a missing record, or one with another part number, is refused', () => {
        expect(addSourceProblem({ asked: true, picked: null, partTrim: 'MN149096' })).toBe('not-found');
        expect(addSourceProblem({ asked: true, picked: { status: 0, partNumberTrim: 'MN149097' }, partTrim: 'MN149096' })).toBe('mismatch');
    });

    it('with no id, the newest record decides, as before', () => {
        expect(addSourceProblem({ asked: false, newest: { status: -2 }, partTrim: 'MN149096' })).toBe('junk');
        expect(addSourceProblem({ asked: false, newest: { status: 6 }, partTrim: 'MN149096' })).toBeNull();
        expect(addSourceProblem({ asked: false, newest: undefined, partTrim: 'MN149096' })).toBeNull();
    });
});

describe('addProduct uses the picked record', () => {
    const CREATED = new Error('create reached');
    const records: Record<string, any> = {
        [GOOD]: { _id: GOOD, status: 5, partNumberTrim: 'MN149096' },
        [DELETED]: { _id: DELETED, status: -2, partNumberTrim: 'MN149096' },
    };
    // Newest first, as the service sorts them: the deleted copy is the newest.
    const byPartNumber = [records[DELETED], records[GOOD]];

    const service = () => {
        const svc = Object.create(ProductService.prototype) as ProductService;
        const findOne = jest.fn((q: any) => ({ select: () => ({ lean: () => ({ exec: () => Promise.resolve(records[q._id] ?? null) }) }) }));
        const create = jest.fn().mockRejectedValue(CREATED);
        (svc as any).usersService = {
            ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }),
            logInAuth: jest.fn().mockResolvedValue({ displayName: 'Tester' }),
        };
        (svc as any).ProductDetails = {
            find: jest.fn(() => ({ sort: () => ({ exec: () => Promise.resolve(byPartNumber) }), count: () => Promise.resolve(0) })),
            findOne,
            create,
        };
        return { svc, findOne, create };
    };
    const body = (extra: any = {}) => ({ placement: 'Front', partNumber: 'MN149096', partMake: 'Mitsubishi', partCountry: 'NA', serialNumber: 'NA', ...extra });

    it('adds when the picked record is good, though the newest copy is deleted', async () => {
        const { svc, findOne, create } = service();
        await expect(svc.createProductDetails(body({ objectId: GOOD }), 'u1')).rejects.toBe(CREATED);
        expect(findOne).toHaveBeenCalledWith({ _id: GOOD });
        expect(create).toHaveBeenCalled();
    });

    it('refuses when the picked record is deleted', async () => {
        const { svc, create } = service();
        await expect(svc.createProductDetails(body({ objectId: DELETED }), 'u1')).rejects.toMatchObject({ message: AUTO_ERRORMSG.POST_JUNK_EXIST });
        expect(create).not.toHaveBeenCalled();
    });

    it('refuses a picked id that does not exist', async () => {
        const { svc, create } = service();
        await expect(svc.createProductDetails(body({ objectId: '6361fbebce3845e35b2027dc' }), 'u1')).rejects.toMatchObject({ message: AUTO_ERRORMSG.POST_NOT_EXIST });
        expect(create).not.toHaveBeenCalled();
    });

    it('an app that sends no id keeps the old rule: the newest copy is deleted, so it is refused', async () => {
        const { svc, findOne, create } = service();
        await expect(svc.createProductDetails(body(), 'u1')).rejects.toMatchObject({ message: AUTO_ERRORMSG.POST_JUNK_EXIST });
        expect(findOne).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    });
});

import { productService as ProductService } from './product.service';
import { toNameList } from '../util/partFields';

/**
 * partStatus answered with the raw document (reported 2026-12-07, part 63101W060P on
 * production): colour as one object, texture as text, and finish, weight and dimensions
 * missing altogether on a part that never had them. getPartDetailsById and the list
 * already answer in the app's shape, so the same part looked different depending on
 * which screen opened it. Both detail routes now share one conversion.
 */

/** 63101W060P as production stores it: written by the original app in 2023. */
const ORIGINAL_APP_PART = {
    _id: '63dd0cce4ca90704ccad7455',
    status: 5,
    partNumber: '63101W060P',
    partNumberTrim: '63101W060P',
    color: { colorCode: '#000000', Id: '3', name: 'Black' },
    texture: 'Flat/primer',
    price: '325',
};

/** A mongoose document stand-in: the service reads it through toObject(). */
const asDocument = (fields: any) => ({ ...fields, toObject: () => ({ ...fields }) });

const serviceFinding = (fields: any) => {
    const findOne = jest.fn().mockReturnValue({ sort: () => ({ exec: () => Promise.resolve(asDocument(fields)) }) });
    const svc = Object.create(ProductService.prototype) as ProductService;
    (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
    (svc as any).ProductDetails = { findOne };
    return { svc, findOne };
};

describe('partStatus answers in the app shape', () => {
    it('sends colour, texture and finish as lists and the measurements as 0', async () => {
        const { svc } = serviceFinding(ORIGINAL_APP_PART);
        const res: any = await svc.findpartDetails({ id: '63101W060P', objectId: ORIGINAL_APP_PART._id }, 'u1');
        expect(res.data).toMatchObject({
            color: [{ colorCode: '#000000', Id: '3', name: 'Black' }],
            texture: ['Flat/primer'],
            finish: [],
            lbs: 0, oz: 0, length: 0, width: 0, height: 0,
            serialNumber: 'NA',
            uuid: 'NA',
            partNumber: '63101W060P',
            price: '325',
        });
    });

    it('keeps values the part does have', async () => {
        const { svc } = serviceFinding({
            ...ORIGINAL_APP_PART,
            finish: ['Primer'], lbs: 2, oz: 8.5, length: 12.5, width: 3, height: 4,
            serialNumber: 'SN1', uuid: 'U1',
        });
        const res: any = await svc.findpartDetails({ objectId: ORIGINAL_APP_PART._id }, 'u1');
        expect(res.data).toMatchObject({ finish: ['Primer'], lbs: 2, oz: 8.5, length: 12.5, width: 3, height: 4, serialNumber: 'SN1', uuid: 'U1' });
    });

    /** AdminAPI keeps several textures on an original-app part as one text value. */
    it('splits several textures saved as one text value', async () => {
        const { svc } = serviceFinding({ ...ORIGINAL_APP_PART, texture: 'Carpet, Gloss' });
        const res: any = await svc.findpartDetails({ objectId: ORIGINAL_APP_PART._id }, 'u1');
        expect(res.data.texture).toEqual(['Carpet', 'Gloss']);
    });

    it('turns the old "no colour" {} into an empty list, not an empty swatch', async () => {
        const { svc } = serviceFinding({ ...ORIGINAL_APP_PART, color: {} });
        const res: any = await svc.findpartDetails({ objectId: ORIGINAL_APP_PART._id }, 'u1');
        expect(res.data.color).toEqual([]);
    });

    it('still refuses a junk part', async () => {
        const { svc } = serviceFinding({ ...ORIGINAL_APP_PART, status: -1 });
        await expect(svc.findpartDetails({ objectId: ORIGINAL_APP_PART._id }, 'u1')).rejects.toBeDefined();
    });
});

describe('getPartDetailsById answers the same way', () => {
    it('reads the same part identically', async () => {
        const deleted = { ...ORIGINAL_APP_PART, status: -2, texture: 'Carpet,Gloss' };
        const { svc } = serviceFinding(deleted);
        const res: any = await svc.findpartDetailsById({ id: deleted._id }, 'u1');
        expect(res.data).toMatchObject({
            color: [{ name: 'Black' }],
            texture: ['Carpet', 'Gloss'],
            finish: [],
            lbs: 0, height: 0,
        });
    });
});

describe('toNameList', () => {
    it('splits comma text and drops repeats, ignoring case', () => {
        expect(toNameList('Carpet,Gloss')).toEqual(['Carpet', 'Gloss']);
        expect(toNameList('Carpet, Gloss, carpet')).toEqual(['Carpet', 'Gloss']);
        expect(toNameList(['Carpet, Gloss', 'Cloth'])).toEqual(['Carpet', 'Gloss', 'Cloth']);
    });

    it('reads what toStringArray read before', () => {
        expect(toNameList('Flat/primer')).toEqual(['Flat/primer']);
        expect(toNameList(['Primer', ' Painted '])).toEqual(['Primer', 'Painted']);
        expect(toNameList('')).toEqual([]);
        expect(toNameList(undefined)).toEqual([]);
        expect(toNameList(null)).toEqual([]);
        expect(toNameList([])).toEqual([]);
        expect(toNameList(',')).toEqual([]);
    });
});

describe('partStatus: box, dates, status label and the eBay permission (2026-12-15)', () => {
    const SWITCH = process.env.MOBILE_EBAY_UPDATES;
    afterEach(() => { if (SWITCH === undefined) delete process.env.MOBILE_EBAY_UPDATES; else process.env.MOBILE_EBAY_UPDATES = SWITCH; });
    const withPermission = (svc: any, allowed: boolean) => {
        svc.userDetailsModel = { findById: () => ({ select: () => ({ lean: () => ({ exec: async () => ({ canUpdateEbay: allowed }) }) }) }) };
        return svc;
    };

    it('sends the box, both dates, statusText and statusColor', async () => {
        const { svc } = serviceFinding({ ...ORIGINAL_APP_PART, boxNumber: 'E14192', createdDate: 100, modifiedDate: 200 });
        const res: any = await withPermission(svc, true).findpartDetails({ id: '63101W060P' }, 'u1');
        expect(res.data).toMatchObject({ boxNumber: 'E14192', createdDate: 100, modifiedDate: 200, statusText: 'Ended', statusColor: '#0000FF' });
    });

    it('a part missing them still answers "" / 0', async () => {
        const { svc } = serviceFinding(ORIGINAL_APP_PART);
        const res: any = await withPermission(svc, true).findpartDetails({ id: '63101W060P' }, 'u1');
        expect(res.data).toMatchObject({ boxNumber: '', createdDate: 0, modifiedDate: 0 });
    });

    it('canUpdateEbay is false while MOBILE_EBAY_UPDATES is off, even for a permitted user', async () => {
        process.env.MOBILE_EBAY_UPDATES = 'off';
        const { svc } = serviceFinding(ORIGINAL_APP_PART);
        const res: any = await withPermission(svc, true).findpartDetails({ id: '63101W060P' }, 'u1');
        expect(res.data.canUpdateEbay).toBe(false);
    });

    it('with it unset (on by default), the user permission decides', async () => {
        delete process.env.MOBILE_EBAY_UPDATES;
        const { svc } = serviceFinding(ORIGINAL_APP_PART);
        expect((await withPermission(svc, true).findpartDetails({ id: '63101W060P' }, 'u1') as any).data.canUpdateEbay).toBe(true);
    });
});

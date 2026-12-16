import * as mongoose from 'mongoose';
import { ProductDetailsSchema } from './product.model';
import { autoRelistedOf, statusLabel } from './status-label';
import { productService as ProductService } from './product.service';

/**
 * Re6M showed as "Relisted" in the app's list (A77EUESJBXHX, 2026-12-17). MobileAPI's
 * product schema does not declare autoRelisted, and Mongoose hides an undeclared field on a
 * loaded document - doc.autoRelisted is undefined - so the list never saw it. These use the
 * REAL schema, so they fail again if the field is ever hidden another way.
 */
const Product = mongoose.models.Re6mLabelProduct || mongoose.model('Re6mLabelProduct', ProductDetailsSchema);
const loaded = (fields: any) => Product.hydrate({ _id: new mongoose.Types.ObjectId(), ...fields });

describe('Re6M on documents loaded with find()', () => {
    it('autoRelistedOf reads the field Mongoose hides', () => {
        const doc: any = loaded({ status: 4, autoRelisted: true });
        expect(doc.autoRelisted).toBeUndefined(); // the trap
        expect(autoRelistedOf(doc)).toBe(true);
        expect(autoRelistedOf({ autoRelisted: 'true' })).toBe('true');
        expect(autoRelistedOf(null)).toBeUndefined();
    });

    it('product/list labels a status-4 + autoRelisted part Re6M, in purple', async () => {
        const svc = Object.create(ProductService.prototype) as ProductService;
        (svc as any).usersService = { ValidateUser: jest.fn().mockResolvedValue({ _id: 'u1' }) };
        const docs = [
            loaded({ status: 4, autoRelisted: true, partNumber: 'A77EUESJBXHX', baseImageURL: 'https://img/a.jpg', createdDate: 2 }),
            loaded({ status: 4, partNumber: 'B1', baseImageURL: 'https://img/b.jpg', createdDate: 1 }),
        ];
        const chain: any = { sort: () => chain, skip: () => chain, limit: () => Promise.resolve(docs) };
        (svc as any).ProductDetails = { find: jest.fn(() => chain) };
        const reply: any = await svc.view({ user: '', partNo: '', boxNo: '', brand: '', partTitle: '', paginator: { nextPage: 1, pageSize: 5 } }, 'u1');
        const byPart: Record<string, any> = {};
        for (const r of reply.data.list) byPart[r.partNumber] = r;
        expect(byPart.A77EUESJBXHX).toMatchObject(statusLabel(4, true));
        expect(byPart.A77EUESJBXHX.statusText).toBe('Re6M');
        expect(byPart.B1.statusText).toBe('Relisted');
    });
});

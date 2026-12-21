import { mobileStockChangeMessage } from './constant';

// The stock-history line for a quantity change made in the app (product.service updateLocation).
describe('mobile stock change message', () => {
    it('an added quantity reads as an increase', () => expect(mobileStockChangeMessage(1)).toBe('Stock increased through Mobile'));
    it('a lowered quantity (5 -> 4) reads as a decrease', () => expect(mobileStockChangeMessage(-1)).toBe('Stock decreased through Mobile'));
});

import type { RestockDecision } from './admin-restock.client';

/**
 * Reading a restock request from the app. Pure; tested in restock-request.spec.ts.
 *
 * The app sends, on product/updateProduct, beside what it always sent:
 *   ebayQuantity  the listing's quantity after this restock (optional: absent = stock only)
 *   requestId     a value the app makes once per Save, reused on a retry (required with ebayQuantity)
 */

export interface RestockRequest {
    /** Units being added. */
    addQuantity: number;
    /** null when the app is not asking for an eBay change. */
    ebayQuantity: number | null;
    requestId: string;
}

export function readRestockRequest(body: any): RestockRequest {
    const raw = body?.ebayQuantity;
    const asked = raw !== undefined && raw !== null && String(raw).trim() !== '';
    return {
        addQuantity: Math.trunc(Number(body?.partQuantity)) || 0,
        ebayQuantity: asked ? Number(raw) : null,
        requestId: typeof body?.requestId === 'string' ? body.requestId.trim() : '',
    };
}

/** A requestId the app can make with any UUID or timestamp-plus-random scheme. */
export const REQUEST_ID = /^[A-Za-z0-9._:-]{8,100}$/;

/**
 * Why this eBay request cannot go ahead, said to the person holding the phone; null when
 * it can. Checked BEFORE the stock is added, so a refusal changes nothing.
 */
export function ebayRequestProblem(d: RestockDecision, requested: number): string | null {
    if (d.blocked) return d.message;
    if (d.action === 'none' || !d.ebayEditable) return d.message || 'eBay cannot be changed for this part now.';
    if (!Number.isInteger(requested)) return 'Enter the eBay quantity as a whole number.';
    if (requested < d.minEbayQuantity) return 'The eBay quantity must be at least 1.';
    if (requested > d.maxEbayQuantity) return `The eBay quantity can be at most ${d.maxEbayQuantity}.`;
    return null;
}

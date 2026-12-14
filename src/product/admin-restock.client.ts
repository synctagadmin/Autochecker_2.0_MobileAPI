/**
 * AdminAPI's mobile-restock routes, which change eBay for a restock (revise a live listing's
 * quantity, or relist an ended one). The eBay logic lives there, in one place, with the
 * server's own eBay token; this app only asks.
 *
 *   ADMIN_API_URL       AdminAPI as this server reaches it, e.g. http://127.0.0.1:3003/adminapi/
 *   MOBILE_SERVICE_KEY  the shared key AdminAPI expects in x-service-key (same value both sides)
 */

export interface RestockDecision {
    action: 'revise' | 'relist' | 'none';
    code: string;
    blocked: boolean;
    ebayEditable: boolean;
    message: string;
    currentEbayQuantity: number;
    minEbayQuantity: number;
    maxEbayQuantity: number;
    suggestedEbayQuantity: number;
    status?: number;
    itemID?: string;
}

export interface RestockApplied {
    status: boolean;
    action: 'revise' | 'relist' | 'none';
    ebayUpdated: boolean;
    message: string;
    ebayQuantity?: number;
    newItemID?: string;
    newProductId?: string;
}

export class AdminRestockUnavailable extends Error {}

const base = (): string => {
    const raw = (process.env.ADMIN_API_URL || 'http://127.0.0.1:3003/adminapi/').trim();
    return raw.endsWith('/') ? raw : `${raw}/`;
};

async function post<T>(path: string, body: unknown, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<T> {
    const key = process.env.MOBILE_SERVICE_KEY || '';
    if (!key) throw new AdminRestockUnavailable('MOBILE_SERVICE_KEY is not set on MobileAPI.');
    let res: Response;
    try {
        res = await fetchImpl(`${base()}mobile-restock/${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-service-key': key },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (e) {
        throw new AdminRestockUnavailable(`AdminAPI could not be reached: ${(e as Error)?.message ?? e}`);
    }
    if (!res.ok) throw new AdminRestockUnavailable(`AdminAPI answered ${res.status}.`);
    return (await res.json()) as T;
}

export const adminRestock = {
    /** What eBay may do for this part, counting `addQuantity` units about to be added. */
    check: (productId: string, addQuantity: number, fetchImpl?: typeof fetch) =>
        post<RestockDecision>('check', { productId, addQuantity }, 20000, fetchImpl),
    /** Revise or relist, after the stock is in. A relist can take a while on eBay's side. */
    apply: (productId: string, ebayQuantity: number, userName: string, fetchImpl?: typeof fetch) =>
        post<RestockApplied>('apply', { productId, ebayQuantity, userName }, 60000, fetchImpl),
};

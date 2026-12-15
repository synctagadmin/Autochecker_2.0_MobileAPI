/**
 * MOBILE_EBAY_UPDATES: the server-wide switch for changing eBay from the app (restock ->
 * revise / relist).
 *
 * Values: 1 = on, 0 = off (Sabarish, 2026-12-15). on / off, true / false, yes / no are
 * read the same way, so a variant written by hand still means what it says.
 *
 *   1, unset, anything else  -> each user's own "Can update eBay from the mobile app"
 *                               permission decides (ON by default)
 *   0 (off, false, no)       -> off for everyone: canUpdateEbay is false on login,
 *                                partStatus and restockCheck (the app hides the eBay field),
 *                                and an updateProduct that still sends ebayQuantity is
 *                                refused (403). Stock-only restocks keep working.
 *
 * Read on every call: changing it needs a restart with the new value, nothing else.
 */
export function mobileEbayUpdatesEnabled(): boolean {
    return !['off', 'false', '0', 'no'].includes(String(process.env.MOBILE_EBAY_UPDATES ?? '').trim().toLowerCase());
}

export const EBAY_UPDATES_OFF_MESSAGE = 'Changing eBay from the app is switched off. The stock is added to the inventory only.';

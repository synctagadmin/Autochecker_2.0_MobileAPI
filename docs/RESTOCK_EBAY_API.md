# Restock → eBay: API for the mobile app

When a user restocks a part, the app can now also change the part's eBay listing:

- **live listing** (Listed, Revised, Relisted, Re6M) → its eBay quantity is **revised**;
- **ended or sold listing**, ended in the last 90 days → it is **relisted** at its old price.

Only users given **"Can update eBay from the mobile app"** on the website (Users screen) may
do this. Everyone else restocks exactly as today.

All routes are the existing encrypted ones: `POST /api/product/<route>`, body `{ key: encrypt(JSON) }`,
`Authorization: Bearer <token>`, reply `encrypt(JSON)`. Errors are plain JSON `{ statusCode, message }`.

## 1. Who may do it

`login` profile and `partStatus` both carry `canUpdateEbay: true | false`. Read it from
`partStatus` (it is current; the login copy is from sign-in time). When it is false, do not
show the eBay quantity at all.

`partSearch` rows now also carry `lastListedDate` (seconds since 1970, absent if never listed),
beside `status`.

## 2. `restockCheck` — when the user taps Next

Request: `{ "id": "<product _id>", "partQuantity": <units being added> }`

Reply `data`:

| field | meaning |
|---|---|
| `canUpdateEbay` | false: this user may not change eBay; show no eBay field |
| `action` | `revise`, `relist`, or `none` (eBay will not be changed) |
| `ebayEditable` | false: show the eBay quantity **read-only** (e.g. a pending order) |
| `message` | say this to the user when `action` is `none` or `ebayEditable` is false. It can also be set on a `revise`: a note to show beside the field (eBay could not report the item's orders, so AutoChecker's order records were checked instead) |
| `code` | `OK`, `ORDER_PENDING`, `EBAY_UNAVAILABLE` (try later), `NOT_ON_EBAY` (eBay does not know the item: do not retry), `NOT_LISTED`, `NO_ITEM_ID` |
| `currentEbayQuantity` | what eBay has now (0 for an ended listing) |
| `minEbayQuantity`, `maxEbayQuantity` | the allowed range for the eBay quantity |
| `suggestedEbayQuantity` | a starting value for the field |

**Errors (HTTP 400, show `message`):** the part is deleted, or its listing ended more than
90 days ago. The user can still restock without the eBay quantity (see 3).

## 3. `updateProduct` — Save

Send what the app sends today, plus:

| field | when |
|---|---|
| `ebayQuantity` | the listing's quantity after this restock (1..`maxEbayQuantity`). Leave it **out** for a stock-only save. |
| `requestId` | **required with `ebayQuantity`.** Make one per Save (e.g. a UUID) and send the SAME value if you retry that Save. 8–100 of `A-Z a-z 0-9 . _ : -`. |

Without both fields `updateProduct` behaves exactly as before.

What happens, in order:

1. The request is checked (permission, the part, the quantity). **A refusal adds nothing.**
2. The stock is added.
3. eBay is changed.

Reply `data` is today's `{ status, message }` plus `ebay`:

```json
{ "status": 1, "message": "Updated Sucessfully",
  "ebay": { "status": true, "action": "revise", "ebayUpdated": true, "ebayQuantity": 4, "message": "eBay now has 4." } }
```

For a relist, `ebay` also has `newItemID`. If eBay refuses or cannot be reached at step 3,
`ebayUpdated` is false and `message` says why. **The stock is still added**, so do not resend
the Save. Show the message; the office can update the listing.

Errors:

| status | meaning | nothing was added |
|---|---|---|
| 400 | quantity out of range, part refused (deleted / ended 90+ days), order pending, bad `requestId` | yes |
| 403 | this user may not change eBay | yes |
| 409 | the same `requestId` is still being saved: wait, then refresh the part | yes |
| 503 | eBay could not be checked: save again without `ebayQuantity`, or try later | yes |

Retrying a Save with the **same** `requestId` after a timeout is safe: you get the first answer
back and nothing is added twice.

## Server settings (for deployment)

**On/off for everyone:** `MOBILE_EBAY_UPDATES` on MobileAPI: `1` = on (also when unset), `0` = off. Off means:
`canUpdateEbay` is false everywhere (login, `partStatus`, `restockCheck`), so the app shows no eBay
field, and an `updateProduct` that still sends `ebayQuantity` gets a 403. Stock-only restocks keep
working.

MobileAPI: `ADMIN_API_URL` (AdminAPI as MobileAPI reaches it, e.g. `http://127.0.0.1:3003/adminapi/`)
and `MOBILE_SERVICE_KEY`. AdminAPI: the same `MOBILE_SERVICE_KEY` (24+ characters). Without
the key, every eBay request is refused and stock-only restocks work as before.

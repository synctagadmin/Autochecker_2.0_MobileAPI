# Mobile app API: restock to eBay, status and search

Updated 2026-12-17. The app can restock a part and change its eBay listing in the same Save,
and the part screens carry the website's status labels and colours.

- **live listing** (Listed, Revised, Relisted, Re6M) → its eBay quantity is **revised**;
- **ended or sold listing**, ended in the last 90 days → it is **relisted** at its old price.

Only users given **"Can update eBay from the mobile app"** on the website (Users screen) may
change eBay. Everyone else restocks exactly as before.

## How to call the API

All routes are the existing encrypted ones: `POST /api/<controller>/<route>`, body `{ key: encrypt(JSON) }`,
`Authorization: Bearer <token>` (every route except login and settings), reply `encrypt(JSON)`.
Errors are plain JSON `{ statusCode, message }`; show `message`. Dates are whole seconds since
1970 (UTC); `0` means the record has no date.

## What changed, route by route

| Route | What changed |
|---|---|
| `POST auth/login` | profile carries `canUpdateEbay` |
| `GET setting/id/:Type` | `statusList`: codes, labels, colours; Re6M is code `8` |
| `POST product/partSearch` | part number matches from the start, exact match first; rows carry `statusText`, `statusColor`, `statusDate`, `boxNumber`, `createdDate`, `modifiedDate`, `lastListedDate` |
| `POST product/list` | `filteredStatusCode` (incl. `8` = Re6M), `filteredDateOrder`; part number from the start, exact match first; rows carry `statusText`, `statusColor` |
| `POST product/partStatus` | carries `canUpdateEbay`, `statusText`, `statusColor`, `boxNumber`, `createdDate`, `modifiedDate` |
| `POST product/restockCheck` | **new**: whether and how eBay can change for this restock |
| `POST product/updateProduct` | optional `ebayQuantity` + `requestId`; reply carries `ebay` |

## Status codes, labels and colours

The website's labels and colours (AdminUI-React `statusTone.ts`, each badge colour at its vivid 500 shade). Every part row carries its own `statusText` and `statusColor`: draw from those,
not from `status`.

| code (filter / list) | `statusText` | `statusColor` | stored as |
|---|---|---|---|
| 1 | Inventory | `#ff0000` | status 0 or 1 |
| 2 | Listed | `#F59E0B` | status 2 |
| 3 | Revised | `#0EA5E9` | status 3 |
| 4 | Relisted | `#6366F1` | status 4, not auto-relisted |
| 8 | Re6M | `#A855F7` | status 4 with `autoRelisted: true` |
| 5 | Ended | `#64748B` | status 5 |
| 6 | Sold | `#10B981` | status 6 |
| 7 | Deleted | `#F43F5E` | status 7 |

**Re6M is a filter code, not a stored status.** A Re6M part's row says `status: 4` with
`statusText: "Re6M"` and the purple colour. `8` is the code the website uses for the same filter.

## 1. Who may change eBay

`login` profile and `partStatus` both carry `canUpdateEbay: true | false`. Read it from
`partStatus` (it is current; the login copy is from sign-in time). When it is false, do not
show the eBay quantity at all.

## 2. Settings: `GET setting/id/:Type`

No login needed. `data.statusList` lists the statuses the app can filter by, in display order:
Inventory 1, Listed 2, Revised 3, Relisted 4, Re6M 8, Ended 5, Sold 6, Deleted 7. Each entry is
`{ "status": 8, "statusText": "Re6M", "statusColor": "#A855F7" }`; send `status` back as
`filteredStatusCode` on `product/list`.

## 3. Part search: `POST product/partSearch`

Request: `{ "partNo": "TEST123" }`.

- **Matching:** the part number must **start with** what was typed: `TEST123` finds TEST123,
  TEST12345 and TEST1234567, not XTEST123. Case, dashes, underscores and spaces are ignored;
  leading zeros are optional. An empty search returns an empty list.
- **Order:** the exact part number first, then longer ones A to Z; copies of one part number
  newest first.

Each row:

| field | meaning |
|---|---|
| `_id` | product id |
| `partNumber`, `condition`, `status`, `boxNumber` | as stored; `boxNumber` is `""` when none |
| `statusText`, `statusColor` | label and colour (above) |
| `statusDate` | the date to show beside the status: the record's last change (= `modifiedDate`) |
| `createdDate`, `modifiedDate` | when added, when last changed; `0` when none |
| `lastListedDate` | when it last went on eBay; absent if never listed |

## 4. Product list: `POST product/list`

The request is as before (`user`, `partNo`, `boxNo`, `brand`, `partTitle`, `paginator`), plus:

| field | values | effect |
|---|---|---|
| `filteredStatusCode` | absent, `""` or `"NA"` = no filter; a code `1`-`8` from `statusList`; several as `[2, 3]` or `"2,3"` | only parts in those statuses. `1` also returns status 0. `8` = Re6M; `4` = Relisted without the Re6M parts; `4,8` = every status-4 part. Anything else: HTTP 400 |
| `filteredDateOrder` | absent, `"NA"` or `1` = created date; `2` = modified date | newest first on that date. Anything else: HTTP 400 |

- **`partNo`:** matches from the start, as in part search. When one is typed, the exact part
  number comes first (TEST123 before TEST12345), then the rest, each group newest first on the
  chosen date, across all pages.
- **Rows:** as before, plus `statusText` and `statusColor`.

## 5. Part status: `POST product/partStatus`

Request: `{ "objectId": "<product _id>" }`, or `{ "id": "<part number>" }` for the newest record
with that part number. The reply is the part as before, plus `canUpdateEbay`, `hasPendingOrder`,
`ebayMessage`, `statusText`, `statusColor`, and `boxNumber`, `createdDate`, `modifiedDate`
(always present, `""` / `0` / `false` when none).

| field | meaning |
|---|---|
| `canUpdateEbay` | true only when this user may change eBay **and** the listing has no order waiting for an invoice. false: show no eBay quantity field (or show it disabled) |
| `hasPendingOrder` | true: an order on this listing is not invoiced yet, so the eBay quantity is locked, as on the website |
| `ebayMessage` | when `hasPendingOrder` is true, the reason to show the user (names the order). `""` otherwise |

## 6. `restockCheck` — when the user taps Next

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
90 days ago. The user can still restock without the eBay quantity (see 7).

## 7. `updateProduct` — Save

Send what the app sends today, plus:

| field | when |
|---|---|
| `ebayQuantity` | the listing's quantity after this restock (1..`maxEbayQuantity`). Leave it **out** for a stock-only save. |
| `requestId` | **required with `ebayQuantity`.** Make one per Save (e.g. a UUID) and send the SAME value if you retry that Save. 8–100 of `A-Z a-z 0-9 . _ : -`. |

Without both fields `updateProduct` behaves exactly as before.

**What `requestId` is.** A one-time id that **the app generates** for each tap of Save (for
example `crypto.randomUUID()`); the server does not issue it. It protects against a double
restock: on a poor connection the app may send the same Save twice (a timeout, then a retry).
The server remembers each `requestId` it has seen, so the second copy gets the first answer
back and adds nothing - no units added twice, no second eBay revise. Rules:

- a **new** Save (the user taps Save again, for another restock) → a **new** `requestId`;
- a **retry** of the same Save (no answer came back) → the **same** `requestId`;
- the first copy still running → `409`: wait, then refresh the part.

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

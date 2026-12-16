import { colorCode } from '../util/constant';

/**
 * A part's status as the app shows it.
 *
 * statusText: the website's label (AutoChecker-AdminUI-React, inventoryStatus.ts), so the
 * phone and the browser name a status the same way.
 *
 * statusColor: ONE hex colour, the WEBSITE's (Sabarish, 2026-12-17: "match the website
 * colours, Ended as grey", then "#fde68a color code they are using"). Each is the TEXT
 * colour of the website's status badge in DARK mode, the 200 shade (AutoChecker-AdminUI-React
 * src/pages/ecommerce/statusTone.ts, dark:text-<hue>-200) - what the Inventory page shows -
 * so a square in the app and a badge there are the same colour:
 *   Listed   amber   #FDE68A     Sold     emerald #A7F3D0
 *   Revised  sky     #BAE6FD     Deleted  rose    #FECDD3
 *   Relisted indigo  #C7D2FE     Re6M     purple  #E9D5FF
 *   Ended    slate   #E2E8F0 (grey: the website gives Ended no colour of its own)
 * Inventory (0, 1, 8 and anything unknown) is not on the website's Inventory page and
 * keeps the app's red (colorCode.Red).
 *
 * Status 4 is split by `autoRelisted`: a listing eBay relisted by itself after six months
 * is "Re6M" (purple), one a person relisted is "Relisted" (indigo).
 */
export interface StatusLabel {
    statusText: string;
    statusColor: string;
}

const INVENTORY: StatusLabel = { statusText: 'Inventory', statusColor: colorCode.Red };

/** The website's status colours (statusTone.ts): each badge's dark-mode text colour. */
export const WEBSITE_STATUS_COLOUR = {
    Listed: '#FDE68A',
    Revised: '#BAE6FD',
    Relisted: '#C7D2FE',
    Ended: '#E2E8F0',
    Sold: '#A7F3D0',
    Deleted: '#FECDD3',
    Re6M: '#E9D5FF',
} as const;

const BY_STATUS: Record<number, StatusLabel> = {
    2: { statusText: 'Listed', statusColor: WEBSITE_STATUS_COLOUR.Listed },
    3: { statusText: 'Revised', statusColor: WEBSITE_STATUS_COLOUR.Revised },
    4: { statusText: 'Relisted', statusColor: WEBSITE_STATUS_COLOUR.Relisted },
    5: { statusText: 'Ended', statusColor: WEBSITE_STATUS_COLOUR.Ended },
    6: { statusText: 'Sold', statusColor: WEBSITE_STATUS_COLOUR.Sold },
    7: { statusText: 'Deleted', statusColor: WEBSITE_STATUS_COLOUR.Deleted },
};

/**
 * The statuses the app can filter by, one entry each, with label and colour - sent once in
 * the settings reply (GET /setting/id/:Type). `status` is the code to send back as
 * product/list's filteredStatusCode. Built from statusLabel() itself, so it cannot disagree
 * with the rows.
 *
 * Re6M is entry 8, after Relisted (Sabarish, 2026-12-17). 8 is a FILTER CODE, the website's
 * own: a Re6M part is stored as status 4 with autoRelisted true, and its row says status 4
 * with statusText "Re6M". So the app should colour and label a row from the row's own
 * statusText / statusColor, never by looking its status up in this list.
 * Not offered: 0 ("Inventory" is offered once, as 1, and filtering on 1 returns the 0s
 * too) and a stored legacy status 8, which part rows still label "Inventory".
 */
export interface StatusListEntry extends StatusLabel {
    status: number;
}

const RE6M_FILTER_CODE = 8;

export function statusList(): StatusListEntry[] {
    const entry = (status: number): StatusListEntry => ({ status, ...statusLabel(status) });
    return [
        ...[1, 2, 3, 4].map(entry),
        { status: RE6M_FILTER_CODE, ...statusLabel(4, true) },
        ...[5, 6, 7].map(entry),
    ];
}

/** 0, 1, 8 and anything unknown are "Inventory", as on the website. */
export function statusLabel(status: unknown, autoRelisted?: unknown): StatusLabel {
    // Stored as a number on most records and a string on some.
    const s = Number(status);
    const label = BY_STATUS[s] || INVENTORY;
    if (s === 4 && (autoRelisted === true || autoRelisted === 'true')) {
        return { statusText: 'Re6M', statusColor: WEBSITE_STATUS_COLOUR.Re6M };
    }
    return { statusText: label.statusText, statusColor: label.statusColor };
}

/**
 * A record's autoRelisted, however it was read.
 *
 * MobileAPI's product schema does not declare autoRelisted (AdminAPI writes it), and
 * Mongoose hides an undeclared field on a loaded document: doc.autoRelisted is undefined
 * while doc.get('autoRelisted') and toObject() have it. So product/list and the UUID list,
 * which read find() documents, labelled every Re6M part "Relisted" (reported 2026-12-17,
 * A77EUESJBXHX). Plain objects (aggregate, toObject) are read directly.
 */
export function autoRelistedOf(record: any): unknown {
    if (!record) return undefined;
    return typeof record.get === 'function' ? record.get('autoRelisted') : record.autoRelisted;
}

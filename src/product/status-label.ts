import { colorCode } from '../util/constant';

/**
 * A part's status as the app shows it.
 *
 * statusText: the website's label (AutoChecker-AdminUI-React, inventoryStatus.ts), so the
 * phone and the browser name a status the same way.
 *
 * statusColor: ONE hex colour, the WEBSITE's (Sabarish, 2026-12-17: "match the website
 * colours, Ended as grey"). Each is the 500 shade of the hue the website's status badge
 * uses (AutoChecker-AdminUI-React src/pages/ecommerce/statusTone.ts), so a square in the
 * app and a badge on the Inventory page read as the same colour:
 *   Listed   amber   #F59E0B     Sold     emerald #10B981
 *   Revised  sky     #0EA5E9     Deleted  rose    #F43F5E
 *   Relisted indigo  #6366F1     Re6M     purple  #A855F7
 *   Ended    slate   #94A3B8 (grey: the website gives Ended no colour of its own)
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

/** The website's status colours (statusTone.ts), as the 500 shade of each hue. */
export const WEBSITE_STATUS_COLOUR = {
    Listed: '#F59E0B',
    Revised: '#0EA5E9',
    Relisted: '#6366F1',
    Ended: '#94A3B8',
    Sold: '#10B981',
    Deleted: '#F43F5E',
    Re6M: '#A855F7',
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
 * The statuses 1-7, one entry each, with label and colour - sent once in the settings
 * reply (GET /setting/id/:Type) so the app can build a legend or colour a status it gets
 * without a label. Built from statusLabel() itself, so it cannot disagree with the rows.
 *
 * Left out on purpose (Sabarish, 2026-12-14): the Re6M variant of 4 and the legacy 8. The
 * part rows still label them - "Re6M" for 4 + autoRelisted, "Inventory" for 8 - this list
 * just does not offer them as entries of their own.
 */
export interface StatusListEntry extends StatusLabel {
    status: number;
}

export function statusList(): StatusListEntry[] {
    // No 0: "Inventory" is offered once, as 1, and filtering on 1 returns the 0s too
    // (status-filter.ts). Part rows still label a 0 "Inventory".
    return [1, 2, 3, 4, 5, 6, 7].map((status) => ({ status, ...statusLabel(status) }));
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

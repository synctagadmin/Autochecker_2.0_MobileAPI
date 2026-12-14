import { colorCode } from '../util/constant';

/**
 * A part's status as the app shows it.
 *
 * statusText: the website's label (AutoChecker-AdminUI-React, inventoryStatus.ts), so the
 * phone and the browser name a status the same way.
 *
 * statusColor: ONE hex colour, the app's own palette - the squares the app already draws
 * beside each part in its search dropdown (colorCode in util/constant.ts). Decided
 * 2026-12-14: app users keep the colours they know, rather than the website's badges.
 *   Red    0, 1, 8 and anything unknown (in stock)
 *   Yellow 2, 3 (listed, revised)
 *   Blue   4, 5 (relisted / Re6M, ended)
 *   Green  6 (sold)
 *   Purple 7 (deleted on eBay)
 *
 * Status 4 is split by `autoRelisted` for the label only: a listing eBay relisted by itself
 * after six months is "Re6M", one a person relisted is "Relisted". Both are Blue. Only an
 * explicit true counts, as on the website.
 */
export interface StatusLabel {
    statusText: string;
    statusColor: string;
}

const INVENTORY: StatusLabel = { statusText: 'Inventory', statusColor: colorCode.Red };

const BY_STATUS: Record<number, StatusLabel> = {
    2: { statusText: 'Listed', statusColor: colorCode.Yellow },
    3: { statusText: 'Revised', statusColor: colorCode.Yellow },
    4: { statusText: 'Relisted', statusColor: colorCode.Blue },
    5: { statusText: 'Ended', statusColor: colorCode.Blue },
    6: { statusText: 'Sold', statusColor: colorCode.Green },
    7: { statusText: 'Deleted on eBay', statusColor: colorCode.Purple },
};

/**
 * Every status the app can meet, with its label and colour - sent once in the settings
 * reply (GET /setting/id/:Type) so the app can build a legend or colour a status it gets
 * without a label. Built from statusLabel() itself, so it cannot disagree with the rows.
 * Re6M is status 4 with autoRelisted: true.
 */
export interface StatusListEntry extends StatusLabel {
    status: number;
    autoRelisted?: boolean;
}

export function statusList(): StatusListEntry[] {
    const entries: StatusListEntry[] = [];
    for (const status of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
        entries.push({ status, ...statusLabel(status) });
        if (status === 4) entries.push({ status, autoRelisted: true, ...statusLabel(status, true) });
    }
    return entries;
}

/** 0, 1, 8 and anything unknown are "Inventory", as on the website. */
export function statusLabel(status: unknown, autoRelisted?: unknown): StatusLabel {
    // Stored as a number on most records and a string on some.
    const s = Number(status);
    const label = BY_STATUS[s] || INVENTORY;
    if (s === 4 && (autoRelisted === true || autoRelisted === 'true')) {
        return { statusText: 'Re6M', statusColor: label.statusColor };
    }
    return { statusText: label.statusText, statusColor: label.statusColor };
}

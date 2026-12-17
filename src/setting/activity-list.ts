import { AVAILABLE_QUANTITY_ACTIVITY, EBAY_QUANTITY_ACTIVITY } from '../util/partFields';

/**
 * Activity types the servers write themselves, added to the settings activity list
 * (settings.OtherInfo.Activity) when the stored list does not have them yet.
 *
 * The app's activity filter is built from that list, and the list is a database document:
 * a type written by code but missing there shows under "All" only. On 2026-12-17 staging
 * lacked 20 and 21, and production lacked 18 to 21. Adding them here means no settings
 * write per database, and each new install gets them too (decided 2026-12-17, option 1).
 *
 *   18 Part Number, 19 Brand        AdminAPI, part-number-activity.ts
 *   20 Available Quantity, 21 eBay   this service, util/partFields.ts (mobile restock)
 *
 * Appended at the end, in Id order, so nothing already in the list moves (the website reads
 * some names by position). An entry the database already has is kept as stored. The same
 * list is in AdminAPI src/common/activity-list.ts; keep the two equal.
 */
export const SERVER_ACTIVITIES: ReadonlyArray<{ Id: number; name: string }> = [
  { Id: 18, name: 'Part Number' },
  { Id: 19, name: 'Brand' },
  AVAILABLE_QUANTITY_ACTIVITY,
  EBAY_QUANTITY_ACTIVITY,
];

/** OtherInfo with any missing server activity types appended; unchanged when none are missing. */
export function withServerActivities(otherInfo: any): any {
  if (!otherInfo || typeof otherInfo !== 'object' || !Array.isArray(otherInfo.Activity)) return otherInfo;
  const have = new Set(otherInfo.Activity.map((a: any) => Number(a?.Id)));
  const missing = SERVER_ACTIVITIES.filter((a) => !have.has(a.Id));
  if (missing.length === 0) return otherInfo;
  return { ...otherInfo, Activity: [...otherInfo.Activity, ...missing.map((a) => ({ Id: a.Id, name: a.name, value: '' }))] };
}

import { SERVER_ACTIVITIES, withServerActivities } from './activity-list';

const base = (ids: number[]) => ids.map((Id) => ({ Id, name: `n${Id}`, value: '' }));
const PRODUCTION = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17]; // 2026-12-17
const STAGING = [...PRODUCTION, 18, 19];

describe('settings activity list: server-written types', () => {
  it('production (no 18-21): appends all four, after everything stored', () => {
    const out = withServerActivities({ Activity: base(PRODUCTION), Colors: ['Red'] });
    expect(out.Activity.map((a) => a.Id)).toEqual([...PRODUCTION, 18, 19, 20, 21]);
    expect(out.Activity.slice(-2)).toEqual([
      { Id: 20, name: 'Available Quantity', value: '' },
      { Id: 21, name: 'eBay Quantity', value: '' },
    ]);
    expect(out.Colors).toEqual(['Red']);
  });

  it('staging (has 18, 19): appends 20 and 21 only, keeping the stored 18 and 19', () => {
    const out = withServerActivities({ Activity: base(STAGING) });
    expect(out.Activity.map((a) => a.Id)).toEqual([...STAGING, 20, 21]);
    expect(out.Activity.find((a) => a.Id === 18).name).toBe('n18');
  });

  it('never moves a stored entry', () => {
    const stored = base(PRODUCTION);
    expect(withServerActivities({ Activity: stored }).Activity.slice(0, stored.length)).toEqual(stored);
  });

  it('a complete list, or no list, is returned as it is', () => {
    const full = { Activity: base([...STAGING, 20, 21]) };
    expect(withServerActivities(full)).toBe(full);
    expect(withServerActivities({ Colors: [] })).toEqual({ Colors: [] });
    expect(withServerActivities(undefined)).toBeUndefined();
  });

  it('matches the ids the activity rows are written under', () => {
    expect(SERVER_ACTIVITIES.map((a) => [a.Id, a.name])).toEqual([[18, 'Part Number'], [19, 'Brand'], [20, 'Available Quantity'], [21, 'eBay Quantity']]);
  });
});

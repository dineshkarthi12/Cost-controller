import { describe, expect, it } from 'vitest';
import { RESOURCES } from '@toprock/shared';
import { copyValues, type Rec } from '../src/features/resources/ResourceViews';

describe('"same as last time" on New forms', () => {
  it('site diary: today’s date, same conditions, activities from yesterday’s next-day plan, no observations copied', () => {
    const rec = { id: 'd1', date: '2026-11-19T00:00:00.000Z', shift: 'DAY', weather: 'RAIN', workingHours: '08:00–18:00', location: 'Tower A', activitiesPerformed: 'Slab casting', nextDayPlan: 'Deshuttering L5', safetyObservations: 'Helmet missing', remarks: 'x' } as unknown as Rec;
    expect(copyValues(RESOURCES.siteDiaries, rec, '2026-11-20')).toEqual({ shift: 'DAY', weather: 'RAIN', workingHours: '08:00–18:00', location: 'Tower A', activitiesPerformed: 'Deshuttering L5', date: '2026-11-20' });
  });

  it('manpower report: lines copied without ids or computed values', () => {
    const rec = { id: 'm1', date: '2026-11-19', shift: 'DAY', contractorId: 'c1', remarks: 'old', lines: [{ id: 'l1', trade: 'Mason', category: 'SKILLED', actualCount: 6, hourlyRate: '110', amount: '5280', costCodeId: 'cc1', _labels: { costCodeId: '03-200 Concrete' } }] } as unknown as Rec;
    const v = copyValues(RESOURCES.manpowerReports, rec, '2026-11-20');
    expect(v).toMatchObject({ date: '2026-11-20', shift: 'DAY', contractorId: 'c1' });
    expect(v.remarks).toBeUndefined();
    expect(v.lines).toEqual([{ trade: 'Mason', category: 'SKILLED', actualCount: 6, hourlyRate: '110', costCodeId: 'cc1', _labels: { costCodeId: '03-200 Concrete' } }]);
  });

  it('MR: "required by" keeps its lead time from the day of the request, never in the past', () => {
    const rec = { id: 'r1', createdAt: '2026-11-10T09:00:00.000Z', requiredBy: '2026-11-17', priority: 'HIGH', lines: [{ materialId: 'm1', qty: '200', unit: 'BAG', stockAvailable: '50' }] } as unknown as Rec;
    const v = copyValues(RESOURCES.mrs, rec, '2026-11-20');
    expect(v).toMatchObject({ requiredBy: '2026-11-27', priority: 'HIGH', lines: [{ materialId: 'm1', qty: '200', unit: 'BAG' }] });
    expect(copyValues(RESOURCES.mrs, { ...rec, createdAt: '2026-11-20T08:00:00Z', requiredBy: '2026-11-01' } as Rec, '2026-11-20').requiredBy).toBe('2026-11-20');
  });
});

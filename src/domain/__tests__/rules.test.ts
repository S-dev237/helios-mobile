import { refusalOf, type CommandLog, type ControlContext } from '../control/commands';
import { grossGain, netGain, summarize, type DailyEnergy } from '../energy/energy';
import { detectInDays, detectInFrames } from '../monitoring/rules';
import type { Frame } from '../tracking/tracker';

const day = (key: string, mobile: number, fixed: number, tracker: number, regulated = false): DailyEnergy => ({ day: key, mobile, fixed, tracker, regulated });

describe('energy', () => {
  it('applies the gain formulas of the cahier des charges', () => {
    const energy = { mobile: 135, fixed: 100, tracker: 5 };
    expect(grossGain(energy)).toBeCloseTo(0.35);
    expect(netGain(energy)).toBeCloseTo(0.3);
    expect(netGain({ mobile: 0, fixed: 0, tracker: 1 })).toBeNull();
  });

  it('means the gains of finished, unregulated days, and totals them all', () => {
    const summary = summarize([day('2026-12-18', 130, 100, 5), day('2026-12-19', 90, 100, 5, true), day('2026-12-20', 120, 100, 5), day('2026-12-21', 10, 10, 1)], '2026-12-21');
    expect(summary.meanNetGain).toBeCloseTo(0.2);
    expect(summary).toMatchObject({ countedDays: 2, regulatedDays: 1, total: { mobile: 350, fixed: 310, tracker: 16 } });
  });
});

describe('anomalies', () => {
  const frame = (index: number, faults: string[] = [], power = { mobile: 20, fixed: 15 }) => ({ at: index * 300_000, faults, power }) as Frame;

  it('confirms a missing peripheral over two cycles, once per episode', () => {
    expect(detectInFrames([frame(0), frame(1, ['peripheral_missing']), frame(2)])).toEqual([]);
    const lasting = [frame(0), frame(1, ['peripheral_missing']), frame(2, ['peripheral_missing']), frame(3, ['peripheral_missing'])];
    expect(detectInFrames([...lasting, frame(4)])).toEqual([{ rule: 'peripheral_missing', start: 300_000, end: 1_200_000 }]);
    expect(detectInFrames(lasting)).toEqual([{ rule: 'peripheral_missing', start: 300_000, end: null }]);
  });

  it('sees a mobile panel far below the fixed one, not a low Sun', () => {
    const six = (power: Frame['power']) => Array.from({ length: 6 }, (_, index) => frame(index, [], power));
    expect(detectInFrames(six({ mobile: 5, fixed: 15 }))).toMatchObject([{ rule: 'low_production' }]);
    expect(detectInFrames(six({ mobile: 1, fixed: 4 }))).toEqual([]);
    const regulated = Array.from({ length: 6 }, (_, index) => frame(index, ['battery_regulated'], { mobile: 5, fixed: 15 }));
    expect(detectInFrames(regulated).map(({ rule }) => rule)).toEqual(['battery_regulated']);
  });

  it('flags a hungry tracker (T6) and a ratio falling over more than five days (M3)', () => {
    expect(detectInDays([day('2026-12-01', 100, 80, 11)])).toEqual([{ rule: 'tracker_consumption', day: '2026-12-01' }]);
    const falling = [140, 138, 135, 131, 128, 125, 120].map((mobile, index) => day(`2026-12-0${index + 1}`, mobile, 100, 4));
    expect(detectInDays(falling)).toEqual([{ rule: 'mobile_ratio_declining', day: '2026-12-07' }]);
    expect(detectInDays(falling.slice(1))).toEqual([]);
  });
});

describe('commands', () => {
  const context = (log: Partial<CommandLog> = {}, state: Frame['state'] = 'tracking'): ControlContext => ({
    tracker: { cyclePeriodS: 300 } as ControlContext['tracker'],
    frame: { state, correctionMode: 'panel' } as Frame,
    log: { items: [], quota: { used: 0, limit: 10 }, ...log },
  });
  const sent = { id: '1', request: { type: 'cycle', seconds: 600 }, status: 'sent', requestedAt: 0, settledAt: null } as const;

  it('stays within what the downlink can carry', () => {
    expect(refusalOf({ type: 'cycle', seconds: 60 }, context())).toBeNull();
    expect(refusalOf({ type: 'cycle', seconds: 59 }, context())).toBe('out_of_range');
    expect(refusalOf({ type: 'cycle', seconds: 3601 }, context())).toBe('out_of_range');
    expect(refusalOf({ type: 'hibernation', active: true, minutes: 0 }, context())).toBe('out_of_range');
  });

  it('refuses what would waste a downlink', () => {
    expect(refusalOf({ type: 'cycle', seconds: 300 }, context())).toBe('unchanged');
    expect(refusalOf({ type: 'hibernation', active: false, minutes: null }, context())).toBe('unchanged');
    expect(refusalOf({ type: 'hibernation', active: false, minutes: null }, context({}, 'hibernation'))).toBeNull();
    expect(refusalOf({ type: 'cycle', seconds: 900 }, context({ items: [sent] }))).toBe('pending');
    expect(refusalOf({ type: 'clock' }, context({ items: [sent] }))).toBeNull();
    expect(refusalOf({ type: 'clock' }, context({ quota: { used: 10, limit: 10 } }))).toBe('quota');
    expect(refusalOf({ type: 'clock' }, context({ quota: null }))).toBeNull();
  });
});

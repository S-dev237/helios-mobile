import type { DayKey } from '../shared/time';

/** A day's energy, in watt-hours, of the two panels and of the tracker itself. */
export interface Energy {
  mobile: number;
  fixed: number;
  tracker: number;
}

export interface DailyEnergy extends Energy {
  day: DayKey;
  /** A battery reached its regulation threshold: the regulator limited the current, the comparison is skewed (E5). */
  regulated: boolean;
}

/** The specification's targets (cahier des charges, table 11.1). */
export const TARGETS = {
  /** Mean net gain, at least. */
  netGain: 0.25,
  /** Share of the mobile panel's energy the tracker may consume, at most. */
  trackerShare: 0.1,
  /** Days of measurement a mean needs before it means anything. */
  campaignDays: 3,
} as const;

/** G = (Emobile − Efixe) / Efixe. */
export function grossGain({ mobile, fixed }: Energy): number | null {
  return fixed > 0 ? (mobile - fixed) / fixed : null;
}

/** Gnet = (Emobile − Econso − Efixe) / Efixe. */
export function netGain({ mobile, fixed, tracker }: Energy): number | null {
  return fixed > 0 ? (mobile - tracker - fixed) / fixed : null;
}

export function trackerShare({ mobile, tracker }: Energy): number | null {
  return mobile > 0 ? tracker / mobile : null;
}

export interface EnergySummary {
  total: Energy;
  /** Means of the daily gains (cahier des charges §5.2), over `countedDays`. */
  meanNetGain: number | null;
  meanGrossGain: number | null;
  countedDays: number;
  regulatedDays: number;
}

const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

/**
 * A period's production. The gains are the mean of the days' gains, over finished days only: `today` is still being
 * measured, and a regulated day compares a throttled panel with one that is not.
 */
export function summarize(days: DailyEnergy[], today: DayKey): EnergySummary {
  const total = days.reduce<Energy>(
    (sum, day) => ({ mobile: sum.mobile + day.mobile, fixed: sum.fixed + day.fixed, tracker: sum.tracker + day.tracker }),
    { mobile: 0, fixed: 0, tracker: 0 },
  );
  const counted = days.filter((day) => day.day < today && !day.regulated && day.fixed > 0);
  return {
    total,
    meanNetGain: mean(counted.map((day) => netGain(day)!)),
    meanGrossGain: mean(counted.map((day) => grossGain(day)!)),
    countedDays: counted.length,
    regulatedDays: days.filter((day) => day.regulated).length,
  };
}

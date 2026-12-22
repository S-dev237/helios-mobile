import { TARGETS, trackerShare, type DailyEnergy } from '../energy/energy';
import type { Frame } from '../tracking/tracker';
import type { FaultCode, RuleCode } from './catalogue';

/** An anomaly over time: `end` is null while it lasts. */
export interface Episode {
  rule: string;
  start: number;
  end: number | null;
}

/** Frames in a row before a reported fault becomes an alert: one isolated value proves nothing. */
const CONFIRMATION: Partial<Record<string, number>> = {
  peripheral_missing: 2,
  correction_saturated: 3,
  ldr_inconsistent: 2,
  gps_missing: 3,
  correction_suspended: 12,
  battery_regulated: 3,
} satisfies Partial<Record<FaultCode, number>>;

/** Below this the panels are in the shade or the Sun is low: their ratio is noise. Watts. */
const MEANINGFUL_POWER = 5;
const LOW_PRODUCTION_RATIO = 0.6;
const LOW_PRODUCTION_FRAMES = 6;
/** A fall over « plus de 5 jours »: six daily drops in a row. */
const DECLINE_DAYS = 6;

function runs(frames: Frame[], holds: (frame: Frame) => boolean, needed: number, rule: string): Episode[] {
  const episodes: Episode[] = [];
  let start: number | null = null;
  let length = 0;
  for (const frame of frames) {
    if (holds(frame)) {
      start ??= frame.at;
      length += 1;
      continue;
    }
    if (start !== null && length >= needed) episodes.push({ rule, start, end: frame.at });
    start = null;
    length = 0;
  }
  if (start !== null && length >= needed) episodes.push({ rule, start, end: null });
  return episodes;
}

/** The anomalies frames show, in time order (frames must be). */
export function detectInFrames(frames: Frame[]): Episode[] {
  const reported = new Set(frames.flatMap((frame) => frame.faults));
  const episodes = [...reported].flatMap((fault) => runs(frames, (frame) => frame.faults.includes(fault), CONFIRMATION[fault] ?? 1, fault));
  // A full battery throttles its panel: that is regulation (E5), not a weak panel.
  const low = ({ power, faults }: Frame) =>
    !faults.includes('battery_regulated') && power.fixed > MEANINGFUL_POWER && power.mobile < LOW_PRODUCTION_RATIO * power.fixed;
  episodes.push(...runs(frames, low, LOW_PRODUCTION_FRAMES, 'low_production'));
  return episodes.sort((a, b) => a.start - b.start);
}

export interface DayAnomaly {
  rule: RuleCode;
  day: string;
}

/** The anomalies finished days show, in day order (days must be). */
export function detectInDays(days: DailyEnergy[]): DayAnomaly[] {
  const anomalies: DayAnomaly[] = [];
  let falling = 0;
  days.forEach((day, index) => {
    if ((trackerShare(day) ?? 0) > TARGETS.trackerShare) anomalies.push({ rule: 'tracker_consumption', day: day.day });
    const previous = days[index - 1];
    const falls = previous && previous.fixed > 0 && day.fixed > 0 && day.mobile / day.fixed < previous.mobile / previous.fixed;
    falling = falls ? falling + 1 : 0;
    if (falling === DECLINE_DAYS) anomalies.push({ rule: 'mobile_ratio_declining', day: day.day });
  });
  return anomalies;
}

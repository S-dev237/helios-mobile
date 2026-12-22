export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A calendar day at the tracker's site, 'YYYY-MM-DD'. Its days start at the site's midnight, wherever the phone is. */
export type DayKey = string;

export function dayKey(at: number, utcOffsetMin: number): DayKey {
  return new Date(at + utcOffsetMin * MINUTE).toISOString().slice(0, 10);
}

export function dayStart(day: DayKey, utcOffsetMin: number): number {
  return Date.parse(`${day}T00:00:00Z`) - utcOffsetMin * MINUTE;
}

export function addDays(day: DayKey, count: number): DayKey {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
}

/** Every day from `from` to `to`, both included. */
export function daysBetween(from: DayKey, to: DayKey): DayKey[] {
  const days: DayKey[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

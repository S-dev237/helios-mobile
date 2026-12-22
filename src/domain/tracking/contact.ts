import { SECOND } from '../shared/time';
import type { Frame, Tracker } from './tracker';

/** « Aucune trame reçue depuis plus de trois périodes » (cahier des charges, table 10.6). */
export const SILENCE_PERIODS = 3;

export type Contact =
  | { kind: 'never' }
  | { kind: 'live'; lastAt: number; nextAt: number }
  | { kind: 'silent'; lastAt: number };

/**
 * Whether the tracker still talks. No data is never good news: past three periods the last values are history, and
 * every screen must say so instead of showing them as the present.
 */
export function contactOf(frame: Frame | null, tracker: Pick<Tracker, 'uplinkPeriodS'>, now: number): Contact {
  if (!frame) return { kind: 'never' };
  const period = tracker.uplinkPeriodS * SECOND;
  const lastAt = frame.receivedAt;
  return now - lastAt > SILENCE_PERIODS * period ? { kind: 'silent', lastAt } : { kind: 'live', lastAt, nextAt: lastAt + period };
}

import type { Contact } from '../tracking/contact';
import { ruleOf, type Severity } from './catalogue';

/** One episode of an anomaly: raised once, however many frames repeat it. */
export interface Alert {
  id: string;
  rule: string;
  raisedAt: number;
  clearedAt: number | null;
  acknowledgedAt: number | null;
}

const RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

export const severityOf = (alert: Pick<Alert, 'rule'>) => ruleOf(alert.rule).severity;
export const isOpen = (alert: Alert) => alert.clearedAt === null;

/** Still open and worth a person's attention: what the badge counts and what a notification is for. */
export const needsAttention = (alert: Alert) => isOpen(alert) && !alert.acknowledgedAt && severityOf(alert) !== 'info';

export function byUrgency(a: Alert, b: Alert): number {
  return RANK[severityOf(a)] - RANK[severityOf(b)] || b.raisedAt - a.raisedAt;
}

/**
 * The server cannot tell the phone that nothing arrives, least of all when it is the one unreachable: the app raises
 * this alert itself. Its id is the last contact, so one silence is one alert.
 */
export function silenceAlert(contact: Contact): Alert | null {
  if (contact.kind !== 'silent') return null;
  return { id: `silent-${contact.lastAt}`, rule: 'silent', raisedAt: contact.lastAt, clearedAt: null, acknowledgedAt: null };
}

import { router } from 'expo-router';
import { isOpen, severityOf, type Alert } from '@/domain/monitoring/alerts';
import { ruleOf } from '@/domain/monitoring/catalogue';
import { duration, moment } from './format';
import { LinkRow, SeverityIcon } from './primitives';

export function alertTiming(alert: Alert, now: number, utcOffsetMin: number): string {
  if (alert.clearedAt !== null) return `${moment(alert.raisedAt, now, utcOffsetMin).replace(/^à/, 'Aujourd’hui à').replace(/^./, (first) => first.toUpperCase())}, pendant ${duration(alert.clearedAt - alert.raisedAt)}`;
  return `Depuis ${duration(Math.max(0, now - alert.raisedAt))}${alert.acknowledgedAt ? ' · prise en compte' : ''}`;
}

export function AlertRow({ alert, now, utcOffsetMin, last }: { alert: Alert; now: number; utcOffsetMin: number; last?: boolean }) {
  return (
    <LinkRow
      title={ruleOf(alert.rule).title}
      detail={alertTiming(alert, now, utcOffsetMin)}
      leading={<SeverityIcon severity={severityOf(alert)} quiet={!isOpen(alert) || alert.acknowledgedAt !== null} />}
      onPress={() => router.push({ pathname: '/alert/[id]', params: { id: alert.id } })}
      last={last}
    />
  );
}

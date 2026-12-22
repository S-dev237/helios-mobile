import type { Alert } from '@/domain/monitoring/alerts';
import { ruleOf } from '@/domain/monitoring/catalogue';

/** Tells phones of an alert; resolves to the tokens that no longer lead to one. */
export type SendPush = (tokens: string[], alert: Alert) => Promise<string[]>;

/** https://docs.expo.dev/push-notifications/sending-notifications/ : what the Helios server does for each new alert. */
export const sendExpoPush: SendPush = async (tokens, alert) => {
  const { title, condition } = ruleOf(alert.rule);
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify(
      // Expo takes 100 messages a request: far more phones than Helios has.
      tokens.map((to) => ({
        to,
        title,
        body: condition,
        data: { url: `/alert/${encodeURIComponent(alert.id)}` },
        channelId: 'alerts',
        priority: 'high',
        sound: 'default',
        // The same alert sent twice replaces itself instead of piling up.
        tag: alert.id,
        collapseId: alert.id,
      })),
    ),
  });
  if (!response.ok) throw new Error(`Expo push: ${response.status} ${await response.text()}`);
  const { data } = (await response.json()) as { data: { status: string; message?: string; details?: { error?: string } }[] };
  for (const ticket of data) if (ticket.status === 'error') console.warn('[push]', ticket.message);
  return tokens.filter((_, index) => data[index]?.details?.error === 'DeviceNotRegistered');
};

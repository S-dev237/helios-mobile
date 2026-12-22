import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import type { Notifier } from '@/application/ports';
import { ruleOf } from '@/domain/monitoring/catalogue';

const CHANNEL = 'alerts';

export const canNotify = Platform.OS !== 'web';

if (canNotify) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
  });
}

/** Android 13 only asks for the permission, and only shows a push, once its channel exists. */
async function createChannel(): Promise<void> {
  if (Platform.OS === 'android') {
    // Without its channel (Expo Go refuses it), an alert still shows, on the library's own.
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Alertes du suiveur', importance: AndroidImportance.HIGH }).catch((error) => console.warn('[notifications]', error));
  }
}

/** Asks once; returns whether alerts may be shown. */
export async function allowNotifications(): Promise<boolean> {
  if (!canNotify) return false;
  await createChannel();
  const { granted } = await Notifications.getPermissionsAsync();
  return granted || (await Notifications.requestPermissionsAsync()).granted;
}

/** What a server needs to push to this phone; null where no push can arrive (Expo Go, or no EAS project yet). */
export async function pushToken(): Promise<string | null> {
  const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId;
  if (!canNotify || !projectId || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null;
  if (!(await Notifications.getPermissionsAsync()).granted) return null;
  await createChannel();
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

export const phoneNotifier: Notifier = {
  async notify(alert) {
    if (!canNotify) return;
    const { title, condition } = ruleOf(alert.rule);
    await Notifications.scheduleNotificationAsync({
      identifier: alert.id,
      content: { title, body: condition, data: { url: `/alert/${encodeURIComponent(alert.id)}` } },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    });
  },
};

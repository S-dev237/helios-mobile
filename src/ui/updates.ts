import { getLastNotificationResponse } from 'expo-notifications';
import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { MINUTE } from '@/domain/shared/time';

const CHECK_EVERY = 30 * MINUTE;
/** Gone this long, nobody is in the middle of something: a server key copied from another app takes less. */
const AWAY = 5 * MINUTE;

const lastTapped = () => getLastNotificationResponse()?.notification.request.identifier;

/**
 * Over-the-air updates. The library fetches one at launch but only runs it at the next cold start, which may never come
 * on a phone that keeps the app open. Here it is also looked for on each return, and applied after an absence: never
 * under someone's finger, nor when a notification has just been tapped, whose alert must open.
 */
export function useUpdates(): void {
  const { isUpdatePending } = Updates.useUpdates();
  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let left = { at: Date.now(), tapped: lastTapped() };
    let checkedAt = Date.now();
    const subscription = AppState.addEventListener('change', (state) => {
      const now = Date.now();
      if (state === 'background') left = { at: now, tapped: lastTapped() };
      if (state !== 'active') return;
      if (isUpdatePending) {
        if (now - left.at > AWAY && lastTapped() === left.tapped) void Updates.reloadAsync().catch(() => undefined);
      } else if (now - checkedAt > CHECK_EVERY) {
        checkedAt = now;
        void Updates.checkForUpdateAsync()
          .then(({ isAvailable }) => (isAvailable ? Updates.fetchUpdateAsync() : null))
          // Offline: the next return tries again.
          .catch(() => undefined);
      }
    });
    return () => subscription.remove();
  }, [isUpdatePending]);
}

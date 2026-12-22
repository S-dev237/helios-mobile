import { Geist_400Regular } from '@expo-google-fonts/geist/400Regular';
import { Geist_500Medium } from '@expo-google-fonts/geist/500Medium';
import { Geist_600SemiBold } from '@expo-google-fonts/geist/600SemiBold';
import { useFonts } from 'expo-font';
import { useQueryClient } from '@tanstack/react-query';
import { addNotificationReceivedListener, useLastNotificationResponse } from 'expo-notifications';
import { Stack, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { canNotify } from '@/infrastructure/device/notifications';
import { HeliosProvider } from '@/ui/helios';
import { colors } from '@/ui/theme';
import { useUpdates } from '@/ui/updates';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({ Geist_400Regular, Geist_500Medium, Geist_600SemiBold });
  const ready = loaded || error !== null;
  useUpdates();

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;
  return (
    <HeliosProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.ground } }} />
      {canNotify ? <NotificationLink /> : null}
    </HeliosProvider>
  );
}

/** A tapped notification opens its alert; one that arrives while the app is open refreshes what is on screen. */
function NotificationLink() {
  const response = useLastNotificationResponse();
  const url = response?.notification.request.content.data?.url;
  useEffect(() => {
    if (typeof url === 'string' && url.startsWith('/alert/')) router.push(url as `/alert/${string}`);
  }, [url]);
  const queryClient = useQueryClient();
  useEffect(() => {
    const subscription = addNotificationReceivedListener(() => void queryClient.invalidateQueries());
    return () => subscription.remove();
  }, [queryClient]);
  return null;
}

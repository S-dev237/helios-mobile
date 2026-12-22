import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { needsAttention } from '@/domain/monitoring/alerts';
import { useSystem } from '@/ui/helios';
import { BellIcon, ControlIcon, ProductionIcon, TrackerIcon } from '@/ui/icons';
import { colors, text } from '@/ui/theme';

export default function TabsLayout() {
  const { view } = useSystem();
  const { bottom } = useSafeAreaInsets();
  const waiting = view?.alerts.filter(needsAttention).length ?? 0;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.ground, borderTopColor: colors.line, elevation: 0, height: 62 + bottom, paddingTop: 5 },
        tabBarLabelStyle: { fontFamily: text.tab.fontFamily, fontSize: text.tab.fontSize, lineHeight: 16 },
        tabBarBadgeStyle: { backgroundColor: colors.alarm, color: colors.onAccent, fontFamily: text.tab.fontFamily, fontSize: 11 },
        sceneStyle: { backgroundColor: colors.ground },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Système', tabBarIcon: ({ color }) => <TrackerIcon color={String(color)} size={24} /> }} />
      <Tabs.Screen name="production" options={{ title: 'Production', tabBarIcon: ({ color }) => <ProductionIcon color={String(color)} size={24} /> }} />
      <Tabs.Screen name="alerts" options={{ title: 'Alertes', tabBarBadge: waiting || undefined, tabBarIcon: ({ color }) => <BellIcon color={String(color)} size={24} /> }} />
      <Tabs.Screen name="control" options={{ title: 'Commandes', tabBarIcon: ({ color }) => <ControlIcon color={String(color)} size={24} /> }} />
    </Tabs>
  );
}

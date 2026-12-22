import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, focusManager, useQuery } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { GatewayError } from '@/application/errors';
import { overviewQuery, refreshOnEvents } from '@/application/queries';
import { loadSettings, saveOperatorKey, saveSettings, type Settings } from '@/application/settings';
import { createHelios, pushSync, type Helios } from '@/composition';
import { silenceAlert } from '@/domain/monitoring/alerts';
import { DAY, SECOND, dayKey } from '@/domain/shared/time';
import { contactOf } from '@/domain/tracking/contact';
import { setBackgroundWatch } from '@/infrastructure/device/background';
import { phoneStore, secretStore } from '@/infrastructure/device/storage';

const KEPT = 7 * DAY;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: KEPT,
      // A refused key or a malformed answer will not get better by asking again.
      retry: (count, error) => count < 2 && !(error instanceof GatewayError && error.failure !== 'unreachable'),
    },
  },
});

/** The last known readings survive a restart without network. Not the day curves: Android caps a stored value at 2 MB. */
const persistOptions = {
  persister: createAsyncStoragePersister({ storage: AsyncStorage, key: 'helios.reads', throttleTime: 5 * SECOND }),
  maxAge: KEPT,
  buster: '1',
  dehydrateOptions: {
    shouldDehydrateQuery: ({ queryKey, state }: { queryKey: readonly unknown[]; state: { status: string } }) => state.status === 'success' && queryKey[1] !== 'frames',
  },
};

interface Session extends Helios {
  settings: Settings;
  operatorKey: string | null;
  /** Whether the server pushes the alerts to this phone; otherwise the phone looks for them itself. */
  pushed: boolean;
  /** Whether orders may be given: the server only takes them from the operator. */
  canControl: boolean;
  configure(settings: Settings, operatorKey: string | null): Promise<void>;
  /** Forgets this source's reads: the simulation was moved, nothing read before holds. */
  forget(): void;
  /** Counts the times it happened. */
  revision: number;
}

const SessionContext = createContext<Session | null>(null);

export function useHelios(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useHelios must be used inside HeliosProvider');
  return session;
}

interface Opened {
  helios: Helios;
  settings: Settings;
  operatorKey: string | null;
}

const open = async (settings: Settings, operatorKey: string | null): Promise<Opened> => ({ helios: await createHelios(settings, operatorKey), settings, operatorKey });

export function HeliosProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    void loadSettings(phoneStore, secretStore)
      .then(({ settings, operatorKey }) => open(settings, operatorKey))
      .then(setOpened);
    if (Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
    return () => subscription.remove();
  }, []);

  const helios = opened?.helios;
  useEffect(() => (helios ? refreshOnEvents(queryClient, helios.gateway, helios.bus) : undefined), [helios]);

  const [pushed, setPushed] = useState(false);
  const settings = opened?.settings;
  useEffect(() => {
    if (!settings) return;
    let current = true;
    const align = async () => {
      const byServer = await pushSync.sync(settings);
      if (!current) return;
      setPushed(byServer);
      await setBackgroundWatch(settings.notifications && !byServer);
    };
    align().catch((error) => console.warn('[notifications]', error));
    return () => void (current = false);
  }, [settings]);

  const configure = useCallback(async (settings: Settings, operatorKey: string | null) => {
    await Promise.all([saveSettings(phoneStore, settings), saveOperatorKey(secretStore, operatorKey)]);
    setOpened(await open(settings, operatorKey));
  }, []);

  const session = useMemo<Session | null>(
    () =>
      opened
        ? {
            ...opened.helios,
            settings: opened.settings,
            operatorKey: opened.operatorKey,
            pushed,
            canControl: opened.helios.simulation !== null || opened.operatorKey !== null,
            configure,
            revision,
            forget: () => {
              setRevision((count) => count + 1);
              void queryClient.resetQueries({ queryKey: [opened.helios.gateway.id] });
            },
          }
        : null,
    [opened, pushed, configure, revision],
  );

  if (!session) return null;
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <SessionContext value={session}>{children}</SessionContext>
    </PersistQueryClientProvider>
  );
}

/** The source's present, refreshed often enough for « il y a 2 min » and for the Sun. */
export function useNow(): number {
  const { gateway, revision } = useHelios();
  const [now, setNow] = useState(() => gateway.now());
  useEffect(() => {
    const update = () => setNow(gateway.now());
    const first = setTimeout(update);
    const timer = setInterval(update, 10 * SECOND);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [gateway, revision]);
  return now;
}

/** The overview, and what follows from it at this instant. */
export function useSystem() {
  const { gateway, watch } = useHelios();
  const now = useNow();
  const query = useQuery(overviewQuery(gateway, watch));
  const { data, isError, dataUpdatedAt } = query;
  if (!data) return { ...query, now, view: null };
  // Offline, it is the phone that hears nothing: the tracker is judged on what was known at the last answer.
  const knownAt = isError ? Math.min(now, dataUpdatedAt) : now;
  const contact = contactOf(data.frame, data.tracker, knownAt);
  const silence = silenceAlert(contact);
  const offset = data.tracker.site.utcOffsetMin;
  return {
    ...query,
    now,
    view: { ...data, alerts: silence ? [silence, ...data.alerts] : data.alerts, contact, offline: isError, knownAt, offset, today: dayKey(now, offset) },
  };
}

export type SystemView = NonNullable<ReturnType<typeof useSystem>['view']>;

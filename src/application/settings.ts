import type { KeyValueStore } from './ports';

export interface Settings {
  source: 'simulation' | 'server';
  serverUrl: string;
  notifications: boolean;
}

/** Written into the app when it is built (.env). Expo only replaces this exact expression. */
const SERVER = process.env.EXPO_PUBLIC_HELIOS_SERVER;

export const DEFAULT_SETTINGS: Settings = { source: SERVER ? 'server' : 'simulation', serverUrl: SERVER ?? '', notifications: false };

const SETTINGS_KEY = 'helios.settings';
const OPERATOR_KEY = 'helios.operatorKey';

export async function loadSettings(store: KeyValueStore, secrets: KeyValueStore): Promise<{ settings: Settings; operatorKey: string | null }> {
  const [saved, operatorKey] = await Promise.all([store.get(SETTINGS_KEY), secrets.get(OPERATOR_KEY)]);
  return { settings: { ...DEFAULT_SETTINGS, ...(saved ? JSON.parse(saved) : null) }, operatorKey };
}

export const saveSettings = (store: KeyValueStore, settings: Settings) => store.set(SETTINGS_KEY, JSON.stringify(settings));

export const saveOperatorKey = (secrets: KeyValueStore, key: string | null) => (key ? secrets.set(OPERATOR_KEY, key) : secrets.remove(OPERATOR_KEY));

const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[\w-]+\.local)$/;

/**
 * The server's address as the person types it, made whole; null when it cannot be used. The operator key travels with
 * every request, so plain http is for the local network only.
 */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim().replace(/\/+$/, '');
  const match = /^(?:(https?):\/\/)?([\w.-]+)(:\d{1,5})?(\/[\w./-]*)?$/i.exec(text);
  if (!match) return null;
  const [, scheme, host, port = '', path = ''] = match;
  const local = PRIVATE_HOST.test(host.toLowerCase());
  if (!local && !host.includes('.')) return null;
  const protocol = scheme?.toLowerCase() ?? (local ? 'http' : 'https');
  if (protocol === 'http' && !local) return null;
  return `${protocol}://${host.toLowerCase()}${port}${path}`;
}

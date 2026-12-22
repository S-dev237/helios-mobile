import { GatewayError } from './errors';
import type { KeyValueStore, PhoneRegistry } from './ports';
import type { Settings } from './settings';

/** Where this phone is registered, and under which token. */
interface Registration {
  server: string;
  token: string;
}

const KEY = 'helios.push';

const read = async (store: KeyValueStore): Promise<Registration | null> => {
  const saved = await store.get(KEY);
  return saved ? JSON.parse(saved) : null;
};

const wantedServer = ({ notifications, source, serverUrl }: Settings) => (notifications && source === 'server' ? serverUrl : null);

/**
 * An alert has one sender. The server that registered this phone tells it at once, even asleep; without one (simulation,
 * server without push, Expo Go), the phone watches by itself.
 */
export async function isPushed(store: KeyValueStore, settings: Settings): Promise<boolean> {
  const registration = await read(store);
  return registration !== null && registration.server === wantedServer(settings);
}

/** Keeps the server's list of phones in line with the settings. */
export class PushSync {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: KeyValueStore,
    private readonly registryAt: (server: string) => PhoneRegistry,
    /** Null when this phone cannot receive a push. */
    private readonly phoneToken: () => Promise<string | null>,
  ) {}

  /** At each opening and each change of settings: a token can change. Resolves to whether the server does the telling. */
  sync(settings: Settings): Promise<boolean> {
    // One at a time: switched on then off, the phone must end up forgotten.
    const synced = this.queue.then(() => this.align(settings));
    this.queue = synced.catch(() => undefined);
    return synced;
  }

  private async align(settings: Settings): Promise<boolean> {
    const server = wantedServer(settings);
    const known = await read(this.store);
    const token = server ? await this.phoneToken().catch(() => null) : null;

    if (known && (known.server !== server || (token && token !== known.token))) {
      const forgotten = await this.registryAt(known.server).forgetPhone(known.token).then(() => true, answered);
      // Kept when nobody answered: switched off without network, it is asked again at the next opening.
      if (forgotten) await this.store.remove(KEY);
    }
    if (server && token) {
      const registered = await this.registryAt(server).registerPhone(token).then(() => true, (error) => (answered(error) ? false : null));
      if (registered) await this.store.set(KEY, JSON.stringify({ server, token } satisfies Registration));
      // Refused: this server does not push. No answer: an earlier registration still stands.
      if (registered === false) await this.store.remove(KEY);
    }
    return isPushed(this.store, settings);
  }
}

const answered = (error: unknown) => !(error instanceof GatewayError && error.failure === 'unreachable');

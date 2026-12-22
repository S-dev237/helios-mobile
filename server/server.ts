import { MINUTE } from '@/domain/shared/time';
import { createApi } from './api';
import { Commands } from './commands';
import { ingest } from './ingest';
import { Link, type LinkOptions } from './link';
import { sendExpoPush, type SendPush } from './push';
import { Store } from './store';
import { Watch } from './watch';
import { fetchOpenMeteo, type FetchWeather } from './weather';

const WEATHER_PERIOD = 15 * MINUTE;

export interface ServerOptions {
  databaseUrl: string;
  mqtt: LinkOptions;
  operatorKey: string;
  host: string;
  port: number;
  push?: SendPush;
  weather?: FetchWeather;
  now?: () => number;
}

export interface HeliosServer {
  url: string;
  /** What the server does every minute. */
  tick(): Promise<void>;
  close(): Promise<void>;
}

/** Puts the pieces together: the only place that knows them all. */
export async function startServer({ databaseUrl, mqtt, operatorKey, host, port, push = sendExpoPush, weather = fetchOpenMeteo, now = Date.now }: ServerOptions): Promise<HeliosServer> {
  const store = new Store(databaseUrl);
  const watch = new Watch(store, push, now);
  const link: Link = new Link({ ...mqtt, now }, {
    uplink: async (event) => {
      const received = await ingest(store, event);
      if (!received) return;
      // The frame is saved. What follows is worked out again at the next one, so a failure must not have it sent back.
      const { tracker, frame } = received;
      await commands.frameArrived(tracker, frame).catch((error) => console.error('[commands]', error));
      await watch.frameArrived(tracker, frame).catch((error) => console.error('[watch]', error));
    },
    acknowledgement: (event) => commands.acknowledged(event),
    unreadable: (devEui, payload, reason) => store.rejectFrame(devEui, now(), null, payload, reason),
    isReady: () => store.isAlive(),
  });
  const commands = new Commands(store, link, now);
  const api = createApi({ store, commands, link, operatorKey, now });

  const tick = async () => {
    await commands.failExpired();
    // Just reconnected: the broker is still handing over what came meanwhile.
    if (link.upSince !== null && now() - link.upSince >= MINUTE) await watch.lookForSilence();
    await watch.announce();
  };
  const readWeather = async () => {
    for (const tracker of await store.trackers()) await store.addWeather(tracker.id, await weather(tracker.site));
  };
  const every = (period: number, name: string, task: () => Promise<void>) => setInterval(() => void task().catch((error) => console.warn(`[${name}]`, String(error))), period);
  const timers = [every(MINUTE, 'tick', tick), every(WEATHER_PERIOD, 'weather', readWeather)];
  void readWeather().catch((error) => console.warn('[weather]', String(error)));

  const url = await api.listen({ host, port });
  return {
    url,
    tick,
    close: async () => {
      timers.forEach(clearInterval);
      await api.close();
      await link.close();
      await store.close();
    },
  };
}

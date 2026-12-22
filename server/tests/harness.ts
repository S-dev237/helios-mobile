import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Client } from 'pg';
import type { Alert } from '@/domain/monitoring/alerts';
import { HOUR, MINUTE, SECOND, addDays, dayStart, type DayKey } from '@/domain/shared/time';
import type { Frame, Weather } from '@/domain/tracking/tracker';
import { HttpGateway } from '@/infrastructure/http/http-gateway';
import { framesOfDay } from '@/infrastructure/simulation/world';
import { FakeTracker } from '../fake-tracker';
import { startServer, type HeliosServer } from '../server';

/** The services of compose.yaml: `npm run services` first. */
const POSTGRES = process.env.TEST_POSTGRES ?? '127.0.0.1:5440';
const MQTT = process.env.TEST_MQTT ?? 'mqtt://127.0.0.1:1884';
const DEV_EUI = '70b3d57ed0000001';
const KEY = 'test-operator';
export const OFFSET = 60;
export const PERIOD = 5 * MINUTE;

const FACTORY = { cyclePeriodS: 300, correctionMode: 'panel', hibernating: false } as const;

/** A day the simulation went through without a fault, so that a test only sees those it provokes. */
export const QUIET_DAY: DayKey = (() => {
  for (let day = '2026-12-01'; ; day = addDays(day, 1)) {
    if (framesOfDay(day, { config: () => FACTORY, faults: () => [] }).every(({ faults }) => !faults.length)) return day;
  }
})();
export const at = (hour: number, minute = 0) => dayStart(QUIET_DAY, OFFSET) + hour * HOUR + minute * MINUTE;

async function admin<T>(database: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: `postgres://postgres:helios@${POSTGRES}/${database}` });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Until it holds, for three seconds: events cross the broker. */
export async function eventually(check: () => Promise<void> | void): Promise<void> {
  const deadline = Date.now() + 3 * SECOND;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

export interface Bench {
  tracker: FakeTracker;
  /** The app's own client, without and with the operator key. */
  reader: HttpGateway;
  operator: HttpGateway;
  url: string;
  pushed: { tokens: string[]; alert: Alert }[];
  /** What Expo answers: the tokens gone, or a failure. */
  expo: { gone: string[]; down: boolean };
  tick(): Promise<void>;
  /** The time it is, for the server and the tracker. */
  setNow(now: number): void;
  /** Speaks at `at`, and waits until the server has the frame. */
  speak(at: number, change?: Partial<Frame>): Promise<Frame>;
  sql<T>(text: string): Promise<T[]>;
  stop(): Promise<void>;
  start(): Promise<void>;
}

/** A whole server on a database of its own, with a fake tracker and a clock that the test sets. */
export async function bench(t: TestContext, weather: () => Promise<Weather> = () => Promise.reject(new Error('no weather'))): Promise<Bench> {
  const database = `helios_test_${randomUUID().slice(0, 8)}`;
  const applicationId = randomUUID();
  await admin('postgres', (client) => client.query(`create database ${database}`));
  await admin(database, async (client) => {
    await client.query(readFileSync(join(__dirname, '../schema.sql'), 'utf8'));
    await client.query(`insert into trackers values ('helios-1', '${DEV_EUI}', 'Helios', 'ENSPY, Yaoundé', 3.8625, 11.5003, ${OFFSET})`);
  });

  let now = at(12);
  let server: HeliosServer | null = null;
  const pushed: Bench['pushed'] = [];
  const expo: Bench['expo'] = { gone: [], down: false };
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const url = `http://127.0.0.1:${port}`;
  const start = async () => {
    server = await startServer({
      databaseUrl: `postgres://helios_app:helios@${POSTGRES}/${database}`,
      mqtt: { url: MQTT, applicationId, clientId: `test-${applicationId}`, retryMs: 200 },
      operatorKey: KEY,
      host: '127.0.0.1',
      port,
      weather,
      push: async (tokens, alert) => {
        if (expo.down) throw new Error('Expo is down');
        pushed.push({ tokens, alert });
        return expo.gone;
      },
      now: () => now,
    });
    await eventually(async () => assert.equal((await fetch(`${url}/v1/health`)).status, 200));
  };
  const stop = async () => {
    await server?.close();
    server = null;
  };
  const tracker = await FakeTracker.connect({ url: MQTT, applicationId, devEui: DEV_EUI, now: () => now });
  const sql = <T>(text: string) => admin(database, async (client) => (await client.query(text)).rows as T[]);
  t.after(async () => {
    await stop();
    await tracker.close();
    await admin('postgres', (client) => client.query(`drop database ${database} with (force)`));
  });
  await start();

  const reader = new HttpGateway(url, null);
  return {
    tracker,
    reader,
    operator: new HttpGateway(url, KEY),
    url,
    pushed,
    expo,
    tick: async () => server?.tick(),
    setNow: (instant) => (now = instant),
    async speak(instant, change) {
      // At rest it speaks every half hour: the last frame may be that old.
      const [frame] = tracker.framesBetween(instant - 31 * MINUTE, instant).slice(-1);
      const spoken: Frame = { ...frame, at: instant, receivedAt: instant + 2 * SECOND, ...change };
      now = spoken.receivedAt;
      await tracker.speak(spoken, { answerDelay: 60 });
      if (server) await eventually(async () => assert.equal((await reader.overview()).frame?.receivedAt, spoken.receivedAt));
      return spoken;
    },
    sql,
    stop,
    start,
  };
}

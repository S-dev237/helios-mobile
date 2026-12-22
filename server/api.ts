import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import * as z from 'zod';
import { isOpen } from '@/domain/monitoring/alerts';
import { DAY, HOUR, SECOND, daysBetween } from '@/domain/shared/time';
import * as contract from '@/infrastructure/http/contract';
import type { Commands } from './commands';
import { uplinkPeriod } from './ingest';
import type { Link } from './link';
import type { Store, TrackerRecord } from './store';

const ALERT_HISTORY = 10 * DAY;
const WEATHER_LIFE = HOUR;
const MAX_DAYS = 366;
const MAX_PHONES = 100;

export interface ApiOptions {
  store: Store;
  commands: Commands;
  link: Pick<Link, 'upSince'>;
  operatorKey: string;
  now: () => number;
}

const day = z.iso.date();
const range = z.object({ from: day, to: day }).refine(({ from, to }) => from <= to && daysBetween(from, to).length <= MAX_DAYS, 'bad range');
const digest = (text: string) => createHash('sha256').update(text).digest();

/** The contract of docs/api.md. It speaks of one tracker: the first of the database. */
export function createApi({ store, commands, link, operatorKey, now }: ApiOptions): FastifyInstance {
  const api = Fastify({ logger: { level: 'warn' }, bodyLimit: 4096 });
  const expected = digest(`Bearer ${operatorKey}`);

  const theTracker = async (): Promise<TrackerRecord> => {
    const [tracker] = await store.trackers();
    if (!tracker) throw new Error('no tracker in the database');
    return tracker;
  };

  // The app also runs in a browser, from another origin. Nothing here relies on cookies.
  api.addHook('onRequest', async (request, reply) => {
    reply.headers({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
      'Cache-Control': 'no-store',
    });
    if (request.method === 'OPTIONS') return reply.code(204).send();
    if (request.method === 'POST' && !timingSafeEqual(digest(request.headers.authorization ?? ''), expected)) {
      return reply.code(401).send({ error: 'operator key required' });
    }
  });
  api.setNotFoundHandler((_, reply) => reply.code(404).send({ error: 'not found' }));
  api.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'invalid request' });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) return reply.code(status).send({ error: 'invalid request' });
    request.log.error(error);
    return reply.code(500).send({ error: 'internal error' });
  });

  api.get('/v1/overview', async () => {
    const tracker = await theTracker();
    const frame = await store.lastFrame(tracker.id);
    const alerts = (await store.alerts(tracker.id, now())).filter((alert) => isOpen(alert) && alert.rule !== 'silent');
    const weather = await store.weatherSince(tracker.id, now() - WEATHER_LIFE);
    return z.encode(contract.overview, { tracker: { ...tracker, uplinkPeriodS: uplinkPeriod(tracker, frame) / SECOND }, frame, weather, alerts });
  });

  api.get('/v1/frames', async ({ query }) => {
    const { day: asked } = z.object({ day }).parse(query);
    return z.encode(contract.frames, await store.framesOfDay((await theTracker()).id, asked));
  });

  api.get('/v1/energy', async ({ query }) => {
    const { from, to } = range.parse(query);
    return z.encode(contract.dailyEnergy, await store.dailyEnergy((await theTracker()).id, from, to));
  });

  // Silence is left out: the app works it out itself from the last frame (docs/api.md).
  api.get('/v1/alerts', async () => {
    const alerts = await store.alerts((await theTracker()).id, now() - ALERT_HISTORY);
    return z.encode(contract.alerts, alerts.filter(({ rule }) => rule !== 'silent'));
  });

  api.post<{ Params: { id: string } }>('/v1/alerts/:id/acknowledgement', async ({ params }, reply) => {
    await store.acknowledgeAlert(params.id, now());
    return reply.code(204).send();
  });

  api.get('/v1/commands', async () => z.encode(contract.commandLog, await commands.log(await theTracker())));

  api.post('/v1/commands', async ({ body }, reply) => {
    const outcome = await commands.send(await theTracker(), contract.commandRequest.parse(body));
    if ('command' in outcome) return reply.code(201).send(z.encode(contract.command, outcome.command));
    return reply.code(outcome.refusal === 'offline' ? 503 : outcome.refusal === 'out_of_range' ? 400 : 409).send({ error: outcome.refusal });
  });

  api.put<{ Params: { token: string } }>('/v1/phones/:token', async ({ params }, reply) => {
    const added = await store.addPhone(contract.phoneToken.parse(params.token), MAX_PHONES);
    return added ? reply.code(204).send() : reply.code(503).send({ error: 'too many phones' });
  });

  api.delete<{ Params: { token: string } }>('/v1/phones/:token', async ({ params }, reply) => {
    await store.forgetPhones([contract.phoneToken.parse(params.token)]);
    return reply.code(204).send();
  });

  // For whatever watches the server itself.
  api.get('/v1/health', async (_, reply) => {
    const database = await store.isAlive();
    const network = link.upSince !== null;
    return reply.code(database && network ? 200 : 503).send({ database, network });
  });

  return api;
}

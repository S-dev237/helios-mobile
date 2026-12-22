/**
 * The contract of docs/api.md, served for real by the simulated tracker: what the app's « Serveur » mode is tested
 * against, and a model for the Helios server. Development only: nothing is kept, and the key is public.
 *
 *   npm run server            → http://localhost:4310, operator key « helios »
 *
 * While it runs, typing « servo_overcurrent » (or another incident) provokes it, and « none » ends it.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createInterface } from 'node:readline';
import * as z from 'zod';
import { EventBus } from '@/application/events';
import type { KeyValueStore } from '@/application/ports';
import { Watch } from '@/application/watch';
import * as contract from '@/infrastructure/http/contract';
import { INCIDENTS, SimulationGateway } from '@/infrastructure/simulation/simulation-gateway';
import { sendExpoPush, type SendPush } from '../server/push';

export const OPERATOR_KEY = process.env.HELIOS_KEY ?? 'helios';

function memoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of request) body += chunk;
  return JSON.parse(body);
}

export interface ReferenceServer {
  http: Server;
  gateway: SimulationGateway;
  /** Looks for new alerts and pushes them. */
  observe(): Promise<void>;
}

export async function createReferenceServer(send: SendPush): Promise<ReferenceServer> {
  const gateway = await SimulationGateway.open(memoryStore());
  const phones = new Set<string>();
  const bus = new EventBus();
  const watch = new Watch(gateway, bus, memoryStore());
  bus.on('AlertRaised', async ({ alert }) => {
    if (phones.size) for (const gone of await send([...phones], alert)) phones.delete(gone);
  });

  const http = createServer(async (request, response) => {
    const answer = (status: number, body?: unknown) => {
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
      });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const url = new URL(request.url ?? '/', 'http://localhost');
    const route = `${request.method} ${url.pathname}`;
    const day = (name: string) => z.iso.date().parse(url.searchParams.get(name));
    try {
      if (request.method === 'OPTIONS') return answer(204);
      if (request.method === 'POST' && request.headers.authorization !== `Bearer ${OPERATOR_KEY}`) return answer(401, { error: 'operator key required' });
      if (route === 'GET /v1/overview') return answer(200, z.encode(contract.overview, await gateway.overview()));
      if (route === 'GET /v1/frames') return answer(200, z.encode(contract.frames, await gateway.frames(day('day'))));
      if (route === 'GET /v1/energy') return answer(200, z.encode(contract.dailyEnergy, await gateway.dailyEnergy(day('from'), day('to'))));
      if (route === 'GET /v1/alerts') return answer(200, z.encode(contract.alerts, await gateway.alerts()));
      if (route === 'GET /v1/commands') return answer(200, z.encode(contract.commandLog, await gateway.commandLog()));
      if (route === 'POST /v1/commands') return answer(201, z.encode(contract.command, await gateway.sendCommand(contract.commandRequest.parse(await readJson(request)))));
      const acknowledged = /^POST \/v1\/alerts\/([^/]+)\/acknowledgement$/.exec(route);
      if (acknowledged) {
        await gateway.acknowledgeAlert(decodeURIComponent(acknowledged[1]));
        return answer(204);
      }
      const phone = /^(PUT|DELETE) \/v1\/phones\/([^/]+)$/.exec(route);
      if (phone) {
        const token = contract.phoneToken.parse(decodeURIComponent(phone[2]));
        if (phone[1] === 'PUT') phones.add(token);
        else phones.delete(token);
        return answer(204);
      }
      return answer(404, { error: 'not found' });
    } catch (error) {
      const invalid = error instanceof z.ZodError || error instanceof SyntaxError;
      return answer(invalid ? 400 : 500, { error: invalid ? 'invalid request' : 'internal error' });
    }
  });
  return { http, gateway, observe: async () => watch.observe(await gateway.overview()) };
}

if (process.argv[1]?.endsWith('reference-server.ts')) {
  const port = Number(process.env.PORT ?? 4310);
  void createReferenceServer(sendExpoPush).then(({ http, gateway, observe }) => {
    const look = () => void observe().catch((error) => console.warn('[watch]', error));
    http.listen(port, () => console.log(`Helios reference server: http://localhost:${port}  (operator key: ${OPERATOR_KEY})\nIncidents: ${INCIDENTS.join(', ')}, none`));
    setInterval(look, 10_000);
    createInterface({ input: process.stdin }).on('line', (line) => {
      const incident = INCIDENTS.find((known) => known === line.trim()) ?? null;
      if (!incident && line.trim() !== 'none') return console.log(`Unknown incident. Try: ${INCIDENTS.join(', ')}, none`);
      void gateway.provoke(incident).then(look);
      console.log(incident ?? 'back to normal');
    });
  });
}

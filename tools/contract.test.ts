/** The app's HTTP client against the reference server, over a real socket (Jest's Expo preset replaces fetch). */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, it } from 'node:test';
import { normalizeServerUrl } from '@/application/settings';
import { HttpGateway } from '@/infrastructure/http/http-gateway';
import { OPERATOR_KEY, createReferenceServer, type ReferenceServer } from './reference-server';

let server: ReferenceServer;
let url: string;
const pushed: { tokens: string[]; rule: string }[] = [];
before(async () => {
  server = await createReferenceServer(async (tokens, { rule }) => {
    pushed.push({ tokens, rule });
    return [];
  });
  await new Promise<void>((resolve) => server.http.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
});
after(() => {
  server.http.closeAllConnections();
  server.http.close();
});

it('reads every view, instants back in milliseconds', async () => {
  const gateway = new HttpGateway(url, null);
  const { frame, tracker } = await gateway.overview();
  assert.equal(tracker.site.name, 'ENSPY, Yaoundé');
  assert.ok(frame && Math.abs(Date.now() - frame.receivedAt) < 6 * 60_000);
  const frames = await gateway.frames('2026-12-01');
  assert.equal(frames.length, 288);
  assert.equal(frames[0].at, Date.parse('2026-12-01T00:00:00+01:00'));
  assert.equal((await gateway.dailyEnergy('2026-12-01', '2026-12-07')).length, 7);
  assert.ok(Array.isArray(await gateway.alerts()));
});

it('only lets the operator act', async () => {
  await assert.rejects(new HttpGateway(url, null).sendCommand({ type: 'clock' }), { failure: 'unauthorized' });
  const operator = new HttpGateway(url, OPERATOR_KEY);
  const command = await operator.sendCommand({ type: 'cycle', seconds: 600 });
  assert.equal(command.status, 'sent');
  assert.deepEqual(command.request, { type: 'cycle', seconds: 600 });
  assert.deepEqual((await operator.commandLog()).quota, { used: 1, limit: 10 });
  await operator.acknowledgeAlert('some/alert');
});

it('pushes a new alert once, to the phones that asked for it', async () => {
  const gateway = new HttpGateway(url, null);
  await server.gateway.setHour(12);
  await server.observe();
  await gateway.registerPhone('ExponentPushToken[one]');
  await gateway.registerPhone('ExponentPushToken[two]');
  await gateway.forgetPhone('ExponentPushToken[two]');
  await assert.rejects(gateway.registerPhone('someone'), { failure: 'server' });
  pushed.length = 0;
  await server.gateway.provoke('servo_overcurrent');
  await server.observe();
  await server.observe();
  assert.deepEqual(pushed, [{ tokens: ['ExponentPushToken[one]'], rule: 'servo_overcurrent' }]);
});

it('names what went wrong', async (t) => {
  await assert.rejects(new HttpGateway('http://127.0.0.1:1', null).overview(), { failure: 'unreachable' });
  await assert.rejects(new HttpGateway(`${url}/elsewhere`, null).overview(), { failure: 'server' });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ items: [{ id: 1 }], quota: null })));
  await assert.rejects(new HttpGateway(url, null).commandLog(), { failure: 'contract', message: /^items\.0\.id/ });
});

it('makes the server address whole, and refuses plain http outside the local network', () => {
  const read: [string, string | null][] = [
    ['helios.enspy.cm', 'https://helios.enspy.cm'],
    ['https://helios.enspy.cm/api/', 'https://helios.enspy.cm/api'],
    ['192.168.1.20:4000', 'http://192.168.1.20:4000'],
    ['http://localhost:4000', 'http://localhost:4000'],
    ['http://helios.enspy.cm', null],
    ['http://10.evil.com', null],
    ['helios', null],
    ['', null],
  ];
  for (const [input, expected] of read) assert.equal(normalizeServerUrl(input), expected, input);
});

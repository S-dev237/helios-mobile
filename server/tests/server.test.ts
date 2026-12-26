/** The whole server, over real sockets: PostgreSQL, Mosquitto, a fake tracker, and the app's own HTTP client. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MINUTE, SECOND } from '@/domain/shared/time';
import { encodeFrame } from '../codec';
import { PERIOD, QUIET_DAY, at, bench, eventually } from './harness';

const rules = (alerts: { rule: string }[]) => alerts.map(({ rule }) => rule).sort();

it('gives the app what the tracker measured', async (t) => {
  const { reader, speak, sql } = await bench(t, async () => ({ at: at(12) - 5 * MINUTE, cloudCover: 40, irradiance: 700, source: 'Open-Meteo' }));
  assert.equal((await reader.overview()).frame, null);

  const first = await speak(at(12));
  const second = await speak(at(12, 5));
  const { tracker, frame, weather, alerts } = await reader.overview();
  assert.deepEqual(frame, second);
  assert.deepEqual(tracker, {
    id: 'helios-1',
    name: 'Helios',
    site: { name: 'ENSPY, Yaoundé', latitude: 3.8625, longitude: 11.5003, utcOffsetMin: 60 },
    cyclePeriodS: 300,
    uplinkPeriodS: 300,
  });
  assert.deepEqual(alerts, []);
  assert.equal(weather?.irradiance, 700);
  assert.deepEqual(await reader.frames(QUIET_DAY), [first, second]);
  assert.deepEqual(await reader.dailyEnergy('2026-11-01', QUIET_DAY), [{ day: QUIET_DAY, ...second.energy, regulated: false }]);
  assert.deepEqual(await sql('select rssi, snr, octet_length(payload) as size from frames limit 1'), [{ rssi: -97, snr: 7.5, size: 32 }]);
});

it('keeps one copy of a frame delivered twice, and writes down what it cannot read', async (t) => {
  const { reader, speak, tracker, sql, url } = await bench(t);
  const frame = await speak(at(12));
  await tracker.speak(frame);
  const event = { deduplicationId: '7d2b3c1e-0000-4000-8000-000000000001', time: new Date(at(12, 1)).toISOString(), fPort: 1 };
  const deviceInfo = { devEui: '70b3d57ed0000001' };
  const good = encodeFrame({ ...frame, cycleMinutes: 5 }).toString('base64');
  await tracker.publish('up', 'not json');
  await tracker.publish('up', { ...event, deviceInfo, data: good.slice(4) });
  await tracker.publish('up', { ...event, deviceInfo, data: good, fPort: 2 });
  await tracker.publish('up', { ...event, deviceInfo: { devEui: 'ffffffffffffffff' }, data: good });
  await speak(at(12, 5));
  assert.equal((await reader.frames(QUIET_DAY)).length, 2);
  const refused = await sql<{ reason: string }>('select reason from rejected_frames order by id');
  assert.deepEqual(refused.map(({ reason }) => reason), ['message ChirpStack illisible', '29 octets au lieu de 32', 'port 2 inattendu', 'appareil inconnu']);
  assert.equal((await fetch(`${url}/v1/health`)).status, 200);
});

it('adds up the energy of a tracker that restarted', async (t) => {
  const { reader, speak } = await bench(t);
  await speak(at(11), { energy: { mobile: 50, fixed: 40, tracker: 1 } });
  await speak(at(11, 5), { energy: { mobile: 52, fixed: 41.5, tracker: 1.1 } });
  await speak(at(11, 10), { energy: { mobile: 0.5, fixed: 0.4, tracker: 0.01 } });
  await speak(at(11, 15), { energy: { mobile: 2.5, fixed: 2, tracker: 0.05 } });
  assert.deepEqual(await reader.dailyEnergy(QUIET_DAY, QUIET_DAY), [{ day: QUIET_DAY, mobile: 54.5, fixed: 43.5, tracker: 1.15, regulated: false }]);
});

it('does not believe a clock that is wrong', async (t) => {
  const { reader, speak } = await bench(t);
  const frame = await speak(at(12));
  const spoken = { ...frame, at: at(9), receivedAt: at(12, 5) + 2 * SECOND };
  await speak(at(12, 5), { at: spoken.at });
  const { frame: last, alerts } = await reader.overview();
  assert.equal(last?.at, spoken.receivedAt);
  assert.deepEqual(last?.faults, ['clock_unreliable']);
  assert.deepEqual(rules(alerts), ['clock_unreliable']);
});

it('only lets the operator act', async (t) => {
  const { reader, operator, url } = await bench(t);
  await assert.rejects(reader.sendCommand({ type: 'clock' }), { failure: 'unauthorized' });
  await assert.rejects(reader.acknowledgeAlert('x'), { failure: 'unauthorized' });
  await operator.acknowledgeAlert('unknown');
  const status = async (path: string, init?: RequestInit) => (await fetch(`${url}/v1${path}`, init)).status;
  const post = { method: 'POST', headers: { Authorization: 'Bearer test-operator', 'Content-Type': 'application/json' } };
  assert.deepEqual(
    await Promise.all([
      status('/frames?day=yesterday'),
      status('/energy?from=2026-12-02&to=2026-12-01'),
      status('/energy?from=2000-01-01&to=2026-12-01'),
      status('/commands', { ...post, body: '{"type":"reboot"}' }),
      status('/commands', { ...post, body: '{' }),
      status('/commands', { ...post, body: '{"type":"cycle","seconds":5}' }),
      status('/commands', { ...post, body: JSON.stringify({ type: 'clock', padding: 'x'.repeat(5000) }) }),
      status('/phones/someone', { method: 'PUT' }),
      status('/elsewhere'),
      status('/commands', { method: 'OPTIONS' }),
    ]),
    [400, 400, 400, 400, 400, 400, 413, 400, 404, 204],
  );
});

it('follows a command from the request to its acknowledgement', async (t) => {
  const { reader, operator, speak, tracker } = await bench(t);
  await speak(at(12));
  const command = await operator.sendCommand({ type: 'cycle', seconds: 600 });
  assert.equal(command.status, 'sent');
  await eventually(() => assert.equal(tracker.waiting.length, 1));
  await assert.rejects(operator.sendCommand({ type: 'cycle', seconds: 900 }), { failure: 'server', message: /409/ });

  await speak(at(12, 5));
  assert.deepEqual(tracker.obeyed, [{ type: 'cycle', seconds: 600 }]);
  assert.equal((await reader.commandLog()).items[0].status, 'sent');
  const answer = await speak(at(12, 15));
  await eventually(async () => {
    const { items, quota } = await reader.commandLog();
    assert.deepEqual([items[0].status, items[0].settledAt, quota], ['acknowledged', answer.receivedAt, null]);
  });
  assert.equal((await reader.overview()).tracker.uplinkPeriodS, 600);
  await assert.rejects(operator.sendCommand({ type: 'cycle', seconds: 600 }), { message: /409/ });
});

it('sends a lost command again, and gives up in the end', async (t) => {
  const { reader, operator, speak, tracker, setNow, tick } = await bench(t);
  await speak(at(12));
  await operator.sendCommand({ type: 'correction', mode: 'ldr' });
  await eventually(() => assert.equal(tracker.waiting.length, 1));
  tracker.deaf = true;
  await speak(at(12, 5));
  assert.deepEqual(tracker.obeyed, []);
  await speak(at(12, 10));
  await eventually(() => assert.equal(tracker.obeyed.length + tracker.waiting.length, 1));
  await speak(at(12, 15));
  await speak(at(12, 20));
  await eventually(async () => assert.equal((await reader.commandLog()).items[0].status, 'acknowledged'));
  assert.deepEqual(tracker.obeyed, [{ type: 'correction', mode: 'ldr' }]);

  await operator.sendCommand({ type: 'hibernation', active: true, minutes: 60 });
  setNow(at(12, 39));
  await tick();
  assert.equal((await reader.commandLog()).items[0].status, 'sent');
  setNow(at(12, 41));
  await tick();
  assert.equal((await reader.commandLog()).items[0].status, 'failed');
});

it('tells the time when the tracker can hear it, not before', async (t) => {
  const { reader, operator, speak, tracker } = await bench(t);
  await speak(at(12));
  await operator.sendCommand({ type: 'clock' });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(tracker.waiting.length, 0);

  // Heard in the same exchange: the server answered within ChirpStack's delay.
  await speak(at(12, 5));
  assert.deepEqual(tracker.obeyed, [{ type: 'clock' }]);
  await speak(at(12, 10));
  await eventually(async () => assert.equal((await reader.commandLog()).items[0].status, 'acknowledged'));
  assert.deepEqual([tracker.obeyed.length, tracker.waiting.length], [1, 0]);
});

it('raises an alert once, tells the phones once, and closes it', async (t) => {
  const { reader, operator, speak, tracker, pushed, expo, tick } = await bench(t);
  await reader.registerPhone('ExponentPushToken[one]');
  await reader.registerPhone('ExponentPushToken[two]');
  await reader.registerPhone('ExponentPushToken[two]');
  await speak(at(12));

  expo.down = true;
  tracker.provoke('servo_overcurrent', at(12, 5));
  await speak(at(12, 5));
  await eventually(async () => assert.deepEqual(rules((await reader.overview()).alerts), ['servo_overcurrent']));
  expo.down = false;
  expo.gone = ['ExponentPushToken[two]'];
  await tick();
  await speak(at(12, 10));
  await tick();
  assert.deepEqual(pushed.map(({ tokens, alert }) => [tokens.sort(), alert.id]), [[['ExponentPushToken[one]', 'ExponentPushToken[two]'], `servo_overcurrent-${at(12, 5)}`]]);

  await operator.acknowledgeAlert(pushed[0].alert.id);
  tracker.provoke(null, 0);
  await speak(at(12, 15));
  await eventually(async () => {
    const [alert, ...others] = await reader.alerts();
    assert.deepEqual(others, []);
    assert.equal(alert.clearedAt, at(12, 15));
    assert.ok(alert.acknowledgedAt);
  });

  tracker.provoke('battery_low', at(12, 20));
  await speak(at(12, 20));
  await eventually(() => assert.deepEqual(pushed.slice(1).map(({ tokens, alert }) => [tokens, alert.rule]), [[['ExponentPushToken[one]'], 'battery_low']]));
});

it('waits for the confirmation the rules ask for', async (t) => {
  const { reader, speak, tracker } = await bench(t);
  tracker.provoke('peripheral_missing', at(12));
  await speak(at(12));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(await reader.alerts(), []);
  await speak(at(12, 5));
  await eventually(async () => assert.deepEqual((await reader.alerts()).map(({ rule, raisedAt }) => [rule, raisedAt]), [['peripheral_missing', at(12)]]));
});

it('keeps the name of an alert that lasts for days', async (t) => {
  const { reader, speak, tracker, sql } = await bench(t);
  tracker.provoke('battery_low', at(12));
  await speak(at(12));
  for (let hour = 18; hour <= 54; hour += 6) await speak(at(hour));
  await eventually(async () => assert.deepEqual((await reader.overview()).alerts.map(({ id }) => id), [`battery_low-${at(12)}`]));
  tracker.provoke(null, 0);
  await speak(at(54, 5));
  await speak(at(60));
  await eventually(async () => assert.deepEqual(await sql(`select count(*)::int as count from alerts where rule = 'battery_low'`), [{ count: 1 }]));
});

it('notices silence, by day and by night', async (t) => {
  const { reader, speak, setNow, tick, pushed } = await bench(t);
  await reader.registerPhone('ExponentPushToken[one]');
  const last = await speak(at(12));
  setNow(last.receivedAt + 3 * PERIOD - SECOND);
  await tick();
  assert.equal(pushed.length, 0);
  setNow(last.receivedAt + 3 * PERIOD + SECOND);
  await tick();
  await tick();
  assert.deepEqual(pushed.map(({ alert }) => alert.id), [`silent-${last.receivedAt}`]);
  assert.deepEqual(await reader.alerts(), []);

  const night = await speak(at(22));
  assert.equal(night.state, 'sleep');
  assert.equal((await reader.overview()).tracker.uplinkPeriodS, 1800);
  setNow(night.receivedAt + 85 * MINUTE);
  await tick();
  assert.equal(pushed.length, 1);
  setNow(night.receivedAt + 91 * MINUTE);
  await tick();
  assert.deepEqual(pushed[1].alert.id, `silent-${night.receivedAt}`);
});

it('does not obey while it tells the past', async (t) => {
  const { tracker, operator, speak } = await bench(t);
  await speak(at(12));
  await operator.sendCommand({ type: 'cycle', seconds: 600 });
  await eventually(() => assert.equal(tracker.waiting.length, 1));
  for (const frame of tracker.framesBetween(at(12, 5), at(12, 10))) await tracker.speak(frame, { past: true });
  assert.deepEqual([tracker.waiting.length, tracker.obeyed], [1, []]);
  await speak(at(12, 15));
  assert.deepEqual(tracker.obeyed, [{ type: 'cycle', seconds: 600 }]);
});

it('hears of a change of state at once, even at night', async (t) => {
  const { tracker } = await bench(t);
  tracker.provoke('battery_low', at(22, 1));
  tracker.provoke(null, at(22, 11));
  const sent = tracker.framesBetween(at(22), at(22, 44)).map((frame) => [(frame.at - at(22)) / MINUTE, frame.state]);
  assert.deepEqual(sent, [[0, 'sleep'], [5, 'safety'], [10, 'safety'], [15, 'sleep']]);
});

it('loses nothing while it is stopped, and does not ring for what is over', async (t) => {
  const { reader, speak, tracker, stop, start, setNow, tick, pushed } = await bench(t);
  await reader.registerPhone('ExponentPushToken[one]');
  await speak(at(12));
  await stop();
  tracker.provoke('servo_overcurrent', at(12, 10));
  const missed = [await speak(at(12, 5)), await speak(at(12, 10))];
  tracker.provoke(null, 0);
  missed.push(await speak(at(12, 15)), await speak(at(12, 20)));
  setNow(at(12, 22));
  await start();
  await eventually(async () => assert.deepEqual((await reader.frames(QUIET_DAY)).slice(1), missed));
  await eventually(async () => assert.deepEqual((await reader.alerts()).map(({ rule, clearedAt }) => [rule, clearedAt]), [['servo_overcurrent', at(12, 15)]]));
  await tick();
  assert.equal(pushed.length, 0);
});

it('works out what only whole days show', async (t) => {
  const { reader, speak } = await bench(t);
  await speak(at(17), { energy: { mobile: 100, fixed: 80, tracker: 15 } });
  await speak(at(24, 5), { energy: { mobile: 0, fixed: 0, tracker: 0.1 } });
  await eventually(async () => assert.deepEqual((await reader.overview()).alerts.map(({ rule, raisedAt }) => [rule, raisedAt]), [['tracker_consumption', at(24)]]));
});

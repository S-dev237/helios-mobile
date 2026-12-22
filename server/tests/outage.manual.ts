/** What happens when PostgreSQL or Mosquitto goes away. Restarts the containers of compose.yaml: `npm run test:outage`. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { it } from 'node:test';
import { SECOND } from '@/domain/shared/time';
import { QUIET_DAY, at, bench, eventually } from './harness';

const docker = (...args: string[]) => execFileSync('docker', args, { stdio: 'pipe' });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function patiently(check: () => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await eventually(check);
    } catch {
      await wait(SECOND);
    }
  }
  return check();
}

it('saves, once it is back, what came while the database was away', async (t) => {
  const { reader, speak, tracker, url } = await bench(t);
  await speak(at(12));
  docker('stop', 'helios-postgres-1');
  try {
    assert.equal((await fetch(`${url}/v1/health`)).status, 503);
    await assert.rejects(reader.overview(), { failure: 'server' });
    for (const minute of [5, 10]) {
      const [frame] = tracker.framesBetween(at(12, minute), at(12, minute));
      await tracker.speak(frame);
    }
    await wait(SECOND);
  } finally {
    docker('start', 'helios-postgres-1');
  }
  await patiently(async () => assert.equal((await reader.frames(QUIET_DAY)).length, 3));
  assert.equal((await fetch(`${url}/v1/health`)).status, 200);
});

it('finds the broker again after it restarted, and what it was keeping', async (t) => {
  const { reader, speak, tracker, stop, start, url } = await bench(t);
  await speak(at(12));
  docker('restart', 'helios-mosquitto-1');
  await patiently(async () => assert.equal((await fetch(`${url}/v1/health`)).status, 200));
  await wait(1500);
  await speak(at(12, 5));

  await stop();
  const [frame] = tracker.framesBetween(at(12, 10), at(12, 10));
  await tracker.speak(frame);
  docker('restart', 'helios-mosquitto-1');
  await wait(SECOND);
  await start();
  await patiently(async () => assert.equal((await reader.frames(QUIET_DAY)).length, 3));
});

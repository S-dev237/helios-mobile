import { EventBus } from '@/application/events';
import type { KeyValueStore } from '@/application/ports';
import { Watch } from '@/application/watch';
import { SimulationGateway } from '../simulation/simulation-gateway';

/** A phone's storage, which outlives the app; `alive` is false once the system has stopped the app. */
function phone() {
  const values = new Map<string, string>();
  return () => {
    const app = { alive: true };
    const store: KeyValueStore = {
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => void (app.alive && values.set(key, value)),
      remove: async (key) => void (app.alive && values.delete(key)),
    };
    return { app, store };
  };
}

describe('announcing an alert', () => {
  beforeEach(() => void jest.useFakeTimers({ now: Date.parse('2026-12-21T12:32:00+01:00') }));
  afterEach(() => void jest.useRealTimers());

  it('is done again by the next start when the app was stopped before it could announce', async () => {
    const open = phone();
    const first = open();
    const gateway = await SimulationGateway.open(first.store);
    await gateway.provoke('battery_low');
    const interrupted = new EventBus();
    interrupted.on('AlertRaised', () => {
      first.app.alive = false;
    });
    await new Watch(gateway, interrupted, first.store).observe(await gateway.overview());

    const { store } = open();
    const announced: string[] = [];
    const bus = new EventBus();
    bus.on('AlertRaised', ({ alert }) => void announced.push(alert.rule));
    const restarted = await SimulationGateway.open(store);
    await new Watch(restarted, bus, store).observe(await restarted.overview());
    expect(announced).toEqual(['battery_low']);

    await new Watch(restarted, bus, store).observe(await restarted.overview());
    expect(announced).toHaveLength(1);
  });
});

import { sendCommand } from '@/application/commands';
import { EventBus, type HeliosEvent } from '@/application/events';
import type { KeyValueStore } from '@/application/ports';
import { Watch } from '@/application/watch';
import { summarize, trackerShare } from '@/domain/energy/energy';
import { addDays } from '@/domain/shared/time';
import { contactOf } from '@/domain/tracking/contact';
import { pointingError } from '@/domain/tracking/tracker';
import { SimulationGateway } from '../simulation/simulation-gateway';

function memoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}

const MINUTE = 60_000;
const NOON = Date.parse('2026-12-21T12:32:00+01:00');
const TODAY = '2026-12-21';

describe('the simulated chain', () => {
  let store: KeyValueStore;
  let gateway: SimulationGateway;
  beforeEach(async () => {
    jest.useFakeTimers({ now: NOON });
    store = memoryStore();
    gateway = await SimulationGateway.open(store);
  });
  afterEach(() => jest.useRealTimers());

  it('follows the Sun within the 5° of the specification', async () => {
    const frames = (await gateway.frames(TODAY)).filter((frame) => frame.state === 'tracking');
    const { tracker } = await gateway.overview();
    expect(frames.length).toBeGreaterThan(60);
    const errors = frames.filter((frame) => !frame.faults.length).map((frame) => pointingError(frame, tracker.site)!);
    expect(Math.max(...errors)).toBeLessThan(5);
  });

  it('produces what the cahier de conception estimates', async () => {
    const days = await gateway.dailyEnergy(addDays(TODAY, -30), addDays(TODAY, -1));
    const { total, meanNetGain } = summarize(days, TODAY);
    expect(days).toHaveLength(30);
    expect(total.fixed / 30).toBeGreaterThan(60);
    expect(total.fixed / 30).toBeLessThan(140);
    expect(total.tracker / 30).toBeGreaterThan(3);
    expect(total.tracker / 30).toBeLessThan(6);
    expect(trackerShare(total)).toBeLessThan(0.1);
    expect(meanNetGain).toBeGreaterThan(0.1);
    expect(meanNetGain).toBeLessThan(0.45);
  });

  it('applies a command at the next frame, and remembers it after a restart', async () => {
    const bus = new EventBus();
    const events: HeliosEvent[] = [];
    bus.on('CommandSent', (event) => void events.push(event));
    const context = async () => ({ ...(await gateway.overview()), log: await gateway.commandLog() });
    await sendCommand({ gateway, bus }, { type: 'hibernation', active: true, minutes: 30 }, await context());
    expect(events).toHaveLength(1);
    expect((await gateway.commandLog()).items[0].status).toBe('sent');
    await expect(sendCommand({ gateway, bus }, { type: 'hibernation', active: true, minutes: 60 }, await context())).rejects.toMatchObject({ refusal: 'pending' });

    jest.setSystemTime(NOON + 6 * MINUTE);
    gateway = await SimulationGateway.open(store);
    expect((await gateway.commandLog()).items[0].status).toBe('acknowledged');
    expect((await gateway.overview()).frame?.state).toBe('hibernation');
    jest.setSystemTime(NOON + 45 * MINUTE);
    expect((await gateway.overview()).frame?.state).toBe('tracking');
  });

  it.each([
    ['battery_low', 'battery_low'],
    ['servo_overcurrent', 'servo_overcurrent'],
    ['peripheral_missing', 'peripheral_missing'],
    ['shade', 'low_production'],
  ] as const)('raises an alert at once when %s is provoked', async (incident, rule) => {
    await gateway.setHour(12.5);
    await gateway.provoke(incident);
    expect((await gateway.overview()).alerts.map((alert) => alert.rule)).toContain(rule);
    await gateway.provoke(null);
    expect((await gateway.overview()).alerts.map((alert) => alert.rule)).not.toContain(rule);
  });

  it('is at its simulated hour as soon as it reopens', async () => {
    await gateway.setHour(8);
    const reopened = await SimulationGateway.open(store);
    expect(reopened.now()).toBe(Date.parse('2026-12-21T08:00:00+01:00'));
  });

  it('goes silent when the link is cut, fails the commands, and announces it once', async () => {
    const bus = new EventBus();
    const raised: string[] = [];
    bus.on('AlertRaised', ({ alert }) => void raised.push(alert.rule));
    await gateway.provoke('link_cut');
    const overview = await gateway.overview();
    expect(contactOf(overview.frame, overview.tracker, gateway.now()).kind).toBe('silent');

    await new Watch(gateway, bus, store).observe(overview);
    await new Watch(gateway, bus, store).observe(await gateway.overview());
    expect(raised.filter((rule) => rule === 'silent')).toHaveLength(1);

    await gateway.sendCommand({ type: 'clock' });
    jest.setSystemTime(NOON + 60 * MINUTE);
    expect((await gateway.commandLog()).items[0].status).toBe('failed');
  });
});

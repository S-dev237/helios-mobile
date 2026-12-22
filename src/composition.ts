import { EventBus } from '@/application/events';
import type { HeliosGateway } from '@/application/ports';
import { PushSync, isPushed } from '@/application/push';
import { loadSettings, type Settings } from '@/application/settings';
import { Watch } from '@/application/watch';
import { phoneNotifier, pushToken } from '@/infrastructure/device/notifications';
import { phoneStore, secretStore } from '@/infrastructure/device/storage';
import { HttpGateway } from '@/infrastructure/http/http-gateway';
import { SimulationGateway } from '@/infrastructure/simulation/simulation-gateway';

/** The one place where the ports meet their adapters. */
export interface Helios {
  gateway: HeliosGateway;
  /** The same gateway when it is the simulation, for the controls only it has. */
  simulation: SimulationGateway | null;
  bus: EventBus;
  watch: Watch;
}

export async function createHelios(settings: Settings, operatorKey: string | null): Promise<Helios> {
  const simulation = settings.source === 'simulation' ? await SimulationGateway.open(phoneStore) : null;
  const gateway = simulation ?? new HttpGateway(settings.serverUrl, operatorKey);
  const bus = new EventBus();
  if (settings.notifications) {
    bus.on('AlertRaised', async ({ alert }) => {
      if (!(await isPushed(phoneStore, settings))) await phoneNotifier.notify(alert);
    });
  }
  return { gateway, simulation, bus, watch: new Watch(gateway, bus, phoneStore) };
}

export const pushSync = new PushSync(phoneStore, (server) => new HttpGateway(server, null), pushToken);

/** One look at the tracker without any screen: what the background task does. */
export async function observeOnce(): Promise<void> {
  const { settings, operatorKey } = await loadSettings(phoneStore, secretStore);
  if (!settings.notifications) return;
  const { gateway, watch } = await createHelios(settings, operatorKey);
  await watch.observe(await gateway.overview());
}

import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { SECOND, type DayKey } from '@/domain/shared/time';
import type { EventBus } from './events';
import type { HeliosGateway } from './ports';
import type { Watch } from './watch';

/**
 * The read side. Only the overview is polled: nothing else can change until the tracker speaks, so the other reads
 * stay fresh until an event says otherwise (`refreshOnEvents`). One small request at rest, however many screens.
 */
const OVERVIEW_POLL = 20 * SECOND;

const keys = {
  overview: (gateway: HeliosGateway) => [gateway.id, 'overview'] as const,
  frames: (gateway: HeliosGateway) => [gateway.id, 'frames'] as const,
  energy: (gateway: HeliosGateway) => [gateway.id, 'energy'] as const,
  alerts: (gateway: HeliosGateway) => [gateway.id, 'alerts'] as const,
  commands: (gateway: HeliosGateway) => [gateway.id, 'commands'] as const,
};

export const overviewQuery = (gateway: HeliosGateway, watch: Watch) =>
  queryOptions({
    queryKey: keys.overview(gateway),
    queryFn: async ({ signal }) => {
      const overview = await gateway.overview(signal);
      await watch.observe(overview);
      return overview;
    },
    refetchInterval: OVERVIEW_POLL,
    staleTime: OVERVIEW_POLL / 2,
  });

export const framesQuery = (gateway: HeliosGateway, day: DayKey) =>
  queryOptions({
    queryKey: [...keys.frames(gateway), day],
    queryFn: ({ signal }) => gateway.frames(day, signal),
    staleTime: Infinity,
  });

export const energyQuery = (gateway: HeliosGateway, from: DayKey, to: DayKey) =>
  queryOptions({
    queryKey: [...keys.energy(gateway), from, to],
    queryFn: ({ signal }) => gateway.dailyEnergy(from, to, signal),
    staleTime: Infinity,
  });

export const alertsQuery = (gateway: HeliosGateway) =>
  queryOptions({
    queryKey: keys.alerts(gateway),
    queryFn: ({ signal }) => gateway.alerts(signal),
    staleTime: Infinity,
  });

export const commandsQuery = (gateway: HeliosGateway) =>
  queryOptions({
    queryKey: keys.commands(gateway),
    queryFn: ({ signal }) => gateway.commandLog(signal),
    staleTime: Infinity,
    // A command may also fail for want of a frame: no event tells that.
    refetchInterval: ({ state }) => (state.data?.items.some((command) => command.status === 'sent') ? OVERVIEW_POLL : false),
  });

/** Which reads each event makes stale. Returns what stops listening. */
export function refreshOnEvents(client: QueryClient, gateway: HeliosGateway, bus: EventBus): () => void {
  const refresh = (...stale: (readonly string[])[]) => {
    for (const queryKey of stale) void client.invalidateQueries({ queryKey });
  };
  const stops = [
    bus.on('FrameReceived', () => refresh(keys.frames(gateway), keys.energy(gateway), keys.alerts(gateway), keys.commands(gateway))),
    bus.on('AlertRaised', () => refresh(keys.alerts(gateway))),
    bus.on('AlertAcknowledged', () => refresh(keys.alerts(gateway), keys.overview(gateway))),
    bus.on('CommandSent', () => refresh(keys.commands(gateway))),
  ];
  return () => stops.forEach((stop) => stop());
}

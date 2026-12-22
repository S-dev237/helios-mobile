import type { Command } from '@/domain/control/commands';
import type { Alert } from '@/domain/monitoring/alerts';
import type { Frame } from '@/domain/tracking/tracker';

/** What happened, in the past tense. Publishers do not know who listens. */
export type HeliosEvent =
  | { type: 'FrameReceived'; frame: Frame }
  | { type: 'AlertRaised'; alert: Alert }
  | { type: 'AlertAcknowledged'; alertId: string }
  | { type: 'CommandSent'; command: Command };

type EventType = HeliosEvent['type'];
type EventOf<T extends EventType> = Extract<HeliosEvent, { type: T }>;
type Listener = (event: HeliosEvent) => void | Promise<void>;

/** An in-memory bus: enough for one phone, and nothing to operate. */
export class EventBus {
  private readonly listeners = new Map<EventType, Set<Listener>>();

  /** Returns what stops listening. */
  on<T extends EventType>(type: T, listener: (event: EventOf<T>) => void | Promise<void>): () => void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    this.listeners.set(type, listeners);
    // `publish` only hands a listener the events of its own type.
    listeners.add(listener as Listener);
    return () => void listeners.delete(listener as Listener);
  }

  /** Resolves once every listener is done. One that fails stops neither the others nor the publisher. */
  async publish(event: HeliosEvent): Promise<void> {
    const listeners = [...(this.listeners.get(event.type) ?? [])];
    const results = await Promise.allSettled(listeners.map(async (listener) => listener(event)));
    for (const result of results) if (result.status === 'rejected') console.warn(`[${event.type}]`, result.reason);
  }
}

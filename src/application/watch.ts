import { needsAttention, silenceAlert } from '@/domain/monitoring/alerts';
import { contactOf } from '@/domain/tracking/contact';
import type { EventBus } from './events';
import type { HeliosGateway, KeyValueStore, Overview } from './ports';

/**
 * Turns successive overviews into events: a new frame, a new alert. The app in front and the background task observe
 * through the same memory on the phone, so an alert is announced once (« absence de fausses alertes répétées », BNF2).
 */
export class Watch {
  /** Kept in memory only: whatever the background saw meanwhile, a screen that opens must refresh its reads. */
  private lastFrameAt: number | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly gateway: HeliosGateway,
    private readonly bus: EventBus,
    private readonly store: KeyValueStore,
  ) {}

  private get key() {
    return `helios.announced.${this.gateway.id}`;
  }

  observe(overview: Overview): Promise<void> {
    const observation = this.queue.then(() => this.compare(overview));
    this.queue = observation.catch(() => undefined);
    return observation;
  }

  private async compare({ tracker, frame, alerts }: Overview): Promise<void> {
    if (frame && frame.receivedAt !== this.lastFrameAt) {
      this.lastFrameAt = frame.receivedAt;
      await this.bus.publish({ type: 'FrameReceived', frame });
    }

    const stored = await this.store.get(this.key);
    const announced: string[] = stored ? JSON.parse(stored) : [];
    const silence = silenceAlert(contactOf(frame, tracker, this.gateway.now()));
    const current = [...(silence ? [silence] : []), ...alerts].filter(needsAttention);
    const raised = current.filter((alert) => !announced.includes(alert.id));
    if (!raised.length && current.length === announced.length) return;
    // Written after announcing: the system may stop the app between the two. The alert is then announced again, in place
    // of the first notification since both carry its id, instead of never.
    for (const alert of raised) await this.bus.publish({ type: 'AlertRaised', alert });
    await this.store.set(this.key, JSON.stringify(current.map((alert) => alert.id)));
  }
}

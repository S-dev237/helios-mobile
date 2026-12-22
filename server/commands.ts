import { randomUUID } from 'node:crypto';
import { refusalOf, type Command, type CommandLog, type CommandRequest, type Refusal } from '@/domain/control/commands';
import { SECOND } from '@/domain/shared/time';
import type { Frame } from '@/domain/tracking/tracker';
import { encodeCommand } from './codec';
import { uplinkPeriod } from './ingest';
import type { Acknowledgement, Link } from './link';
import type { Store, TrackerRecord } from './store';

/** Two are needed at best: the command leaves after one frame, its acknowledgement comes with the next. */
const PATIENCE_PERIODS = 4;
const HISTORY = 50;
/** ChirpStack answers the tracker one second after its frame: a time that is not on its way by then is stale. */
const CLOCK_LIFE = 10 * SECOND;
const RECEIVE_DELAY = SECOND;
const FRESH = 5 * SECOND;

export type Outcome = { command: Command } | { refusal: Refusal | 'offline' };

/** Orders to the tracker, from the request to its acknowledgement. */
export class Commands {
  constructor(
    private readonly store: Store,
    private readonly link: Pick<Link, 'send' | 'upSince'>,
    private readonly now: () => number,
  ) {}

  async log(tracker: TrackerRecord): Promise<CommandLog> {
    // A private ChirpStack sets no daily quota.
    return { items: await this.store.commands(tracker.id, HISTORY), quota: null };
  }

  async send(tracker: TrackerRecord, request: CommandRequest): Promise<Outcome> {
    if (this.link.upSince === null) return { refusal: 'offline' };
    const frame = await this.store.lastFrame(tracker.id);
    const period = uplinkPeriod(tracker, frame);
    const refusal = refusalOf(request, { tracker: { ...tracker, uplinkPeriodS: period / SECOND }, frame, log: await this.log(tracker) });
    if (refusal) return { refusal };
    const now = this.now();
    const command = await this.store.addCommand(tracker.id, request, now, now + PATIENCE_PERIODS * period);
    if (!command) return { refusal: 'pending' };
    // The time is only right when it leaves: see frameArrived.
    if (request.type !== 'clock') await this.dispatch(tracker, command);
    return { command };
  }

  /** The tracker listens for a moment after it has spoken: the only time to tell it the time. */
  async frameArrived(tracker: TrackerRecord, frame: Frame): Promise<void> {
    if (this.now() - frame.receivedAt > FRESH) return;
    // This frame may carry the acknowledgement of the last attempt, which ChirpStack publishes after the frame itself.
    const clock = await this.store.clockToSend(tracker.id, frame.receivedAt - 1.5 * uplinkPeriod(tracker, frame));
    if (clock) await this.dispatch(tracker, clock);
  }

  async acknowledged({ queueItemId, acknowledged, time }: Acknowledgement): Promise<void> {
    const waiting = await this.store.waitingCommandOf(queueItemId);
    if (!waiting) return;
    const { command, trackerId } = waiting;
    if (acknowledged) {
      await this.store.settleCommand(command.id, 'acknowledged', time);
      if (command.request.type === 'cycle') await this.store.setCycle(trackerId, command.request.seconds);
      return;
    }
    // Lost on the way: once more, until it expires.
    const tracker = (await this.store.trackers()).find(({ id }) => id === trackerId);
    if (tracker && command.request.type !== 'clock') await this.dispatch(tracker, command);
  }

  failExpired = () => this.store.failExpiredCommands(this.now());

  private async dispatch(tracker: TrackerRecord, { id, request }: Command): Promise<void> {
    const now = this.now();
    const queueId = randomUUID();
    // Before sending: the acknowledgement must find its command.
    await this.store.noteAttempt(id, queueId, now);
    const expiresAt = request.type === 'clock' ? now + CLOCK_LIFE : undefined;
    this.link.send(tracker.devEui, { id: queueId, ...encodeCommand(request, now + RECEIVE_DELAY), expiresAt });
  }
}

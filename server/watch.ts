import { needsAttention, silenceAlert, type Alert } from '@/domain/monitoring/alerts';
import { RULES } from '@/domain/monitoring/catalogue';
import { detectInDays, detectInFrames } from '@/domain/monitoring/rules';
import { DAY, MINUTE, SECOND, addDays, dayKey, dayStart } from '@/domain/shared/time';
import { contactOf } from '@/domain/tracking/contact';
import type { Frame } from '@/domain/tracking/tracker';
import { uplinkPeriod } from './ingest';
import type { SendPush } from './push';
import type { Store, TrackerRecord } from './store';

const DAY_RULES = ['tracker_consumption', 'mobile_ratio_declining'];
const FRAME_RULES = Object.keys(RULES).filter((rule) => rule !== 'silent' && !DAY_RULES.includes(rule));
/** Finished days the daily rules look at: the longest trend they seek is six days. */
const ANALYSED_DAYS = 30;
/** « Hors météo » (M3): below this mean daytime irradiance a day compares clouds, not panels. W/m², to be tuned on site. */
const DULL_DAY = 300;
/** Older frames are being caught up on: what they show may be over already. */
const FRESH = MINUTE;

/** Turns frames, and their absence, into alerts; and alerts into notifications. */
export class Watch {
  private announcing: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly push: SendPush,
    private readonly now: () => number,
  ) {}

  async frameArrived(tracker: TrackerRecord, frame: Frame): Promise<void> {
    await this.store.clearAlerts(tracker.id, 'silent', frame.receivedAt);
    await this.replayFrameRules(tracker, frame);
    await this.replayDayRules(tracker, frame);
    // Not waited for: Expo may be slow, and the next event with it.
    if (this.now() - frame.receivedAt < FRESH) void this.announce();
  }

  /** Every minute. A silence only counts while the link to ChirpStack is up: otherwise it is the server that is deaf. */
  async lookForSilence(): Promise<void> {
    for (const tracker of await this.store.trackers()) {
      const frame = await this.store.lastFrame(tracker.id);
      const silence = silenceAlert(contactOf(frame, { uplinkPeriodS: uplinkPeriod(tracker, frame) / SECOND }, this.now()));
      if (silence) await this.store.saveAlerts(tracker.id, [silence]);
    }
  }

  /**
   * Tells the phones, once per alert. It is marked after being sent: if the server stops in between, it is sent again and
   * replaces the first one on the phone, instead of being lost. One failure leaves it for the next minute.
   */
  announce(): Promise<void> {
    this.announcing = this.announcing.then(() => this.announceWaiting()).catch((error) => console.warn('[push]', error));
    return this.announcing;
  }

  private async announceWaiting(): Promise<void> {
    const waiting = await this.store.alertsToAnnounce();
    const moot = waiting.filter((alert) => !needsAttention(alert));
    if (moot.length) await this.store.markAnnounced(moot.map(({ id }) => id), this.now());
    for (const alert of waiting.filter(needsAttention)) {
      const phones = await this.store.phones();
      if (phones.length) await this.store.forgetPhones(await this.push(phones, alert));
      await this.store.markAnnounced([alert.id], this.now());
    }
  }

  private async replayFrameRules(tracker: TrackerRecord, frame: Frame): Promise<void> {
    // An episode is named after its first frame: the replay must start no later than the oldest one it will meet.
    let since = frame.at - DAY;
    for (let earlier = -Infinity; earlier !== since; ) {
      earlier = since;
      since = await this.store.oldestAlertRunning(tracker.id, FRAME_RULES, since);
    }
    const episodes = detectInFrames(await this.store.framesSince(tracker.id, since));
    await this.store.saveAlerts(tracker.id, episodes.map(({ rule, start, end }) => ({ id: `${rule}-${start}`, rule, raisedAt: start, clearedAt: end })));
  }

  private async replayDayRules(tracker: TrackerRecord, frame: Frame): Promise<void> {
    const { utcOffsetMin } = tracker.site;
    const today = dayKey(frame.at, utcOffsetMin);
    const [from, to] = [addDays(today, -ANALYSED_DAYS), addDays(today, -1)];
    const days = await this.store.dailyEnergy(tracker.id, from, to);
    const dull = await this.store.dullDays(tracker.id, from, to, DULL_DAY);
    const comparable = days.filter(({ day, regulated }) => !regulated && !dull.has(day));
    const found = [
      ...detectInDays(days).filter(({ rule }) => rule !== 'mobile_ratio_declining'),
      ...detectInDays(comparable).filter(({ rule }) => rule === 'mobile_ratio_declining'),
    ];
    // Known once the day is over, and shown during the next one.
    const alerts = found.map(({ rule, day }): Pick<Alert, 'id' | 'rule' | 'raisedAt' | 'clearedAt'> => {
      const start = dayStart(addDays(day, 1), utcOffsetMin);
      return { id: `${rule}-${start}`, rule, raisedAt: start, clearedAt: start + DAY <= frame.at ? start + DAY : null };
    });
    await this.store.saveAlerts(tracker.id, alerts);
  }
}

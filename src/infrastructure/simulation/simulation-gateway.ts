import type { HeliosGateway, KeyValueStore, Overview } from '@/application/ports';
import type { Command, CommandLog, CommandRequest } from '@/domain/control/commands';
import type { DailyEnergy } from '@/domain/energy/energy';
import { isOpen, type Alert } from '@/domain/monitoring/alerts';
import { detectInDays, detectInFrames } from '@/domain/monitoring/rules';
import { DAY, HOUR, MINUTE, SECOND, addDays, dayKey, dayStart, daysBetween, type DayKey } from '@/domain/shared/time';
import type { Frame } from '@/domain/tracking/tracker';
import { SIMULATED_TRACKER, energyOfDay, framesOfDay, weatherAt, type SimulatedFault, type TrackerConfig } from './world';

const { site } = SIMULATED_TRACKER;
const STORE_KEY = 'helios.simulation';
const DOWNLINK_QUOTA = 10;
const ALERT_HISTORY_DAYS = 10;
const FACTORY: TrackerConfig = { cyclePeriodS: 300, correctionMode: 'panel', hibernating: false };

/** What can be provoked to see the app react (« défaut provoqué détecté », cahier des charges table 11.1). */
export const INCIDENTS = ['link_cut', 'battery_low', 'servo_overcurrent', 'peripheral_missing', 'shade'] as const;
export type Incident = (typeof INCIDENTS)[number];

/** Cycles an incident must have lasted for its rule to have seen it: provoking one shows at once. */
const HEAD_START: Record<Incident, number> = { link_cut: 4, battery_low: 0, servo_overcurrent: 0, peripheral_missing: 1, shade: 7 };

interface SimulatedCommand {
  id: string;
  request: CommandRequest;
  requestedAt: number;
  /** The next frame: a class A device only listens after it has spoken. */
  dueAt: number;
}

export interface Scenario {
  /** Hour of the site the simulation started at, or null for the present. */
  hour: number | null;
  incident: Incident | null;
}

interface State extends Scenario {
  timeShift: number;
  incidentSince: number;
  commands: SimulatedCommand[];
  acknowledged: Record<string, number>;
}

const INITIAL: State = { hour: null, timeShift: 0, incident: null, incidentSince: 0, commands: [], acknowledged: {} };

/** The whole chain without hardware: the tracker (world.ts), and what the server does of its frames. */
export class SimulationGateway implements HeliosGateway {
  readonly id = 'simulation';
  private readonly days = new Map<DayKey, Frame[]>();

  private constructor(
    private readonly store: KeyValueStore,
    private state: State,
  ) {}

  /** Opened with its past already read: even `now()` depends on it, and a wrong hour would look like a silent tracker. */
  static async open(store: KeyValueStore): Promise<SimulationGateway> {
    const saved = await store.get(STORE_KEY);
    return new SimulationGateway(store, { ...INITIAL, ...(saved ? JSON.parse(saved) : null) });
  }

  now = () => Date.now() + this.state.timeShift;

  async overview(): Promise<Overview> {
    const now = this.now();
    const { cyclePeriodS } = this.configAt(now);
    return {
      tracker: { ...SIMULATED_TRACKER, cyclePeriodS, uplinkPeriodS: cyclePeriodS },
      frame: this.lastFrame(now),
      weather: weatherAt(now),
      alerts: this.journal(now).filter(isOpen),
    };
  }

  async frames(day: DayKey): Promise<Frame[]> {
    return this.received(day, this.now());
  }

  async dailyEnergy(from: DayKey, to: DayKey): Promise<DailyEnergy[]> {
    return this.energies(from, to, this.now());
  }

  async alerts(): Promise<Alert[]> {
    return this.journal(this.now());
  }

  async commandLog(): Promise<CommandLog> {
    const now = this.now();
    const today = dayKey(now, site.utcOffsetMin);
    const used = this.state.commands.filter((command) => dayKey(command.requestedAt, site.utcOffsetMin) === today).length;
    return { items: this.state.commands.map((command) => this.settle(command, now)).reverse(), quota: { used, limit: DOWNLINK_QUOTA } };
  }

  async acknowledgeAlert(id: string): Promise<void> {
    await this.update({ acknowledged: { ...this.state.acknowledged, [id]: this.now() } });
  }

  async sendCommand(request: CommandRequest): Promise<Command> {
    const now = this.now();
    const period = this.configAt(now).cyclePeriodS * SECOND;
    const lastAt = this.framesOf(dayKey(now, site.utcOffsetMin)).findLast((frame) => frame.at <= now)?.at ?? now;
    const command: SimulatedCommand = { id: `command-${now}`, request, requestedAt: now, dueAt: lastAt + period };
    await this.update({ commands: [...this.state.commands, command] });
    return this.settle(command, now);
  }

  get scenario(): Scenario {
    return { hour: this.state.hour, incident: this.state.incident };
  }

  /** Moving in time starts the story over: orders given at another hour would lie in the future. */
  async setHour(hour: number | null): Promise<void> {
    const midnight = dayStart(dayKey(Date.now(), site.utcOffsetMin), site.utcOffsetMin);
    const timeShift = hour === null ? 0 : midnight + hour * HOUR - Date.now();
    await this.update({ ...INITIAL, hour, timeShift });
  }

  async provoke(incident: Incident | null): Promise<void> {
    const now = this.now();
    const lastAt = this.lastFrame(now)?.at ?? now;
    const incidentSince = incident ? lastAt - HEAD_START[incident] * this.configAt(now).cyclePeriodS * SECOND : 0;
    await this.update({ incident, incidentSince });
  }

  private async update(change: Partial<State>): Promise<void> {
    this.state = { ...this.state, ...change };
    this.days.clear();
    await this.store.set(STORE_KEY, JSON.stringify(this.state));
  }

  private isCut(at: number): boolean {
    return this.state.incident === 'link_cut' && at > this.state.incidentSince;
  }

  /** The tracker's settings are what its acknowledged commands made of them. */
  private configAt(at: number): TrackerConfig {
    return this.state.commands.reduce<TrackerConfig>((config, { request, dueAt }) => {
      if (dueAt > at || this.isCut(dueAt)) return config;
      switch (request.type) {
        case 'cycle':
          return { ...config, cyclePeriodS: request.seconds };
        case 'correction':
          return { ...config, correctionMode: request.mode };
        case 'hibernation':
          return { ...config, hibernating: request.active && (request.minutes === null || at < dueAt + request.minutes * MINUTE) };
        case 'clock':
          return config;
      }
    }, FACTORY);
  }

  private faultsAt(at: number): SimulatedFault[] {
    const { incident, incidentSince } = this.state;
    return incident && incident !== 'link_cut' && at >= incidentSince ? [incident] : [];
  }

  private framesOf(day: DayKey): Frame[] {
    let frames = this.days.get(day);
    if (!frames) {
      frames = framesOfDay(day, { config: (at) => this.configAt(at), faults: (at) => this.faultsAt(at) });
      this.days.set(day, frames);
    }
    return frames;
  }

  private received(day: DayKey, now: number): Frame[] {
    return this.framesOf(day).filter((frame) => frame.receivedAt <= now && !this.isCut(frame.at));
  }

  private lastFrame(now: number): Frame | null {
    const today = dayKey(now, site.utcOffsetMin);
    return this.received(today, now).at(-1) ?? this.received(addDays(today, -1), now).at(-1) ?? null;
  }

  private energies(from: DayKey, to: DayKey, now: number): DailyEnergy[] {
    const today = dayKey(now, site.utcOffsetMin);
    return daysBetween(from, to < today ? to : today).flatMap((day) => energyOfDay(day, this.received(day, now)) ?? []);
  }

  private journal(now: number): Alert[] {
    const today = dayKey(now, site.utcOffsetMin);
    const from = addDays(today, -ALERT_HISTORY_DAYS);
    const frames = daysBetween(from, today).flatMap((day) => this.received(day, now));
    const episodes = detectInFrames(frames);
    const analyses = detectInDays(this.energies(from, addDays(today, -1), now)).map(({ rule, day }) => {
      const start = dayStart(addDays(day, 1), site.utcOffsetMin);
      return { rule, start, end: start + DAY <= now ? start + DAY : null };
    });
    return [...episodes, ...analyses]
      .map(({ rule, start, end }) => {
        const id = `${rule}-${start}`;
        return { id, rule, raisedAt: start, clearedAt: end, acknowledgedAt: this.state.acknowledged[id] ?? null };
      })
      .sort((a, b) => b.raisedAt - a.raisedAt);
  }

  private settle({ id, request, requestedAt, dueAt }: SimulatedCommand, now: number): Command {
    const base = { id, request, requestedAt };
    if (now < dueAt) return { ...base, status: 'sent', settledAt: null };
    if (!this.isCut(dueAt)) return { ...base, status: 'acknowledged', settledAt: dueAt };
    const failedAt = dueAt + 3 * this.configAt(dueAt).cyclePeriodS * SECOND;
    return now < failedAt ? { ...base, status: 'sent', settledAt: null } : { ...base, status: 'failed', settledAt: failedAt };
  }
}

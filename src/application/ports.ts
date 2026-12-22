import type { Command, CommandLog, CommandRequest } from '@/domain/control/commands';
import type { DailyEnergy } from '@/domain/energy/energy';
import type { Alert } from '@/domain/monitoring/alerts';
import type { DayKey } from '@/domain/shared/time';
import type { Frame, Tracker, Weather } from '@/domain/tracking/tracker';

/** Read model of the first screen: everything it needs in one round trip. */
export interface Overview {
  tracker: Tracker;
  /** The last frame received; null before the first one. */
  frame: Frame | null;
  weather: Weather | null;
  /** The open alerts. */
  alerts: Alert[];
}

/**
 * Where the tracker's data comes from and where orders go: the Helios server, or the simulation. The reads return read
 * models ready to show; only `acknowledgeAlert` and `sendCommand` change something.
 */
export interface HeliosGateway {
  /** Tells one source's cached reads from another's. */
  readonly id: string;
  /** The present, for this source: the simulation may live at another hour. */
  now(): number;

  overview(signal?: AbortSignal): Promise<Overview>;
  /** A day's frames, in time order. */
  frames(day: DayKey, signal?: AbortSignal): Promise<Frame[]>;
  /** One entry per day that has measurements, `from` and `to` included, in day order. */
  dailyEnergy(from: DayKey, to: DayKey, signal?: AbortSignal): Promise<DailyEnergy[]>;
  /** Open and recent alerts. */
  alerts(signal?: AbortSignal): Promise<Alert[]>;
  commandLog(signal?: AbortSignal): Promise<CommandLog>;

  acknowledgeAlert(id: string): Promise<void>;
  sendCommand(request: CommandRequest): Promise<Command>;
}

/** The server's list of phones to push alerts to. */
export interface PhoneRegistry {
  registerPhone(token: string): Promise<void>;
  forgetPhone(token: string): Promise<void>;
}

/** Small values kept on the phone. */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface Notifier {
  notify(alert: Alert): Promise<void>;
}

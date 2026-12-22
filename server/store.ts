import { Pool, types } from 'pg';
import type { Command, CommandRequest, CommandStatus } from '@/domain/control/commands';
import type { DailyEnergy } from '@/domain/energy/energy';
import type { Alert } from '@/domain/monitoring/alerts';
import type { DayKey } from '@/domain/shared/time';
import type { CorrectionMode, Frame, OperatingState, Tracker, Weather } from '@/domain/tracking/tracker';

// The domain counts in epoch milliseconds and names days 'YYYY-MM-DD': pg would make both of them local Dates.
const readInstant = types.getTypeParser(types.builtins.TIMESTAMPTZ) as (text: string) => Date;
types.setTypeParser(types.builtins.TIMESTAMPTZ, (text) => readInstant(text).getTime());
types.setTypeParser(types.builtins.DATE, (text) => text);

const at = (instant: number | null) => (instant === null ? null : new Date(instant));

/** A tracker as the server knows it: its settings, and how often it speaks by day and by night. */
export interface TrackerRecord extends Omit<Tracker, 'uplinkPeriodS'> {
  devEui: string;
  uplinkEveryCycles: number;
  nightUplinkPeriodS: number;
}

export interface NewFrame {
  trackerId: string;
  deduplicationId: string;
  trackerClock: number;
  day: DayKey;
  frame: Frame;
  rssi: number | null;
  snr: number | null;
  payload: Buffer;
}

interface TrackerRow {
  id: string;
  dev_eui: string;
  name: string;
  site_name: string;
  latitude: number;
  longitude: number;
  utc_offset_min: number;
  cycle_period_s: number;
  uplink_every_cycles: number;
  night_uplink_period_s: number;
}

interface FrameRow {
  at: number;
  received_at: number;
  state: OperatingState;
  azimuth: number;
  tilt: number;
  correction_azimuth: number;
  correction_tilt: number;
  correction_mode: CorrectionMode;
  power_mobile: number;
  power_fixed: number;
  energy_mobile: number;
  energy_fixed: number;
  energy_tracker: number;
  battery_volts: number;
  temperature_mobile: number;
  temperature_fixed: number;
  temperature_ambient: number;
  humidity: number;
  faults: string[];
}

interface AlertRow {
  id: string;
  rule: string;
  raised_at: number;
  cleared_at: number | null;
  acknowledged_at: number | null;
}

interface CommandRow {
  id: string;
  request: CommandRequest;
  status: CommandStatus;
  requested_at: number;
  settled_at: number | null;
}

const toFrame = (row: FrameRow): Frame => ({
  at: row.at,
  receivedAt: row.received_at,
  state: row.state,
  panel: { azimuth: row.azimuth, tilt: row.tilt },
  correction: { azimuth: row.correction_azimuth, tilt: row.correction_tilt },
  correctionMode: row.correction_mode,
  power: { mobile: row.power_mobile, fixed: row.power_fixed },
  energy: { mobile: row.energy_mobile, fixed: row.energy_fixed, tracker: row.energy_tracker },
  batteryVolts: row.battery_volts,
  temperature: { mobile: row.temperature_mobile, fixed: row.temperature_fixed, ambient: row.temperature_ambient },
  humidity: row.humidity,
  faults: row.faults,
});

const toAlert = (row: AlertRow): Alert => ({
  id: row.id,
  rule: row.rule,
  raisedAt: row.raised_at,
  clearedAt: row.cleared_at,
  acknowledgedAt: row.acknowledged_at,
});

const toCommand = (row: CommandRow): Command => ({
  id: row.id,
  request: row.request,
  status: row.status,
  requestedAt: row.requested_at,
  settledAt: row.settled_at,
});

const FRAME_COLUMNS = `at, received_at, state, azimuth, tilt, correction_azimuth, correction_tilt, correction_mode, power_mobile, power_fixed,
  energy_mobile, energy_fixed, energy_tracker, battery_volts, temperature_mobile, temperature_fixed, temperature_ambient, humidity, faults`;
const ALERT_COLUMNS = 'id, rule, raised_at, cleared_at, acknowledged_at';
const COMMAND_COLUMNS = 'id, request, status, requested_at, settled_at';
const UNIQUE_VIOLATION = '23505';

/** Every query of the server. Dates in and out are epoch milliseconds. */
export class Store {
  private readonly pool: Pool;

  constructor(url: string) {
    this.pool = new Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 5_000, statement_timeout: 15_000 });
    // An idle connection the database closed: the next query opens another.
    this.pool.on('error', (error) => console.warn('[database]', error.message));
  }

  private async rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(sql, values)).rows as T[];
  }

  close = () => this.pool.end();

  async isAlive(): Promise<boolean> {
    return this.pool.query('select 1').then(
      () => true,
      () => false,
    );
  }

  // --- trackers

  async trackers(): Promise<TrackerRecord[]> {
    return (await this.rows<TrackerRow>('select * from trackers order by id')).map((row) => ({
      id: row.id,
      devEui: row.dev_eui,
      name: row.name,
      site: { name: row.site_name, latitude: row.latitude, longitude: row.longitude, utcOffsetMin: row.utc_offset_min },
      cyclePeriodS: row.cycle_period_s,
      uplinkEveryCycles: row.uplink_every_cycles,
      nightUplinkPeriodS: row.night_uplink_period_s,
    }));
  }

  async setCycle(trackerId: string, seconds: number): Promise<void> {
    await this.rows('update trackers set cycle_period_s = $2 where id = $1 and cycle_period_s <> $2', [trackerId, seconds]);
  }

  // --- frames

  /** False when this frame was already there. */
  async addFrame({ trackerId, deduplicationId, trackerClock, day, frame, rssi, snr, payload }: NewFrame): Promise<boolean> {
    const values = [
      ...[trackerId, deduplicationId, at(frame.receivedAt), at(trackerClock), at(frame.at), day, frame.state],
      ...[frame.panel.azimuth, frame.panel.tilt, frame.correction.azimuth, frame.correction.tilt, frame.correctionMode],
      ...[frame.power.mobile, frame.power.fixed, frame.energy.mobile, frame.energy.fixed, frame.energy.tracker, frame.batteryVolts],
      ...[frame.temperature.mobile, frame.temperature.fixed, frame.temperature.ambient, frame.humidity, frame.faults, rssi, snr, payload],
    ];
    const added = await this.rows(
      `insert into frames (tracker_id, deduplication_id, received_at, tracker_clock, at, day, state,
         azimuth, tilt, correction_azimuth, correction_tilt, correction_mode,
         power_mobile, power_fixed, energy_mobile, energy_fixed, energy_tracker, battery_volts,
         temperature_mobile, temperature_fixed, temperature_ambient, humidity, faults, rssi, snr, payload)
       values (${values.map((_, index) => `$${index + 1}`).join(', ')})
       on conflict (deduplication_id) do nothing returning id`,
      values,
    );
    return added.length > 0;
  }

  async rejectFrame(devEui: string, receivedAt: number, port: number | null, payload: Buffer | null, reason: string): Promise<void> {
    await this.rows('insert into rejected_frames (dev_eui, received_at, port, payload, reason) values ($1, $2, $3, $4, $5)', [devEui, at(receivedAt), port, payload, reason]);
  }

  async lastFrame(trackerId: string): Promise<Frame | null> {
    const [row] = await this.rows<FrameRow>(`select ${FRAME_COLUMNS} from frames where tracker_id = $1 order by received_at desc limit 1`, [trackerId]);
    return row ? toFrame(row) : null;
  }

  async lastTrackerClock(trackerId: string): Promise<number | null> {
    const [row] = await this.rows<{ tracker_clock: number }>('select tracker_clock from frames where tracker_id = $1 order by received_at desc limit 1', [trackerId]);
    return row?.tracker_clock ?? null;
  }

  async framesOfDay(trackerId: string, day: DayKey): Promise<Frame[]> {
    return (await this.rows<FrameRow>(`select ${FRAME_COLUMNS} from frames where tracker_id = $1 and day = $2 order by received_at`, [trackerId, day])).map(toFrame);
  }

  /** The frames measured from `since` on. The two clocks differ by a few minutes at most, hence the margin on the indexed one. */
  async framesSince(trackerId: string, since: number): Promise<Frame[]> {
    const sql = `select ${FRAME_COLUMNS} from frames where tracker_id = $1 and at >= $2 and received_at >= $2::timestamptz - interval '10 minutes' order by received_at`;
    return (await this.rows<FrameRow>(sql, [trackerId, at(since)])).map(toFrame);
  }

  async dailyEnergy(trackerId: string, from: DayKey, to: DayKey): Promise<DailyEnergy[]> {
    return this.rows<DailyEnergy>('select day, mobile, fixed, tracker, regulated from daily_energy where tracker_id = $1 and day between $2 and $3 order by day', [trackerId, from, to]);
  }

  // --- weather

  async addWeather(trackerId: string, weather: Weather): Promise<void> {
    await this.rows('insert into weather (tracker_id, at, cloud_cover, irradiance, source) values ($1, $2, $3, $4, $5) on conflict do nothing', [
      ...[trackerId, at(weather.at), weather.cloudCover, weather.irradiance, weather.source],
    ]);
  }

  async weatherSince(trackerId: string, since: number): Promise<Weather | null> {
    const sql = 'select at, cloud_cover as "cloudCover", irradiance, source from weather where tracker_id = $1 and at >= $2 order by at desc limit 1';
    return (await this.rows<Weather>(sql, [trackerId, at(since)]))[0] ?? null;
  }

  /** The days whose mean daytime irradiance was below `threshold`, in W/m². A day without weather is not one of them. */
  async dullDays(trackerId: string, from: DayKey, to: DayKey, threshold: number): Promise<Set<DayKey>> {
    const sql = `select day from (
        select ((w.at at time zone 'UTC') + make_interval(mins => t.utc_offset_min))::date as day, w.irradiance
        from weather w join trackers t on t.id = w.tracker_id
        where w.tracker_id = $1 and w.irradiance > 0 and w.at >= $2::date - 1 and w.at < $3::date + 2
      ) as daytime
      where day between $2 and $3 group by day having avg(irradiance) < $4`;
    return new Set((await this.rows<{ day: DayKey }>(sql, [trackerId, from, to, threshold])).map(({ day }) => day));
  }

  // --- alerts

  /** Adds the alerts that are new, and writes down the end of those that ended. */
  async saveAlerts(trackerId: string, alerts: Pick<Alert, 'id' | 'rule' | 'raisedAt' | 'clearedAt'>[]): Promise<void> {
    if (!alerts.length) return;
    await this.rows(
      `insert into alerts (id, tracker_id, rule, raised_at, cleared_at)
       select id, $1, rule, raised_at, cleared_at from unnest($2::text[], $3::text[], $4::timestamptz[], $5::timestamptz[]) as found (id, rule, raised_at, cleared_at)
       on conflict (id) do update set cleared_at = excluded.cleared_at where alerts.cleared_at is distinct from excluded.cleared_at`,
      [trackerId, alerts.map(({ id }) => id), alerts.map(({ rule }) => rule), alerts.map(({ raisedAt }) => at(raisedAt)), alerts.map(({ clearedAt }) => at(clearedAt))],
    );
  }

  /** When the earliest alert still running at `since` began; `since` itself when none was. */
  async oldestAlertRunning(trackerId: string, rules: string[], since: number): Promise<number> {
    const sql = 'select min(raised_at) as start from alerts where tracker_id = $1 and rule = any($2) and raised_at < $3 and (cleared_at is null or cleared_at >= $3)';
    const [{ start }] = await this.rows<{ start: number | null }>(sql, [trackerId, rules, at(since)]);
    return start ?? since;
  }

  async clearAlerts(trackerId: string, rule: string, clearedAt: number): Promise<void> {
    await this.rows('update alerts set cleared_at = greatest(raised_at, $3) where tracker_id = $1 and rule = $2 and cleared_at is null', [trackerId, rule, at(clearedAt)]);
  }

  /** Open alerts, and those raised since `since`; newest first. */
  async alerts(trackerId: string, since: number): Promise<Alert[]> {
    const sql = `select ${ALERT_COLUMNS} from alerts where tracker_id = $1 and (cleared_at is null or raised_at >= $2) order by raised_at desc, id`;
    return (await this.rows<AlertRow>(sql, [trackerId, at(since)])).map(toAlert);
  }

  async alertsToAnnounce(): Promise<Alert[]> {
    return (await this.rows<AlertRow>(`select ${ALERT_COLUMNS} from alerts where announced_at is null order by raised_at`)).map(toAlert);
  }

  async markAnnounced(ids: string[], now: number): Promise<void> {
    await this.rows('update alerts set announced_at = $2 where id = any($1)', [ids, at(now)]);
  }

  async acknowledgeAlert(id: string, now: number): Promise<void> {
    await this.rows('update alerts set acknowledged_at = $2 where id = $1 and acknowledged_at is null', [id, at(now)]);
  }

  // --- commands

  async commands(trackerId: string, limit: number): Promise<Command[]> {
    return (await this.rows<CommandRow>(`select ${COMMAND_COLUMNS} from commands where tracker_id = $1 order by requested_at desc limit $2`, [trackerId, limit])).map(toCommand);
  }

  /** Null when a command of this type is already waiting: two phones may send at once. */
  async addCommand(trackerId: string, request: CommandRequest, now: number, expiresAt: number): Promise<Command | null> {
    try {
      const sql = `insert into commands (tracker_id, request, requested_at, expires_at) values ($1, $2, $3, $4) returning ${COMMAND_COLUMNS}`;
      const [row] = await this.rows<CommandRow>(sql, [trackerId, request, at(now), at(expiresAt)]);
      return toCommand(row);
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) return null;
      throw error;
    }
  }

  async noteAttempt(commandId: string, queueId: string, now: number): Promise<void> {
    await this.rows('update commands set queue_ids = queue_ids || $2::uuid, attempted_at = $3 where id = $1', [commandId, queueId, at(now)]);
  }

  /** The command a ChirpStack queue item was carrying, if it still waits. */
  async waitingCommandOf(queueId: string): Promise<{ command: Command; trackerId: string } | null> {
    const sql = `select ${COMMAND_COLUMNS}, tracker_id from commands where status = 'sent' and $1 = any(queue_ids)`;
    const [row] = await this.rows<CommandRow & { tracker_id: string }>(sql, [queueId]);
    return row ? { command: toCommand(row), trackerId: row.tracker_id } : null;
  }

  /** The clock command waiting for a fresh time, unless one left after `before` and may still be answered. */
  async clockToSend(trackerId: string, before: number): Promise<Command | null> {
    const sql = `select ${COMMAND_COLUMNS} from commands
      where tracker_id = $1 and status = 'sent' and request ->> 'type' = 'clock' and (attempted_at is null or attempted_at < $2)`;
    const [row] = await this.rows<CommandRow>(sql, [trackerId, at(before)]);
    return row ? toCommand(row) : null;
  }

  async settleCommand(id: string, status: Exclude<CommandStatus, 'sent'>, now: number): Promise<void> {
    await this.rows(`update commands set status = $2, settled_at = $3 where id = $1 and status = 'sent'`, [id, status, at(now)]);
  }

  async failExpiredCommands(now: number): Promise<void> {
    await this.rows(`update commands set status = 'failed', settled_at = $1 where status = 'sent' and expires_at <= $1`, [at(now)]);
  }

  // --- phones

  async phones(): Promise<string[]> {
    return (await this.rows<{ token: string }>('select token from phones')).map(({ token }) => token);
  }

  /** False when the list is full. */
  async addPhone(token: string, limit: number): Promise<boolean> {
    const sql = `insert into phones (token) select $1 where (select count(*) from phones where token <> $1) < $2
      on conflict (token) do update set registered_at = now() returning token`;
    return (await this.rows(sql, [token, limit])).length > 0;
  }

  async forgetPhones(tokens: string[]): Promise<void> {
    if (tokens.length) await this.rows('delete from phones where token = any($1)', [tokens]);
  }
}

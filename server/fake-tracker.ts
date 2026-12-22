/**
 * A tracker, its gateway and ChirpStack, played on this computer: it publishes the simulated tracker's frames as
 * ChirpStack would, bytes included, and obeys the commands it is sent.
 *
 *   npm run tracker                 → from now on, one frame per cycle
 *   npm run tracker -- --history 10 → the last ten days first
 *
 * While it runs, typing « battery_low » (or another incident) provokes it, and « none » ends it.
 */
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { connectAsync, type MqttClient } from 'mqtt';
import type { CommandRequest } from '@/domain/control/commands';
import { DAY, MINUTE, SECOND, addDays, dayKey, dayStart } from '@/domain/shared/time';
import type { Frame } from '@/domain/tracking/tracker';
import { INCIDENTS, type Incident } from '@/infrastructure/simulation/simulation-gateway';
import { SIMULATED_TRACKER, framesOfDay, type SimulatedFault, type TrackerConfig } from '@/infrastructure/simulation/world';
import { FRAME_PORT, decodeCommand, encodeFrame } from './codec';

const NIGHT_PERIOD = 30 * MINUTE;
/** ChirpStack gives an application this long to answer a frame within the same exchange (get_downlink_data_delay). */
const ANSWER_DELAY = 300;
const { utcOffsetMin } = SIMULATED_TRACKER.site;

interface QueueItem {
  id: string;
  fPort: number;
  data: string;
  expiresAt?: string;
}

const uuidOf = (text: string) => createHash('sha256').update(text).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class FakeTracker {
  private readonly queue: QueueItem[] = [];
  /** Received, and to be acknowledged with the next frame. */
  private received: QueueItem | null = null;
  private config: { since: number; value: TrackerConfig }[] = [{ since: -Infinity, value: { cyclePeriodS: 300, correctionMode: 'panel', hibernating: false } }];
  private incident: { fault: SimulatedFault; since: number; until: number } | null = null;
  /** The orders it obeyed, in order. */
  readonly obeyed: CommandRequest[] = [];
  /** Nothing gets through any more, in either direction. */
  silent = false;
  /** The next command is lost on the way. */
  deaf = false;

  private constructor(
    private readonly client: MqttClient,
    private readonly root: string,
    private readonly devEui: string,
    private readonly now: () => number,
  ) {}

  static async connect({ url, applicationId, devEui, now = Date.now }: { url: string; applicationId: string; devEui: string; now?: () => number }): Promise<FakeTracker> {
    const client = await connectAsync(url);
    const tracker = new FakeTracker(client, `application/${applicationId}/device/${devEui}`, devEui, now);
    client.on('message', (_, payload) => tracker.queue.push(JSON.parse(payload.toString())));
    await client.subscribeAsync(`${tracker.root}/command/down`, { qos: 1 });
    return tracker;
  }

  close = () => this.client.endAsync();

  /** What it runs at `at`. */
  configAt = (at: number) => this.config.findLast(({ since }) => since <= at)!.value;

  /** The frames it would send between two instants: one per cycle by day, fewer at rest, one at each change of state. */
  framesBetween(from: number, to: number): Frame[] {
    const frames: Frame[] = [];
    const conditions = {
      config: this.configAt,
      faults: (at: number) => (this.incident && at >= this.incident.since && at < this.incident.until ? [this.incident.fault] : []),
    };
    for (let day = dayKey(from - NIGHT_PERIOD, utcOffsetMin); dayStart(day, utcOffsetMin) <= to; day = addDays(day, 1)) {
      let last: Frame | null = null;
      for (const frame of framesOfDay(day, conditions)) {
        const resting = frame.state === 'sleep' || frame.state === 'hibernation';
        if (last && last.state === frame.state && resting && frame.at - last.at < NIGHT_PERIOD) continue;
        last = frame;
        frames.push(frame);
      }
    }
    return frames.filter(({ at }) => at >= from && at <= to);
  }

  /** Starts a fault at `at`, or ends the one under way. */
  provoke(fault: SimulatedFault | null, at: number): void {
    if (fault) this.incident = { fault, since: at, until: Infinity };
    else if (this.incident) this.incident.until = at;
  }

  /** One exchange with the network, in the order ChirpStack makes it: the frame, the acknowledgement, then a command. */
  async speak(frame: Frame, { id, answerDelay = ANSWER_DELAY, past = false }: { id?: string; answerDelay?: number; past?: boolean } = {}): Promise<void> {
    if (this.silent) return;
    const time = new Date(frame.receivedAt).toISOString();
    const deviceInfo = { applicationId: this.root.split('/')[1], applicationName: 'helios', deviceName: 'helios-1', devEui: this.devEui };
    const deduplicationId = id ?? uuidOf(`${this.devEui} ${frame.at}`);
    const data = encodeFrame({ ...frame, cycleMinutes: Math.round(this.configAt(frame.at).cyclePeriodS / 60) }).toString('base64');
    await this.publish('up', { deduplicationId, time, deviceInfo, fPort: FRAME_PORT, data, rxInfo: [{ gatewayId: '0016c001f1000001', rssi: -97, snr: 7.5 }] });

    // A command asked for today is not for yesterday's tracker.
    if (past) return;
    if (this.received) {
      const { id: queueItemId } = this.received;
      this.received = null;
      await this.publish('ack', { deduplicationId, time, deviceInfo, queueItemId, ...(this.deaf ? null : { acknowledged: true }), fCntDown: 1 });
      this.deaf = false;
    }
    await wait(answerDelay);
    while (this.queue[0]?.expiresAt && Date.parse(this.queue[0].expiresAt) < this.now()) this.queue.shift();
    const item = this.queue.shift();
    if (!item) return;
    this.received = item;
    if (!this.deaf) this.obey(decodeCommand({ port: item.fPort, data: Buffer.from(item.data, 'base64') }), frame.at);
  }

  /** As it leaves the radio: for what is not a good frame. */
  async publish(event: 'up' | 'ack', body: object | string): Promise<void> {
    await this.client.publishAsync(`${this.root}/event/${event}`, typeof body === 'string' ? body : JSON.stringify(body), { qos: 1 });
  }

  /** The commands waiting in ChirpStack's queue. */
  get waiting(): readonly QueueItem[] {
    return this.queue;
  }

  private obey(request: CommandRequest | null, at: number): void {
    if (!request) return;
    this.obeyed.push(request);
    const value = { ...this.configAt(at) };
    const since = at + 1;
    if (request.type === 'cycle') value.cyclePeriodS = request.seconds;
    if (request.type === 'correction') value.correctionMode = request.mode;
    if (request.type === 'hibernation') {
      value.hibernating = request.active;
      if (request.active && request.minutes) {
        this.config = [...this.config.filter((entry) => entry.since < since), { since, value }, { since: since + request.minutes * MINUTE, value: { ...value, hibernating: false } }];
        return;
      }
    }
    this.config = [...this.config.filter((entry) => entry.since < since), { since, value }];
  }
}

async function main(): Promise<void> {
  const url = process.env.MQTT_URL;
  const applicationId = process.env.CHIRPSTACK_APPLICATION_ID;
  if (!url || !applicationId) throw new Error('MQTT_URL and CHIRPSTACK_APPLICATION_ID are needed: see .env.example');
  const tracker = await FakeTracker.connect({ url, applicationId, devEui: process.env.DEV_EUI ?? '70b3d57ed0000001' });
  const flag = process.argv.indexOf('--history');
  const history = flag > 0 ? Number(process.argv[flag + 1]) : 0;
  let sentUntil = Date.now() - Math.max(history * DAY, NIGHT_PERIOD + 5 * MINUTE);

  createInterface({ input: process.stdin }).on('line', (line) => {
    const incident = INCIDENTS.find((known): known is Incident => known === line.trim());
    if (!incident && line.trim() !== 'none') return console.log(`Unknown incident. Try: ${INCIDENTS.join(', ')}, none`);
    tracker.silent = incident === 'link_cut';
    tracker.provoke(incident && incident !== 'link_cut' ? incident : null, Date.now());
    console.log(incident ?? 'back to normal');
  });

  console.log(`Fake tracker on ${new URL(url).host}. Incidents: ${INCIDENTS.join(', ')}, none`);
  for (;;) {
    const now = Date.now() - 2 * SECOND;
    const frames = tracker.framesBetween(sentUntil + 1, now);
    for (const [index, frame] of frames.entries()) {
      const live = index === frames.length - 1;
      await tracker.speak(frame, { past: !live });
      sentUntil = frame.at;
      if (live) console.log(`${new Date(frame.at).toLocaleTimeString('fr')}  ${frame.state}  ${frame.power.mobile} W  ${frame.faults.join(', ')}${frames.length > 1 ? `  (${frames.length} frames)` : ''}`);
    }
    await wait(SECOND);
  }
}

if (/fake-tracker\.(ts|cjs)$/.test(process.argv[1] ?? '')) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

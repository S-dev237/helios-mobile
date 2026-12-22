import { connect, type MqttClient } from 'mqtt';
import * as z from 'zod';

/**
 * ChirpStack's events and commands, as JSON over MQTT (https://www.chirpstack.io/docs/chirpstack/integrations/mqtt.html).
 * Its JSON leaves out what is zero, empty or false, hence the defaults: a refused acknowledgement has no `acknowledged`.
 */
const time = z.string().transform((text, context) => {
  const at = Date.parse(text);
  if (Number.isNaN(at)) context.addIssue({ code: 'custom', message: 'not a time' });
  return at;
});
const deviceInfo = z.object({ devEui: z.string().toLowerCase() });
const uplink = z.object({
  deduplicationId: z.string(),
  time,
  deviceInfo,
  fPort: z.number().default(0),
  data: z.base64().default(''),
  rxInfo: z.array(z.object({ rssi: z.number().default(0), snr: z.number().default(0) })).default([]),
});
const acknowledgement = z.object({ queueItemId: z.string(), time, deviceInfo, acknowledged: z.boolean().default(false) });

export type Uplink = z.output<typeof uplink>;
export type Acknowledgement = z.output<typeof acknowledgement>;

export interface LinkHandlers {
  uplink(event: Uplink): Promise<void>;
  acknowledgement(event: Acknowledgement): Promise<void>;
  /** A message that can never be handled: written down, then dropped. */
  unreadable(devEui: string, payload: Buffer, reason: string): Promise<void>;
  /** Whether a failure comes from the message rather than from the database being away. */
  isReady(): Promise<boolean>;
}

export interface LinkOptions {
  url: string;
  applicationId: string;
  /** The same at each start: the broker keeps this client's messages while it is away. */
  clientId?: string;
  retryMs?: number;
  now?: () => number;
}

export interface QueueItem {
  id: string;
  port: number;
  data: Buffer;
  /** Past this instant, ChirpStack drops it instead of sending it. */
  expiresAt?: number;
}

/** The way to ChirpStack, and through it to the tracker. */
export class Link {
  private readonly client: MqttClient;
  private readonly root: string;
  private connectedAt: number | null = null;
  private closing = false;

  constructor(
    { url, applicationId, clientId = 'helios-server', retryMs = 5_000, now = Date.now }: LinkOptions,
    private readonly handlers: LinkHandlers,
  ) {
    this.root = `application/${applicationId}/device`;
    this.client = connect(url, { clientId, clean: false, reconnectPeriod: retryMs });
    // The broker is told a message was received once this is done, not before: what is not saved is delivered again.
    this.client.handleMessage = (packet, done) => {
      if (packet.cmd !== 'publish') return done();
      void this.deliver(packet.topic, Buffer.from(packet.payload), retryMs).then((handled) => handled && done());
    };
    this.client.on('connect', () => (this.connectedAt = now()));
    this.client.on('close', () => (this.connectedAt = null));
    this.client.on('error', (error) => console.warn('[mqtt]', error.message));
    this.client.subscribe([`${this.root}/+/event/up`, `${this.root}/+/event/ack`], { qos: 1 }, (error) => {
      if (error && !this.closing) console.error('[mqtt] cannot subscribe:', error.message);
    });
  }

  /** Since when the link is up; null while it is down. */
  get upSince(): number | null {
    return this.connectedAt;
  }

  /**
   * Does not wait for the broker to confirm: its answer is read after the message being handled, which may be the one
   * this command answers. A command that is lost all the same expires.
   */
  send(devEui: string, { id, port, data, expiresAt }: QueueItem): void {
    const command = {
      id,
      devEui,
      confirmed: true,
      fPort: port,
      data: data.toString('base64'),
      ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : null),
    };
    this.client.publish(`${this.root}/${devEui}/command/down`, JSON.stringify(command), { qos: 1 }, (error) => {
      if (error) console.warn('[mqtt] command not sent:', error.message);
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.client.endAsync();
  }

  /** False when the server stops before the message could be handled: it stays with the broker. */
  private async deliver(topic: string, payload: Buffer, retryMs: number): Promise<boolean> {
    const [devEui, , kind] = topic.slice(this.root.length + 1).split('/');
    while (!this.closing) {
      try {
        const body: unknown = JSON.parse(payload.toString());
        if (kind === 'up') await this.handlers.uplink(uplink.parse(body));
        else await this.handlers.acknowledgement(acknowledgement.parse(body));
        return true;
      } catch (error) {
        const ready = await this.handlers.isReady();
        if (ready) {
          console.error(`[mqtt] ${kind} event dropped:`, error);
          const reason = error instanceof z.ZodError || error instanceof SyntaxError ? 'message ChirpStack illisible' : `erreur du serveur : ${String(error)}`;
          await this.handlers.unreadable(devEui, payload, reason).catch((failure) => console.error('[mqtt]', failure));
          return true;
        }
        console.warn('[mqtt] database away, trying again');
        await new Promise((resolve) => setTimeout(resolve, retryMs));
      }
    }
    return false;
  }
}

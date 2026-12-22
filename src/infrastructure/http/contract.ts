import * as z from 'zod';

/**
 * The JSON the Helios server speaks (docs/api.md), both ways: `decode` reads its answers, `encode` writes them in the
 * reference server. Instants travel as ISO 8601 and become epoch milliseconds.
 */
const instant = z.codec(z.iso.datetime({ offset: true }), z.number(), {
  decode: (text) => Date.parse(text),
  encode: (at) => new Date(at).toISOString(),
});
const day = z.iso.date();
const angles = z.object({ azimuth: z.number(), tilt: z.number() });

const tracker = z.object({
  id: z.string(),
  name: z.string(),
  site: z.object({
    name: z.string(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    utcOffsetMin: z.number().int(),
  }),
  cyclePeriodS: z.number().positive(),
  uplinkPeriodS: z.number().positive(),
});

const correctionMode = z.enum(['astronomical', 'panel', 'ldr']);

const frame = z.object({
  at: instant,
  receivedAt: instant,
  state: z.enum(['tracking', 'sleep', 'hibernation', 'safety']),
  panel: angles,
  correction: angles,
  correctionMode,
  power: z.object({ mobile: z.number(), fixed: z.number() }),
  energy: z.object({ mobile: z.number(), fixed: z.number(), tracker: z.number() }),
  batteryVolts: z.number(),
  temperature: z.object({ mobile: z.number(), fixed: z.number(), ambient: z.number() }),
  humidity: z.number(),
  faults: z.array(z.string()),
});

const alert = z.object({
  id: z.string(),
  rule: z.string(),
  raisedAt: instant,
  clearedAt: instant.nullable(),
  acknowledgedAt: instant.nullable(),
});

export const commandRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cycle'), seconds: z.number().int() }),
  z.object({ type: z.literal('hibernation'), active: z.boolean(), minutes: z.number().int().nullable() }),
  z.object({ type: z.literal('correction'), mode: correctionMode }),
  z.object({ type: z.literal('clock') }),
]);

export const command = z.object({
  id: z.string(),
  request: commandRequest,
  status: z.enum(['sent', 'acknowledged', 'failed']),
  requestedAt: instant,
  settledAt: instant.nullable(),
});

export const overview = z.object({
  tracker,
  frame: frame.nullable(),
  weather: z.object({ at: instant, cloudCover: z.number(), irradiance: z.number(), source: z.string() }).nullable(),
  alerts: z.array(alert),
});
export const frames = z.array(frame);
export const dailyEnergy = z.array(z.object({ day, mobile: z.number(), fixed: z.number(), tracker: z.number(), regulated: z.boolean() }));
export const alerts = z.array(alert);
export const commandLog = z.object({
  items: z.array(command),
  quota: z.object({ used: z.number().int(), limit: z.number().int() }).nullable(),
});
/** What Expo hands a phone: `ExponentPushToken[…]`. */
export const phoneToken = z.string().regex(/^Expo(nent)?PushToken\[[\w-]+\]$/);

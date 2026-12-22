import type { CommandRequest } from '@/domain/control/commands';
import type { FaultCode } from '@/domain/monitoring/catalogue';
import type { CorrectionMode, Frame, OperatingState } from '@/domain/tracking/tracker';

/**
 * The bytes on the radio (cahier de conception, tables 4.3 and 4.4). The order of the bytes and of the status bits is
 * this project's proposal, to be agreed with SG2: docs/serveur/conception.md, §4. Both ends of it are here, so that the
 * fake tracker and the tests speak exactly what the server reads. Low byte first.
 */
export const FRAME_PORT = 1;
export const FRAME_BYTES = 32;

const STATES: OperatingState[] = ['tracking', 'sleep', 'hibernation', 'safety'];
const MODES: CorrectionMode[] = ['astronomical', 'panel', 'ldr'];
/** From bit 2 of the status word; bits 0 and 1 are the state. */
const FAULTS: FaultCode[] = [
  'servo_overcurrent',
  'clock_unreliable',
  'correction_saturated',
  'homing_drift',
  'peripheral_missing',
  'motion_voltage_drop',
  'battery_low',
  'battery_regulated',
  'homing_failed',
  'correction_suspended',
  'ldr_inconsistent',
  'panel_overheat',
  'gps_missing',
  'sd_failure',
];

/** What the tracker says, as it says it: `at` is its own clock. */
export interface Measurement extends Omit<Frame, 'receivedAt'> {
  /** The cycle the tracker runs; null when its firmware does not tell. */
  cycleMinutes: number | null;
}

/** The bytes cannot be a frame. The message is kept with them, in French: it is shown in Grafana. */
export class FrameError extends Error {}

export function decodeFrame(bytes: Buffer): Measurement {
  if (bytes.length !== FRAME_BYTES) throw new FrameError(`${bytes.length} octets au lieu de ${FRAME_BYTES}`);
  const inRange = (name: string, value: number, min: number, max: number) => {
    if (value < min || value > max) throw new FrameError(`${name} impossible : ${value}`);
    return value;
  };
  const word = bytes.readUInt16LE(30);
  const correctionMode = MODES[bytes[29] & 0b11];
  if (!correctionMode) throw new FrameError('mode de correction inconnu : 3');
  return {
    at: bytes.readUInt32LE(0) * 1000,
    state: STATES[word & 0b11],
    // Signed: the conception keeps a negative tilt as an option for the morning and evening Sun.
    panel: { azimuth: inRange('azimut', bytes.readInt16LE(4) / 10, 0, 360), tilt: inRange('inclinaison', bytes.readInt16LE(6) / 10, -90, 90) },
    correction: { azimuth: bytes.readInt8(8) / 10, tilt: bytes.readInt8(9) / 10 },
    correctionMode,
    energy: { mobile: bytes.readUInt16LE(10) / 100, fixed: bytes.readUInt16LE(12) / 100, tracker: bytes.readUInt16LE(14) / 100 },
    power: { mobile: bytes.readUInt16LE(16) / 100, fixed: bytes.readUInt16LE(18) / 100 },
    batteryVolts: inRange('tension', bytes.readUInt16LE(20) / 1000, 0, 20),
    temperature: {
      mobile: inRange('température du panneau mobile', bytes.readInt16LE(22) / 10, -40, 125),
      fixed: inRange('température du panneau fixe', bytes.readInt16LE(24) / 10, -40, 125),
      ambient: inRange('température ambiante', bytes.readInt16LE(26) / 10, -40, 85),
    },
    humidity: inRange('humidité', bytes[28], 0, 100),
    cycleMinutes: bytes[29] >> 2 || null,
    faults: FAULTS.filter((_, index) => (word >> (index + 2)) & 1),
  };
}

export function encodeFrame(frame: Measurement): Buffer {
  const bytes = Buffer.alloc(FRAME_BYTES);
  const scaled = (value: number, factor: number, limit: number) => Math.max(-limit, Math.min(limit, Math.round(value * factor)));
  bytes.writeUInt32LE(Math.floor(frame.at / 1000), 0);
  bytes.writeInt16LE(Math.round(frame.panel.azimuth * 10), 4);
  bytes.writeInt16LE(Math.round(frame.panel.tilt * 10), 6);
  bytes.writeInt8(scaled(frame.correction.azimuth, 10, 127), 8);
  bytes.writeInt8(scaled(frame.correction.tilt, 10, 127), 9);
  const { energy, power, temperature } = frame;
  [energy.mobile, energy.fixed, energy.tracker, power.mobile, power.fixed].forEach((value, index) => bytes.writeUInt16LE(scaled(value, 100, 65_535), 10 + 2 * index));
  bytes.writeUInt16LE(Math.round(frame.batteryVolts * 1000), 20);
  [temperature.mobile, temperature.fixed, temperature.ambient].forEach((value, index) => bytes.writeInt16LE(Math.round(value * 10), 22 + 2 * index));
  bytes.writeUInt8(Math.round(frame.humidity), 28);
  bytes.writeUInt8(MODES.indexOf(frame.correctionMode) | ((frame.cycleMinutes ?? 0) << 2), 29);
  const faults = FAULTS.reduce((word, fault, index) => (frame.faults.includes(fault) ? word | (1 << (index + 2)) : word), 0);
  bytes.writeUInt16LE(faults | STATES.indexOf(frame.state), 30);
  return bytes;
}

export interface Downlink {
  port: number;
  data: Buffer;
}

const PORTS = { cycle: 10, hibernation: 11, correction: 12, clock: 13 } as const;

/** `now` is what the clock command carries. */
export function encodeCommand(request: CommandRequest, now: number): Downlink {
  const port = PORTS[request.type];
  switch (request.type) {
    case 'cycle': {
      const data = Buffer.alloc(2);
      data.writeUInt16LE(request.seconds);
      return { port, data };
    }
    case 'hibernation': {
      if (request.minutes === null) return { port, data: Buffer.from([request.active ? 1 : 0]) };
      const data = Buffer.from([1, 0, 0]);
      data.writeUInt16LE(request.minutes, 1);
      return { port, data };
    }
    case 'correction':
      return { port, data: Buffer.from([MODES.indexOf(request.mode)]) };
    case 'clock': {
      const data = Buffer.alloc(4);
      data.writeUInt32LE(Math.round(now / 1000));
      return { port, data };
    }
  }
}

/** What the tracker's firmware does of a downlink. */
export function decodeCommand({ port, data }: Downlink): CommandRequest | null {
  if (port === PORTS.cycle) return { type: 'cycle', seconds: data.readUInt16LE() };
  if (port === PORTS.hibernation) return { type: 'hibernation', active: data[0] === 1, minutes: data.length >= 3 ? data.readUInt16LE(1) : null };
  if (port === PORTS.correction) return { type: 'correction', mode: MODES[data[0]] };
  return port === PORTS.clock ? { type: 'clock' } : null;
}

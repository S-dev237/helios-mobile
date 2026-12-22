import assert from 'node:assert/strict';
import { it } from 'node:test';
import { framesOfDay } from '@/infrastructure/simulation/world';
import { FrameError, decodeCommand, decodeFrame, encodeCommand, encodeFrame } from '../codec';

const EXAMPLE = Buffer.from('b80d296b6e070f010bfa142868 1fdc00a8076c07aa3226021d0215013c150040'.replaceAll(' ', ''), 'hex');

it('reads the example frame of the design document', () => {
  assert.deepEqual(decodeFrame(EXAMPLE), {
    at: Date.parse('2026-12-21T11:30:00Z'),
    state: 'tracking',
    panel: { azimuth: 190.2, tilt: 27.1 },
    correction: { azimuth: 1.1, tilt: -0.6 },
    correctionMode: 'panel',
    energy: { mobile: 102.6, fixed: 80.4, tracker: 2.2 },
    power: { mobile: 19.6, fixed: 19 },
    batteryVolts: 12.97,
    temperature: { mobile: 55, fixed: 54.1, ambient: 27.7 },
    humidity: 60,
    cycleMinutes: 5,
    faults: ['gps_missing'],
  });
  assert.deepEqual(encodeFrame(decodeFrame(EXAMPLE)), EXAMPLE);
});

it('loses nothing of a simulated day', () => {
  const config = () => ({ cyclePeriodS: 300, correctionMode: 'panel' as const, hibernating: false });
  for (const { receivedAt, ...frame } of framesOfDay('2026-12-10', { config, faults: () => ['servo_overcurrent', 'sd_failure'] })) {
    const read = decodeFrame(encodeFrame({ ...frame, cycleMinutes: 5 }));
    assert.deepEqual({ ...read, faults: [...read.faults].sort() }, { ...frame, faults: [...frame.faults].sort(), cycleMinutes: 5 }, String(receivedAt));
  }
});

it('refuses what cannot be a frame', () => {
  const altered = (offset: number, ...bytes: number[]) => {
    const copy = Buffer.from(EXAMPLE);
    copy.set(bytes, offset);
    return copy;
  };
  const refused: [Buffer, RegExp][] = [
    [EXAMPLE.subarray(1), /31 octets/],
    [Buffer.alloc(0), /0 octets/],
    [altered(4, 0xff, 0x7f), /azimut/],
    [altered(20, 0xff, 0xff), /tension/],
    [altered(28, 101), /humidité/],
    [altered(29, 3), /mode/],
  ];
  for (const [bytes, message] of refused) assert.throws(() => decodeFrame(bytes), (error: Error) => error instanceof FrameError && message.test(error.message));
});

it('writes the commands of table 4.4, low byte first', () => {
  const now = Date.parse('2026-12-21T11:30:00Z');
  const written = [
    [{ type: 'cycle', seconds: 600 }, 10, '5802'],
    [{ type: 'hibernation', active: true, minutes: 180 }, 11, '01b400'],
    [{ type: 'hibernation', active: true, minutes: null }, 11, '01'],
    [{ type: 'hibernation', active: false, minutes: null }, 11, '00'],
    [{ type: 'correction', mode: 'ldr' }, 12, '02'],
    [{ type: 'clock' }, 13, 'b80d296b'],
  ] as const;
  for (const [request, port, hex] of written) {
    const downlink = encodeCommand(request, now);
    assert.deepEqual([downlink.port, downlink.data.toString('hex')], [port, hex]);
    assert.deepEqual(decodeCommand(downlink), request);
  }
});

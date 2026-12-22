import { MINUTE, SECOND, dayKey } from '@/domain/shared/time';
import type { Frame } from '@/domain/tracking/tracker';
import { FRAME_PORT, FrameError, decodeFrame, type Measurement } from './codec';
import type { Uplink } from './link';
import type { Store, TrackerRecord } from './store';

/** « Écart de plus de 5 min avec le serveur » (cahier des charges, table 10.6, T2). */
const CLOCK_TOLERANCE = 5 * MINUTE;

/**
 * How often the tracker speaks now. At rest it speaks less: silence, counted in these periods, must follow it. The
 * tracker also sends a frame at each change of state, so the change itself is never taken for a silence.
 */
export function uplinkPeriod(tracker: TrackerRecord, frame: Frame | null): number {
  const resting = frame?.state === 'sleep' || frame?.state === 'hibernation';
  return (resting ? tracker.nightUplinkPeriodS : tracker.cyclePeriodS * tracker.uplinkEveryCycles) * SECOND;
}

/** Reads an uplink and saves it. Resolves to the new frame, or to null: already known, or refused. */
export async function ingest(store: Store, event: Uplink): Promise<{ tracker: TrackerRecord; frame: Frame } | null> {
  const { devEui } = event.deviceInfo;
  const payload = Buffer.from(event.data, 'base64');
  const refuse = async (reason: string) => {
    await store.rejectFrame(devEui, event.time, event.fPort, payload, reason);
    return null;
  };

  const tracker = (await store.trackers()).find((known) => known.devEui === devEui);
  if (!tracker) return refuse('appareil inconnu');
  if (event.fPort !== FRAME_PORT) return refuse(`port ${event.fPort} inattendu`);
  let measurement: Measurement;
  try {
    measurement = decodeFrame(payload);
  } catch (error) {
    if (error instanceof FrameError) return refuse(error.message);
    throw error;
  }

  const { cycleMinutes, ...measured } = measurement;
  const trackerClock = measured.at;
  const previousClock = await store.lastTrackerClock(tracker.id);
  const wrongClock = Math.abs(trackerClock - event.time) > CLOCK_TOLERANCE;
  const doubtful = wrongClock || (previousClock !== null && trackerClock < previousClock);
  const frame: Frame = {
    ...measured,
    at: wrongClock ? event.time : trackerClock,
    receivedAt: event.time,
    faults: doubtful && !measured.faults.includes('clock_unreliable') ? [...measured.faults, 'clock_unreliable'] : measured.faults,
  };
  const best = event.rxInfo.reduce<Uplink['rxInfo'][number] | null>((top, gateway) => (top && top.rssi >= gateway.rssi ? top : gateway), null);
  const added = await store.addFrame({
    trackerId: tracker.id,
    deduplicationId: event.deduplicationId,
    trackerClock,
    day: dayKey(frame.at, tracker.site.utcOffsetMin),
    frame,
    rssi: best?.rssi ?? null,
    snr: best?.snr ?? null,
    payload,
  });
  if (!added) return null;
  // The tracker is right about its own cycle, whatever the server believed.
  if (cycleMinutes) await store.setCycle(tracker.id, cycleMinutes * 60);
  return { tracker, frame };
}

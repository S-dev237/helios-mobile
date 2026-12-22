import type { DailyEnergy } from '@/domain/energy/energy';
import type { FaultCode } from '@/domain/monitoring/catalogue';
import { HOUR, MINUTE, SECOND, DAY, dayStart, type DayKey } from '@/domain/shared/time';
import { angleBetween, panelDirection, sunPosition, type PanelAngles, type SkyDirection } from '@/domain/tracking/sun';
import type { CorrectionMode, Frame, OperatingState, Tracker, Weather } from '@/domain/tracking/tracker';

/**
 * A simulated tracker on the roof of the ENSPY, built from the cahier de conception: 30 W panels, the thermal model of
 * §2.5, the consumption budget of table 4.2. It is a function of time alone: the same instant always gives the same
 * frame, so any past day can be computed when it is asked for and nothing has to be stored.
 */
export const SIMULATED_TRACKER: Omit<Tracker, 'cyclePeriodS' | 'uplinkPeriodS'> = {
  id: 'helios-sim',
  name: 'Helios',
  site: { name: 'ENSPY, Yaoundé', latitude: 3.8625, longitude: 11.5003, utcOffsetMin: 60 },
};
const { site } = SIMULATED_TRACKER;

export interface TrackerConfig {
  cyclePeriodS: number;
  correctionMode: CorrectionMode;
  hibernating: boolean;
}

export type SimulatedFault = FaultCode | 'shade';

/** What acts on the simulated tracker at an instant: its settings, and the faults provoked on purpose. */
export interface Conditions {
  config(at: number): TrackerConfig;
  faults(at: number): SimulatedFault[];
}

const PANEL_WATTS = 30;
/** Wiring and PWM losses (table 4.2). */
const EFFICIENCY = 0.85;
const NOCT = 45;
const THERMAL_COEFFICIENT = -0.004;
const FIXED_PANEL: PanelAngles = { azimuth: 180, tilt: 10 };
const REST: PanelAngles = { azimuth: 180, tilt: 5 };
/** The servo's 180°, centred on the south. */
const AZIMUTH_RANGE = { min: 90, max: 270 };
const MAX_TILT = 85;
/** Tracking starts once the Sun is this high (§2.3). */
const MIN_ELEVATION = 7;
const SLEEP_WATTS = 0.11;
/** Each cycle's movement and wake-up, in watt-hours. */
const CYCLE_COST = 0.012;
const INTEGRATION_STEP = 5 * MINUTE;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
const sin = (deg: number) => Math.sin((deg * Math.PI) / 180);

/** A repeatable random number in [0, 1) for a seed. */
function noise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Noise that varies smoothly over `period`. */
function drift(at: number, period: number, seed: number): number {
  const position = at / period;
  const index = Math.floor(position);
  const t = position - index;
  const ease = t * t * (3 - 2 * t);
  return noise((index % 100_003) + seed) * (1 - ease) + noise(((index + 1) % 100_003) + seed) * ease;
}

const dayNumber = (at: number) => Math.floor((at + site.utcOffsetMin * MINUTE) / DAY);
const siteHour = (at: number) => ((at + site.utcOffsetMin * MINUTE) % DAY) / HOUR;

/** Cloud cover, 0 to 1: a character for the day, and clouds passing over it. */
function cloudCover(at: number): number {
  const character = noise(dayNumber(at)) ** 1.6 * 0.7;
  const passing = drift(at, 40 * MINUTE, 7) * 0.65 + drift(at, 11 * MINUTE, 31) * 0.35;
  return clamp(character + (passing - 0.45) * (0.25 + character), 0, 0.95);
}

function ambient(at: number): { temperature: number; humidity: number } {
  const warmth = Math.cos(((siteHour(at) - 14.5) / 24) * 2 * Math.PI);
  const temperature = 24.5 + 4.2 * warmth + (drift(at, 3 * HOUR, 53) - 0.5) * 1.6 - cloudCover(at) * 1.5;
  return { temperature, humidity: clamp(76 - 16 * warmth + (drift(at, 2 * HOUR, 71) - 0.5) * 6, 35, 98) };
}

/** Direct and diffuse light, in W/m² (Meinel's clear sky, dimmed by the clouds). */
function sunlight(at: number, sun: SkyDirection): { beam: number; diffuse: number } {
  if (sun.elevation <= 0) return { beam: 0, diffuse: 0 };
  const airMass = 1 / (sin(sun.elevation) + 0.50572 * (sun.elevation + 6.07995) ** -1.6364);
  const clear = 1353 * 0.7 ** (airMass ** 0.678);
  const cover = cloudCover(at);
  const horizontal = clear * sin(sun.elevation);
  return { beam: clear * (1 - cover) ** 1.3, diffuse: 0.13 * horizontal + 0.28 * cover * horizontal };
}

function panelOutput(at: number, sun: SkyDirection, panel: PanelAngles, air: number): { watts: number; temperature: number } {
  const { beam, diffuse } = sunlight(at, sun);
  const facing = Math.max(0, Math.cos((angleBetween(sun, panelDirection(panel)) * Math.PI) / 180));
  const light = beam * facing + (diffuse * (1 + Math.cos((panel.tilt * Math.PI) / 180))) / 2;
  const temperature = air + ((NOCT - 20) / 800) * light;
  const watts = PANEL_WATTS * EFFICIENCY * (light / 1000) * (1 + THERMAL_COEFFICIENT * (temperature - 25));
  return { watts: Math.max(0, watts), temperature };
}

/** The best the two axes can do: outside the servo's range, the tilt makes up for part of the missing azimuth. */
function aim(sun: SkyDirection): PanelAngles {
  const azimuth = clamp(sun.azimuth, AZIMUTH_RANGE.min, AZIMUTH_RANGE.max);
  const across = Math.cos(((sun.azimuth - azimuth) * Math.PI) / 180);
  const tilt = (Math.atan(Math.tan(((90 - sun.elevation) * Math.PI) / 180) * across) * 180) / Math.PI;
  return { azimuth, tilt: clamp(tilt, 0, MAX_TILT) };
}

const PARKING_FAULTS: SimulatedFault[] = ['battery_low', 'servo_overcurrent', 'homing_failed', 'clock_unreliable'];

/** Small incidents of the past, so that the journal has a history: about one day in four. */
const INCIDENTS: FaultCode[] = ['peripheral_missing', 'correction_saturated', 'motion_voltage_drop', 'sd_failure', 'gps_missing'];
function incidentAt(at: number): SimulatedFault[] {
  const day = dayNumber(at);
  const hour = siteHour(at);
  const faults: SimulatedFault[] = [];
  if (noise(day + 0.37) < 0.26) {
    const start = 8 + noise(day + 0.71) * 7;
    if (hour >= start && hour < start + 0.4 + noise(day + 0.13)) faults.push(INCIDENTS[Math.floor(noise(day + 0.59) * INCIDENTS.length)]);
  }
  if (noise(day + 0.91) < 0.09 && hour >= 13.5 && hour < 15.2) faults.push('battery_regulated');
  return faults;
}

/** Every frame the tracker emits over a day, future ones included: the caller keeps those it wants. */
export function framesOfDay(day: DayKey, conditions: Conditions): Frame[] {
  const start = dayStart(day, site.utcOffsetMin);
  const end = start + DAY;
  const energy = { mobile: 0, fixed: 0, tracker: 0 };
  const frames: Frame[] = [];

  for (let at = start; at < end; ) {
    const { cyclePeriodS, correctionMode, hibernating } = conditions.config(at);
    const period = cyclePeriodS * SECOND;
    const active = [...new Set([...incidentAt(at), ...conditions.faults(at)])];
    const sun = sunPosition(at, site);
    const air = ambient(at);

    let state: OperatingState = 'tracking';
    if (active.some((fault) => PARKING_FAULTS.includes(fault))) state = 'safety';
    else if (hibernating) state = 'hibernation';
    else if (sun.elevation < MIN_ELEVATION) state = 'sleep';

    const tracking = state === 'tracking';
    const saturated = active.includes('correction_saturated');
    const fixed = panelOutput(at, sun, FIXED_PANEL, air.temperature);
    // The panel mode needs a fifth of the nominal power to be read above the noise (§2.4.1).
    const suspended = tracking && correctionMode === 'panel' && sun.elevation > 25 && fixed.watts < PANEL_WATTS * 0.2;
    const corrects = tracking && correctionMode !== 'astronomical' && !suspended;
    const correction = corrects
      ? { azimuth: saturated ? 5 : 1.4 + (drift(at, 50 * MINUTE, 17) - 0.5) * 1.8, tilt: saturated ? -5 : -0.8 + (drift(at, 70 * MINUTE, 23) - 0.5) * 1.4 }
      : { azimuth: 0, tilt: 0 };
    const target = tracking ? aim(sun) : REST;
    const panel = tracking
      ? { azimuth: clamp(target.azimuth + correction.azimuth, AZIMUTH_RANGE.min, AZIMUTH_RANGE.max), tilt: clamp(target.tilt + correction.tilt, 0, MAX_TILT) }
      : REST;

    const dimming = (active.includes('shade') ? 0.35 : 1) * (active.includes('battery_regulated') ? 0.55 : 1);
    const mobile = panelOutput(at, sun, panel, air.temperature);
    const consumed = SLEEP_WATTS + (tracking && correctionMode === 'ldr' ? 0.25 : 0);

    const faults = active.filter((fault): fault is FaultCode => fault !== 'shade');
    if (suspended) faults.push('correction_suspended');
    const charge = clamp((siteHour(at) - 7) / 9, 0, 1) - clamp((siteHour(at) - 17.5) / 6, 0, 1) * 0.7;
    frames.push({
      at,
      receivedAt: at + 2 * SECOND,
      state,
      panel: { azimuth: round(panel.azimuth, 1), tilt: round(panel.tilt, 1) },
      correction: { azimuth: round(correction.azimuth, 1), tilt: round(correction.tilt, 1) },
      correctionMode,
      power: { mobile: round(mobile.watts * dimming, 2), fixed: round(fixed.watts, 2) },
      energy: { mobile: round(energy.mobile, 2), fixed: round(energy.fixed, 2), tracker: round(energy.tracker, 2) },
      batteryVolts: active.includes('battery_low') ? 11.42 : round(12.25 + 1.15 * charge + (drift(at, 30 * MINUTE, 41) - 0.5) * 0.12, 2),
      temperature: { mobile: round(mobile.temperature, 1), fixed: round(fixed.temperature, 1), ambient: round(air.temperature, 1) },
      humidity: Math.round(air.humidity),
      faults,
    });

    // The panel holds still until the next cycle while the Sun moves on.
    const steps = Math.ceil(period / INTEGRATION_STEP);
    const hours = period / steps / HOUR;
    for (let step = 0; step < steps; step += 1) {
      const middle = at + (step + 0.5) * hours * HOUR;
      const sunThen = steps === 1 ? sun : sunPosition(middle, site);
      energy.mobile += panelOutput(middle, sunThen, panel, air.temperature).watts * dimming * hours;
      energy.fixed += panelOutput(middle, sunThen, FIXED_PANEL, air.temperature).watts * hours;
      energy.tracker += consumed * hours;
    }
    if (tracking) energy.tracker += CYCLE_COST;
    at += period;
  }
  return frames;
}

export function energyOfDay(day: DayKey, frames: Frame[]): DailyEnergy | null {
  const last = frames.at(-1);
  return last ? { day, ...last.energy, regulated: frames.some((frame) => frame.faults.includes('battery_regulated')) } : null;
}

export function weatherAt(at: number): Weather {
  const sun = sunPosition(at, site);
  const { beam, diffuse } = sunlight(at, sun);
  return {
    at,
    cloudCover: Math.round(cloudCover(at) * 100),
    irradiance: Math.round(beam * Math.max(0, sin(sun.elevation)) + diffuse),
    source: 'Simulation',
  };
}

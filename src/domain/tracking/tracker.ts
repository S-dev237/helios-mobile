import { angleBetween, panelDirection, sunPosition, type PanelAngles, type Site } from './sun';

/** The firmware's state machine (WBS 5.5.1). */
export type OperatingState = 'tracking' | 'sleep' | 'hibernation' | 'safety';

/** What corrects the astronomical target (cahier de conception, table 2.1). */
export type CorrectionMode = 'astronomical' | 'panel' | 'ldr';

/** One uplink, decoded by the server (cahier de conception, table 4.3). Times are epoch milliseconds. */
export interface Frame {
  /** The tracker's own clock. */
  at: number;
  /** When the server received it: contact is judged on this one, since the tracker's clock can be the fault. */
  receivedAt: number;
  state: OperatingState;
  panel: PanelAngles;
  correction: PanelAngles;
  correctionMode: CorrectionMode;
  /** Watts, between each panel and its regulator. */
  power: { mobile: number; fixed: number };
  /** Watt-hours since the site's midnight: a lost frame loses no energy, the next one carries the total. */
  energy: { mobile: number; fixed: number; tracker: number };
  batteryVolts: number;
  /** Degrees Celsius. */
  temperature: { mobile: number; fixed: number; ambient: number };
  /** Percent. */
  humidity: number;
  /** `FaultCode`s, open to those a newer firmware may add. */
  faults: string[];
}

export interface Tracker {
  id: string;
  name: string;
  site: Site;
  /** Seconds between two position updates (downlink port 10). */
  cyclePeriodS: number;
  /** Seconds between two frames, as the server expects them: silence is counted in these. */
  uplinkPeriodS: number;
}

/** Weather joined by the server to the site's measurements (WBS 6.3). */
export interface Weather {
  at: number;
  cloudCover: number;
  irradiance: number;
  source: string;
}

/** The specification's bound on the pointing error (cahier des charges, table 11.1). */
export const POINTING_TOLERANCE = 5;

/** How far the panel faces from the Sun, computed here from the site alone; null when it is not tracking. */
export function pointingError(frame: Frame, site: Site): number | null {
  if (frame.state !== 'tracking') return null;
  const sun = sunPosition(frame.at, site);
  return sun.elevation > 0 ? angleBetween(sun, panelDirection(frame.panel)) : null;
}

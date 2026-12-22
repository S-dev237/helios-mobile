import { DAY, HOUR, MINUTE, dayStart, type DayKey } from '../shared/time';

const RAD = Math.PI / 180;
const sin = (deg: number) => Math.sin(deg * RAD);
const cos = (deg: number) => Math.cos(deg * RAD);
const mod360 = (deg: number) => ((deg % 360) + 360) % 360;

/** Where something points in the sky, in degrees. Azimuth from north, clockwise; elevation from the horizon. */
export interface SkyDirection {
  azimuth: number;
  elevation: number;
}

export interface Site {
  name: string;
  latitude: number;
  longitude: number;
  utcOffsetMin: number;
}

/** The panel's two axes (cahier de conception §2.1): azimuth A, and tilt β from the horizontal. */
export interface PanelAngles {
  azimuth: number;
  tilt: number;
}

/**
 * The Sun's position, from the US Naval Observatory's low-precision formulas (about 0.02° until 2050): far below the
 * 3° the specification asks of the firmware, so the app can check the tracker independently.
 */
export function sunPosition(at: number, site: Pick<Site, 'latitude' | 'longitude'>): SkyDirection {
  const days = at / DAY + 2440587.5 - 2451545;
  const anomaly = 357.529 + 0.98560028 * days;
  const longitude = 280.459 + 0.98564736 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly);
  const obliquity = 23.439 - 0.00000036 * days;
  const rightAscension = Math.atan2(cos(obliquity) * sin(longitude), cos(longitude)) / RAD;
  const declination = Math.asin(sin(obliquity) * sin(longitude)) / RAD;
  const siderealTime = (18.697374558 + 24.06570982441908 * days) * 15 + site.longitude;
  const hourAngle = mod360(siderealTime - rightAscension);
  const { latitude } = site;
  const elevation = Math.asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hourAngle)) / RAD;
  const azimuth = Math.atan2(-sin(hourAngle), Math.tan(declination * RAD) * cos(latitude) - sin(latitude) * cos(hourAngle)) / RAD;
  return { azimuth: mod360(azimuth), elevation };
}

/** The direction the panel faces: its normal. Lying flat (tilt 0) it faces the zenith. */
export function panelDirection(panel: PanelAngles): SkyDirection {
  return { azimuth: panel.azimuth, elevation: 90 - panel.tilt };
}

/** The angle between two directions of the sky, in degrees. */
export function angleBetween(a: SkyDirection, b: SkyDirection): number {
  const c = sin(a.elevation) * sin(b.elevation) + cos(a.elevation) * cos(b.elevation) * cos(a.azimuth - b.azimuth);
  return Math.acos(Math.min(1, Math.max(-1, c))) / RAD;
}

/** The Sun's upper edge touches the horizon, refraction included. */
const HORIZON = -0.833;

export interface SunTimes {
  sunrise: number;
  sunset: number;
}

/** Sunrise and sunset of a day at the site; null when the Sun does not cross the horizon (polar sites). */
export function sunTimes(day: DayKey, site: Site): SunTimes | null {
  const start = dayStart(day, site.utcOffsetMin);
  const above = (at: number) => sunPosition(at, site).elevation > HORIZON;
  const crossing = (low: number, high: number) => {
    const before = above(low);
    while (high - low > SECOND_PRECISION) {
      const middle = (low + high) / 2;
      if (above(middle) === before) low = middle;
      else high = middle;
    }
    return Math.round(high);
  };
  let sunrise: number | null = null;
  let sunset: number | null = null;
  for (let at = start; at < start + DAY; at += HOUR) {
    if (!above(at) && above(at + HOUR)) sunrise = crossing(at, at + HOUR);
    if (above(at) && !above(at + HOUR)) sunset = crossing(at, at + HOUR);
  }
  return sunrise !== null && sunset !== null ? { sunrise, sunset } : null;
}

const SECOND_PRECISION = 1_000;

/** The Sun's path over a day, above the horizon only. */
export function sunPath(day: DayKey, site: Site, step = 10 * MINUTE): (SkyDirection & { at: number })[] {
  const times = sunTimes(day, site);
  if (!times) return [];
  const path = [];
  for (let at = times.sunrise; at < times.sunset; at += step) path.push({ at, ...sunPosition(at, site) });
  path.push({ at: times.sunset, ...sunPosition(times.sunset, site) });
  return path;
}

import { contactOf } from '../tracking/contact';
import { angleBetween, sunPath, sunPosition, sunTimes } from '../tracking/sun';

const yaounde = { name: 'Yaoundé', latitude: 3.8625, longitude: 11.5003, utcOffsetMin: 60 };

describe('the Sun over Yaoundé', () => {
  it('culminates to the south at 90° − latitude − 23.44° on the December solstice', () => {
    const noon = Math.max(...sunPath('2026-12-21', yaounde, 60_000).map((point) => point.elevation));
    expect(noon).toBeCloseTo(90 - 3.8625 - 23.44, 1);
    expect(sunPosition(Date.parse('2026-12-21T11:12:00Z'), yaounde).azimuth).toBeCloseTo(180, 0);
  });

  it('rises about 06:13 and sets about 18:11 that day, local time', () => {
    const { sunrise, sunset } = sunTimes('2026-12-21', yaounde)!;
    expect(Math.abs(sunrise - Date.parse('2026-12-21T06:13:00+01:00'))).toBeLessThan(4 * 60_000);
    expect(Math.abs(sunset - Date.parse('2026-12-21T18:08:00+01:00'))).toBeLessThan(5 * 60_000);
  });

  it('passes to the north in June, and near the zenith in early April', () => {
    expect(sunPosition(Date.parse('2026-06-21T11:15:00Z'), yaounde).azimuth % 360).toBeLessThan(10);
    expect(Math.max(...sunPath('2026-03-31', yaounde, 60_000).map((point) => point.elevation))).toBeGreaterThan(89);
  });
});

it('measures the angle between two directions, across north and at the zenith', () => {
  expect(angleBetween({ azimuth: 359, elevation: 0 }, { azimuth: 1, elevation: 0 })).toBeCloseTo(2);
  expect(angleBetween({ azimuth: 0, elevation: 90 }, { azimuth: 180, elevation: 90 })).toBeCloseTo(0);
});

describe('contact', () => {
  const at = Date.parse('2026-12-21T12:00:00Z');
  const frame = { receivedAt: at } as Parameters<typeof contactOf>[0];
  it('is silent only past three periods, since the last contact', () => {
    expect(contactOf(frame, { uplinkPeriodS: 300 }, at + 900_000)).toMatchObject({ kind: 'live', nextAt: at + 300_000 });
    expect(contactOf(frame, { uplinkPeriodS: 300 }, at + 900_001)).toEqual({ kind: 'silent', lastAt: at });
    expect(contactOf(null, { uplinkPeriodS: 300 }, at)).toEqual({ kind: 'never' });
  });
});

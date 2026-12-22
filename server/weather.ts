import * as z from 'zod';
import { SECOND } from '@/domain/shared/time';
import type { Site } from '@/domain/tracking/sun';
import type { Weather } from '@/domain/tracking/tracker';

export type FetchWeather = (site: Pick<Site, 'latitude' | 'longitude'>) => Promise<Weather>;

const answer = z.object({ current: z.object({ time: z.number(), cloud_cover: z.number(), shortwave_radiation: z.number() }) });

/** https://open-meteo.com/en/docs : no key, free for non-commercial use under 10 000 calls a day. A model's values, not a measurement. */
export const fetchOpenMeteo: FetchWeather = async ({ latitude, longitude }) => {
  const query = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'cloud_cover,shortwave_radiation',
    timeformat: 'unixtime',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(15 * SECOND) });
  if (!response.ok) throw new Error(`Open-Meteo: ${response.status}`);
  const { current } = answer.parse(await response.json());
  return { at: current.time * SECOND, cloudCover: current.cloud_cover, irradiance: current.shortwave_radiation, source: 'Open-Meteo' };
};

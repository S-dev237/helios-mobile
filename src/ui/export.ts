import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { grossGain, netGain, type DailyEnergy } from '@/domain/energy/energy';
import type { Frame } from '@/domain/tracking/tracker';

type Cell = string | number | null;

/** French spreadsheets read « ; » between cells and « , » in numbers: Excel would take 12.5 for a date. */
function toCsv(header: string[], rows: Cell[][]): string {
  const cell = (value: Cell) => (value === null ? '' : typeof value === 'number' ? String(value).replace('.', ',') : value);
  return [header, ...rows].map((row) => row.map(cell).join(';')).join('\r\n');
}

const percent = (gain: number | null) => (gain === null ? null : Number((gain * 100).toFixed(1)));

export const framesCsv = (frames: Frame[]) =>
  toCsv(
    ['horodatage_utc', 'etat', 'azimut_deg', 'inclinaison_deg', 'p_mobile_w', 'p_fixe_w', 'e_mobile_wh', 'e_fixe_wh', 'e_suiveur_wh', 'batterie_v', 't_mobile_c', 't_fixe_c', 't_ambiante_c', 'humidite_pct', 'mode_correction', 'defauts'],
    frames.map((frame) => [
      new Date(frame.at).toISOString(),
      frame.state,
      frame.panel.azimuth,
      frame.panel.tilt,
      frame.power.mobile,
      frame.power.fixed,
      frame.energy.mobile,
      frame.energy.fixed,
      frame.energy.tracker,
      frame.batteryVolts,
      frame.temperature.mobile,
      frame.temperature.fixed,
      frame.temperature.ambient,
      frame.humidity,
      frame.correctionMode,
      frame.faults.join(' '),
    ]),
  );

export const energyCsv = (days: DailyEnergy[]) =>
  toCsv(
    ['jour', 'e_mobile_wh', 'e_fixe_wh', 'e_suiveur_wh', 'gain_brut_pct', 'gain_net_pct', 'regulee'],
    days.map((day) => [
      day.day,
      day.mobile,
      day.fixed,
      day.tracker,
      percent(grossGain(day)),
      percent(netGain(day)),
      day.regulated ? 'oui' : 'non',
    ]),
  );

/** Hands the file to whatever the person shares with; a browser downloads it. */
export async function shareCsv(name: string, csv: string): Promise<void> {
  // The mark that makes Excel read the accents as UTF-8.
  const content = `\uFEFF${csv}`;
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    link.click();
    URL.revokeObjectURL(url);
    return;
  }
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' });
}

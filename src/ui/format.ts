import type { CommandRequest, CommandStatus, Refusal } from '@/domain/control/commands';
import { DAY, HOUR, MINUTE, addDays, type DayKey } from '@/domain/shared/time';
import type { CorrectionMode, OperatingState } from '@/domain/tracking/tracker';
import { CommandRefused, GatewayError } from '@/application/errors';

const NBSP = '\u00A0';

/** French figures: decimal comma, true minus. */
export function number(value: number, digits = 0): string {
  const [whole, decimals] = Math.abs(value).toFixed(digits).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, '\u202F');
  const text = decimals ? `${grouped},${decimals}` : grouped;
  return value < 0 && Number(value.toFixed(digits)) !== 0 ? `−${text}` : text;
}

export const watts = (value: number) => `${number(value, 1)}${NBSP}W`;
export const wattHours = (value: number) => (Math.abs(value) >= 1000 ? `${number(value / 1000, 2)}${NBSP}kWh` : `${number(value, 1)}${NBSP}Wh`);
export const degrees = (value: number, digits = 1) => `${number(value, digits)}°`;
export const celsius = (value: number) => `${number(value, 1)}${NBSP}°C`;
export const percent = (ratio: number | null, digits = 1) => (ratio === null ? '—' : `${number(ratio * 100, digits)}${NBSP}%`);
export const gain = (ratio: number | null) => (ratio !== null && ratio > 0 ? `+${percent(ratio)}` : percent(ratio));

const atSite = (at: number, utcOffsetMin: number) => new Date(at + utcOffsetMin * MINUTE);
const two = (value: number) => String(value).padStart(2, '0');

export function clock(at: number, utcOffsetMin: number): string {
  const date = atSite(at, utcOffsetMin);
  return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
}

const WEEKDAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export function dayName(day: DayKey, today?: DayKey): string {
  if (day === today) return 'Aujourd’hui';
  if (today && day === addDays(today, -1)) return 'Hier';
  const date = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

export function shortDay(day: DayKey): string {
  const date = new Date(`${day}T00:00:00Z`);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** An instant as one says it: the hour today, the day too before that. */
export function moment(at: number, now: number, utcOffsetMin: number): string {
  const day = (instant: number) => atSite(instant, utcOffsetMin).toISOString().slice(0, 10);
  return day(at) === day(now) ? `à ${clock(at, utcOffsetMin)}` : `${dayName(day(at), day(now)).toLowerCase()} à ${clock(at, utcOffsetMin)}`;
}

export function duration(ms: number): string {
  if (ms >= DAY) return `${Math.floor(ms / DAY)}${NBSP}j`;
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))}${NBSP}min`;
  const minutes = Math.round((ms % HOUR) / MINUTE);
  const hours = Math.floor(ms / HOUR) + (minutes === 60 ? 1 : 0);
  return minutes % 60 ? `${hours}${NBSP}h${NBSP}${two(minutes)}` : `${hours}${NBSP}h`;
}

export const ago = (ms: number) => (ms < MINUTE ? 'à l’instant' : `il y a ${duration(ms)}`);
export const seconds = (value: number) => (value < 60 ? `${value}${NBSP}s` : duration(value * 1000));

export const STATE: Record<OperatingState, { title: string; detail: string }> = {
  tracking: { title: 'En suivi', detail: 'Le panneau suit le Soleil.' },
  sleep: { title: 'En veille', detail: 'Le Soleil est trop bas : panneau au repos.' },
  hibernation: { title: 'En hibernation', detail: 'Panneau au repos jusqu’à la reprise.' },
  safety: { title: 'En sécurité', detail: 'Mouvements arrêtés, panneau en position de sécurité.' },
};

export const CORRECTION: Record<CorrectionMode, { title: string; detail: string }> = {
  panel: { title: 'Panneau', detail: 'Cherche la puissance maximale. Exploitation normale.' },
  astronomical: { title: 'Astronomique seul', detail: 'Suit la position calculée, sans correction. Essais de référence.' },
  ldr: { title: 'LDR', detail: 'Se tourne vers la lumière la plus vive. Démonstration à la lampe.' },
};

export function commandName(request: CommandRequest): string {
  switch (request.type) {
    case 'cycle':
      return `Temps de cycle : ${seconds(request.seconds)}`;
    case 'correction':
      return `Correction : ${CORRECTION[request.mode].title}`;
    case 'hibernation':
      if (!request.active) return 'Reprise du suivi';
      return request.minutes ? `Hibernation pendant ${duration(request.minutes * MINUTE)}` : 'Hibernation';
    case 'clock':
      return 'Remise à l’heure';
  }
}

export const COMMAND_STATUS: Record<CommandStatus, string> = { sent: 'Envoyée', acknowledged: 'Acquittée', failed: 'Échouée' };

const REFUSAL: Record<Refusal, string> = {
  out_of_range: 'Cette valeur dépasse ce que le suiveur accepte.',
  unchanged: 'Le suiveur est déjà réglé ainsi.',
  pending: 'Une commande du même type attend déjà sa réponse.',
  quota: 'Le quota de commandes du réseau est atteint pour aujourd’hui.',
};

/** What went wrong, and what to do about it. */
export function explain(error: unknown): string {
  if (error instanceof CommandRefused) return REFUSAL[error.refusal];
  if (error instanceof GatewayError) {
    switch (error.failure) {
      case 'unreachable':
        return 'Le serveur Helios ne répond pas. Vérifiez votre connexion, puis réessayez.';
      case 'unauthorized':
        return 'Le serveur refuse la clé opérateur. Corrigez-la dans les réglages.';
      case 'contract':
        return `La réponse du serveur n’a pas le format attendu (${error.message}).`;
      case 'server':
        return 'Le serveur Helios a rencontré une erreur. Réessayez dans un instant.';
    }
  }
  return 'Une erreur inattendue s’est produite. Réessayez.';
}

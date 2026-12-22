import type { CorrectionMode, Frame, Tracker } from '../tracking/tracker';

/** What the server can ask of the tracker (cahier de conception, table 4.4). */
export type CommandRequest =
  | { type: 'cycle'; seconds: number }
  | { type: 'hibernation'; active: boolean; minutes: number | null }
  | { type: 'correction'; mode: CorrectionMode }
  | { type: 'clock' };

/** « envoyée, acquittée, échouée » (WBS 6.7.2). */
export type CommandStatus = 'sent' | 'acknowledged' | 'failed';

export interface Command {
  id: string;
  request: CommandRequest;
  status: CommandStatus;
  requestedAt: number;
  settledAt: number | null;
}

export interface CommandLog {
  /** Newest first. */
  items: Command[];
  /** The network's daily allowance of downlinks; null when it sets none (private ChirpStack). */
  quota: { used: number; limit: number } | null;
}

export const CYCLE_RANGE = { min: 60, max: 3600 } as const;
/** « Période de mise à jour ≤ 5 min » (cahier des charges, table 11.1). */
export const CYCLE_TARGET = 300;
/** The duration travels as a uint16 of minutes. */
const MAX_HIBERNATION_MINUTES = 65_535;

export type Refusal = 'out_of_range' | 'unchanged' | 'pending' | 'quota';

export interface ControlContext {
  tracker: Tracker;
  frame: Frame | null;
  log: CommandLog;
}

/** The command of this type still waiting for the tracker's acknowledgement. */
export function pendingCommand(log: CommandLog, type: CommandRequest['type']): Command | null {
  return log.items.find((command) => command.status === 'sent' && command.request.type === type) ?? null;
}

function isValid(request: CommandRequest): boolean {
  if (request.type === 'cycle') return Number.isInteger(request.seconds) && request.seconds >= CYCLE_RANGE.min && request.seconds <= CYCLE_RANGE.max;
  if (request.type === 'hibernation' && request.minutes !== null) {
    return request.active && Number.isInteger(request.minutes) && request.minutes > 0 && request.minutes <= MAX_HIBERNATION_MINUTES;
  }
  return true;
}

function changesNothing(request: CommandRequest, { tracker, frame }: ControlContext): boolean {
  switch (request.type) {
    case 'cycle':
      return request.seconds === tracker.cyclePeriodS;
    case 'correction':
      return request.mode === frame?.correctionMode;
    case 'hibernation':
      return frame !== null && request.active === (frame.state === 'hibernation');
    case 'clock':
      return false;
  }
}

/**
 * Why a command must not leave, or null when it may. A downlink is scarce (one window per cycle, a daily quota) and its
 * effect shows a cycle later: what would be useless or ambiguous is refused before it costs one.
 */
export function refusalOf(request: CommandRequest, context: ControlContext): Refusal | null {
  if (!isValid(request)) return 'out_of_range';
  if (pendingCommand(context.log, request.type)) return 'pending';
  if (changesNothing(request, context)) return 'unchanged';
  const { quota } = context.log;
  return quota && quota.used >= quota.limit ? 'quota' : null;
}

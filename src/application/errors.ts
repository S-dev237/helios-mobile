import type { Refusal } from '@/domain/control/commands';

export type GatewayFailure = 'unreachable' | 'unauthorized' | 'contract' | 'server';

/** The source did not answer as it should. `message` is for the logs, screens word `failure` themselves. */
export class GatewayError extends Error {
  constructor(
    readonly failure: GatewayFailure,
    message: string,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}

export class CommandRefused extends Error {
  constructor(readonly refusal: Refusal) {
    super(`Command refused: ${refusal}`);
    this.name = 'CommandRefused';
  }
}

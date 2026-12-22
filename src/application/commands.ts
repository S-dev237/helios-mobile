import { refusalOf, type Command, type CommandRequest, type ControlContext } from '@/domain/control/commands';
import { CommandRefused } from './errors';
import type { EventBus } from './events';
import type { HeliosGateway } from './ports';

/** The write side: a rule of the domain, one effect, one event. What the screens show follows from the event. */
export interface CommandDeps {
  gateway: HeliosGateway;
  bus: EventBus;
}

export async function sendCommand({ gateway, bus }: CommandDeps, request: CommandRequest, context: ControlContext): Promise<Command> {
  const refusal = refusalOf(request, context);
  if (refusal) throw new CommandRefused(refusal);
  const command = await gateway.sendCommand(request);
  await bus.publish({ type: 'CommandSent', command });
  return command;
}

export async function acknowledgeAlert({ gateway, bus }: CommandDeps, alertId: string): Promise<void> {
  await gateway.acknowledgeAlert(alertId);
  await bus.publish({ type: 'AlertAcknowledged', alertId });
}

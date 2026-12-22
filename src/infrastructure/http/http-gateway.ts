import * as z from 'zod';
import { GatewayError } from '@/application/errors';
import type { HeliosGateway, PhoneRegistry } from '@/application/ports';
import type { CommandRequest } from '@/domain/control/commands';
import type { DayKey } from '@/domain/shared/time';
import * as contract from './contract';

const TIMEOUT = 12_000;

/** The Helios server (SG3), over the contract of docs/api.md. */
export class HttpGateway implements HeliosGateway, PhoneRegistry {
  readonly id: string;

  constructor(
    private readonly baseUrl: string,
    private readonly operatorKey: string | null,
  ) {
    this.id = baseUrl;
  }

  now = () => Date.now();

  overview = (signal?: AbortSignal) => this.read('/overview', contract.overview, signal);
  frames = (day: DayKey, signal?: AbortSignal) => this.read(`/frames?day=${day}`, contract.frames, signal);
  dailyEnergy = (from: DayKey, to: DayKey, signal?: AbortSignal) => this.read(`/energy?from=${from}&to=${to}`, contract.dailyEnergy, signal);
  alerts = (signal?: AbortSignal) => this.read('/alerts', contract.alerts, signal);
  commandLog = (signal?: AbortSignal) => this.read('/commands', contract.commandLog, signal);

  async acknowledgeAlert(id: string): Promise<void> {
    await this.request(`/alerts/${encodeURIComponent(id)}/acknowledgement`, { method: 'POST' });
  }

  async sendCommand(request: CommandRequest) {
    return this.decode(contract.command, await this.request('/commands', { method: 'POST', body: JSON.stringify(request) }));
  }

  async registerPhone(token: string): Promise<void> {
    await this.request(`/phones/${encodeURIComponent(token)}`, { method: 'PUT' });
  }

  async forgetPhone(token: string): Promise<void> {
    await this.request(`/phones/${encodeURIComponent(token)}`, { method: 'DELETE' });
  }

  private async read<T extends z.ZodType>(path: string, schema: T, signal?: AbortSignal): Promise<z.output<T>> {
    return this.decode(schema, await this.request(path, { signal }));
  }

  private decode<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
    const result = schema.safeParse(body);
    if (result.success) return result.data;
    const [issue] = result.error.issues;
    throw new GatewayError('contract', `${issue.path.join('.') || 'body'}: ${issue.message}`);
  }

  private async request(path: string, { signal, ...init }: { method?: string; body?: string; signal?: AbortSignal }): Promise<unknown> {
    const abort = new AbortController();
    const stop = () => abort.abort();
    const timer = setTimeout(stop, TIMEOUT);
    signal?.addEventListener('abort', stop);
    try {
      const response = await fetch(`${this.baseUrl}/v1${path}`, {
        ...init,
        signal: abort.signal,
        headers: {
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : null),
          ...(this.operatorKey ? { Authorization: `Bearer ${this.operatorKey}` } : null),
        },
      });
      if (response.status === 401 || response.status === 403) throw new GatewayError('unauthorized', `${path}: ${response.status}`);
      if (!response.ok) throw new GatewayError('server', `${path}: ${response.status}`);
      if (response.status === 204) return null;
      return await response.json().catch(() => {
        throw new GatewayError('contract', `${path}: not JSON`);
      });
    } catch (error) {
      if (error instanceof GatewayError) throw error;
      throw new GatewayError('unreachable', `${path}: ${String(error)}`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
}

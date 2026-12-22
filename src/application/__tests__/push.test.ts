import { GatewayError } from '../errors';
import type { KeyValueStore } from '../ports';
import { PushSync, isPushed } from '../push';
import { DEFAULT_SETTINGS, type Settings } from '../settings';

const on: Settings = { ...DEFAULT_SETTINGS, source: 'server', serverUrl: 'https://a', notifications: true };
const off: Settings = { ...on, notifications: false };

function phone() {
  const values = new Map<string, string>();
  const store: KeyValueStore = { get: async (key) => values.get(key) ?? null, set: async (key, value) => void values.set(key, value), remove: async (key) => void values.delete(key) };
  const state = { token: 'one' as string | null, failure: null as GatewayError | null, phones: new Set<string>() };
  const answer = async (change: () => void) => {
    if (state.failure) throw state.failure;
    change();
  };
  const push = new PushSync(
    store,
    (server) => ({
      registerPhone: (token) => answer(() => state.phones.add(`${server} ${token}`)),
      forgetPhone: (token) => answer(() => state.phones.delete(`${server} ${token}`)),
    }),
    async () => state.token,
  );
  return { push, state, store };
}

const offline = new GatewayError('unreachable', '');

it('leaves the telling to the server that registered the phone, and to it only', async () => {
  const { push, state, store } = phone();
  expect(await push.sync({ ...on, source: 'simulation' })).toBe(false);
  expect(await push.sync(on)).toBe(true);
  expect([...state.phones]).toEqual(['https://a one']);
  expect(await isPushed(store, { ...on, serverUrl: 'https://b' })).toBe(false);
});

it('follows a new token and a new server', async () => {
  const { push, state } = phone();
  await push.sync(on);
  state.token = 'two';
  await push.sync(on);
  expect([...state.phones]).toEqual(['https://a two']);
  await push.sync({ ...on, serverUrl: 'https://b' });
  expect([...state.phones]).toEqual(['https://b two']);
});

it('lets the phone watch by itself when it cannot be pushed to, or the server does not push', async () => {
  const { push, state } = phone();
  state.token = null;
  expect(await push.sync(on)).toBe(false);
  state.token = 'one';
  state.failure = new GatewayError('server', '404');
  expect(await push.sync(on)).toBe(false);
});

it('keeps a registration through a lost network, and still undoes it later', async () => {
  const { push, state } = phone();
  await push.sync(on);
  state.failure = offline;
  expect(await push.sync(on)).toBe(true);
  expect(await push.sync(off)).toBe(false);
  expect(state.phones.size).toBe(1);
  state.failure = null;
  await push.sync(off);
  expect(state.phones.size).toBe(0);
});

it('ends forgotten when switched on then off at once', async () => {
  const { push, state } = phone();
  await Promise.all([push.sync(on), push.sync(off)]);
  expect(state.phones.size).toBe(0);
});

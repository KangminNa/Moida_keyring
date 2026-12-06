import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../store';
import { ServerApi } from './api';
import { SessionStore } from './session';
import { fromServer, toServer } from './sync';
import { WebRuntime } from '../runtime';
import { VirtualIdentity } from '../bridge/virtualIdentity';
import type { AdapterClient } from '../adapters/types';
import { RoutingAdapterClient } from '../adapters/client';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const nowSec = () => Math.floor(Date.now() / 1000);

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const storage = new MemoryStorage();
  const session = new SessionStore(storage);
  const lost: string[] = [];
  const api = new ServerApi('http://api', session, (c) => lost.push(c));
  return { storage, session, api, lost };
}

describe('ServerApi', () => {
  it('refreshes an expired access token once, then retries', async () => {
    const { session, api } = setup();
    session.start(
      { keyringId: 'k', name: 'n', email: null, emailVerified: false },
      { accessToken: 'old', accessExpiresAt: nowSec() - 1, refreshToken: 'r1', refreshExpiresAt: nowSec() + 3600 },
    );
    const calls: { url: string; auth?: string; body?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, auth: (init.headers as Record<string, string>).Authorization, body: init.body as string | undefined });
      if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'new', accessExpiresAt: nowSec() + 900, refreshToken: 'r2', refreshExpiresAt: nowSec() + 3600 });
      return json(200, { id: 'k', name: 'n', email: null, emailVerified: false });
    }));
    await api.me();
    expect(calls.map((c) => c.url)).toEqual(['http://api/auth/refresh', 'http://api/keyrings/me']);
    expect(JSON.parse(calls[0].body!)).toEqual({ refreshToken: 'r1' });
    expect(calls[1].auth).toBe('Bearer new');
    expect(session.get()?.refreshToken).toBe('r2');
  });

  it('runs a single refresh for concurrent requests', async () => {
    const { session, api } = setup();
    session.start({ keyringId: 'k', name: 'n', email: null, emailVerified: true }, { accessToken: 'x', accessExpiresAt: 0, refreshToken: 'r1', refreshExpiresAt: nowSec() + 3600 });
    let refreshes = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes++;
        return json(200, { accessToken: 'a', accessExpiresAt: nowSec() + 900, refreshToken: 'r2', refreshExpiresAt: nowSec() + 3600 });
      }
      return json(200, { items: [] });
    }));
    await Promise.all([api.getFunctions(), api.myInquiries(), api.getFunctions()]);
    expect(refreshes).toBe(1);
  });

  it('drops the session and reports when another phone took over', async () => {
    const { session, api, lost } = setup();
    session.start({ keyringId: 'k', name: 'n', email: null, emailVerified: true }, { accessToken: 'a', accessExpiresAt: nowSec() + 900, refreshToken: 'r', refreshExpiresAt: nowSec() + 3600 });
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'SESSION_REPLACED' })));
    await expect(api.me()).rejects.toMatchObject({ code: 'SESSION_REPLACED' });
    expect(lost).toEqual(['SESSION_REPLACED']);
    expect(session.get()).toBeNull();
  });

  it('reports network failures as NETWORK', async () => {
    const { api } = setup();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(api.config()).rejects.toMatchObject({ code: 'NETWORK', status: 0 });
  });
});

describe('session store', () => {
  it('keeps a stable phone id and forgets expired sessions', () => {
    const storage = new MemoryStorage();
    const s = new SessionStore(storage);
    expect(s.phoneId()).toBe(s.phoneId());
    s.start({ keyringId: 'k', name: 'n', email: null, emailVerified: false }, { accessToken: 'a', accessExpiresAt: 0, refreshToken: 'r', refreshExpiresAt: nowSec() - 1 });
    expect(s.get()).toBeNull();
  });
});

describe('function sync mapping', () => {
  it('round-trips installed functions through the server format', () => {
    const local = [{ instanceId: '11111111-1111-4111-8111-111111111111', functionId: 'weather', settings: { city: '서울|37.5,127.0' }, enabled: true, widgetId: 2, createdAt: 0 }];
    const server = toServer(local);
    expect(server[0]).toMatchObject({ id: local[0].instanceId, functionId: 'weather', slot: 2, sortOrder: 0, enabled: true });
    expect(fromServer(server)).toMatchObject([{ instanceId: local[0].instanceId, functionId: 'weather', widgetId: 2, settings: local[0].settings }]);
    expect(fromServer([{ ...server[0], functionId: 'unknown-fn' }])).toEqual([]);   // 이 앱에 없는 기능은 건너뜀
  });
});

describe('virtual keyring registration', () => {
  const adapters: AdapterClient = { call: async () => ({ ok: false, fetched_at: 0, ttl: 60, error: 'X' }) };

  it('shows a pairing code on the keyring and identifies with a stable serial', async () => {
    const storage = new MemoryStorage();
    const rt = new WebRuntime(adapters, storage);
    await expect(rt.startPairing()).rejects.toThrow('연결되어 있지 않습니다');
    await rt.connect('virtual');
    const code = await rt.startPairing();
    expect(code).toMatch(/^\d{6}$/);
    expect(rt.mirror.current()).toEqual({ type: 'pairing', code });
    const id1 = await rt.identifyDevice();
    await rt.endPairing();
    expect(rt.mirror.current().type).not.toBe('pairing');

    const id2 = await rt.identifyDevice();
    expect(id2).toEqual(id1);
    const reset = rt.factoryResetVirtualKeyring();
    expect(reset.serial).toBe(id1.serial);           // 번호는 그대로
    expect(reset.claimSecret).not.toBe(id1.claimSecret);   // 비밀값만 바뀜
    expect(new VirtualIdentity(storage).get()).toEqual(reset);
    rt.stop();
  });

  it('replaces installed functions (restore)', async () => {
    const rt = new WebRuntime(adapters, new MemoryStorage());
    await rt.replaceInstalled([{ instanceId: 'a', functionId: 'custom-text', settings: { title: 'HI' }, enabled: true, widgetId: 0, createdAt: 0 }]);
    expect(rt.getSnapshot().installed.map((i) => i.settings.title)).toEqual(['HI']);
    rt.stop();
  });
});

describe('adapter routing', () => {
  it('sends transit and weather to the server after registration, local mock before', async () => {
    const calls: string[] = [];
    let loggedIn = false;
    const client = new RoutingAdapterClient(async (name) => {
      calls.push(name);
      return { ok: true, fetched_at: 0, ttl: 30, data: { from: 'server' } };
    }, () => loggedIn);

    const before = await client.call('bus-seoul', { arsId: '02119', route: '3412' });
    expect(calls).toEqual([]);
    expect(before.data).toMatchObject({ route: '3412' });   // 앱 안 bus-mock

    loggedIn = true;
    expect((await client.call('subway-seoul', { line: '2', station: '강변', dir: '잠실' })).data).toEqual({ from: 'server' });
    expect(calls).toEqual(['subway-seoul']);

    const dday = await client.call('dday', { date: '2030-01-01' });   // 디데이는 항상 앱 안에서
    expect(dday.ok).toBe(true);
    expect(calls).toEqual(['subway-seoul']);
  });

  it('turns server errors into adapter failures', async () => {
    const { session, api } = setup();
    session.start({ keyringId: 'k', name: 'n', email: null, emailVerified: true }, { accessToken: 'a', accessExpiresAt: nowSec() + 900, refreshToken: 'r', refreshExpiresAt: nowSec() + 3600 });
    vi.stubGlobal('fetch', vi.fn(async () => json(429, { ok: false, fetched_at: 0, ttl: 3600, error: 'QUOTA_EXCEEDED' })));
    expect(await api.adapter('bus-seoul', { arsId: '02119' })).toMatchObject({ ok: false, error: 'QUOTA_EXCEEDED', ttl: 3600 });
  });
});

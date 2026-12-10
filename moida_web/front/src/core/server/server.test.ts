import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../store';
import { ServerApi } from './api';
import { SessionStore } from './session';
import { fromServer, toServer } from './sync';
import { LoginWatcher } from './login';
import { BackgroundFeed, absoluteBaseUrl } from './feed';
import { NativeBridge } from '../bridge/native';
import { WebRuntime } from '../runtime';
import { VirtualIdentity } from '../bridge/virtualIdentity';
import type { AdapterClient } from '../adapters/types';
import { LocalAdapterClient } from '../adapters/client';
import { CATALOG } from '@moida/shared';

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

describe('둘러보기 어댑터 (등록 전)', () => {
  it('카탈로그의 모든 어댑터를 네트워크 없이 가짜 데이터로 부른다', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const client = new LocalAdapterClient();
    for (const a of new Set(CATALOG.flatMap((d) => (d.fetch ? [d.fetch.adapter] : [])))) {
      expect((await client.call(a, {})).error).not.toBe('UNKNOWN_ADAPTER');
    }
    expect((await client.call('bus-seoul', { arsId: '02119', route: '3412' })).data).toMatchObject({ route: '3412' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('LoginWatcher', () => {
  it('로그인·로그아웃이 바뀔 때만 알린다 (토큰 갱신은 무시)', () => {
    const { session } = setup();
    const events: string[] = [];
    const w = new LoginWatcher(session, [{ onLogin: () => events.push('in'), onLogout: () => events.push('out') }]);
    w.start();
    const tokens = { accessToken: 'a', accessExpiresAt: nowSec() + 900, refreshToken: 'r', refreshExpiresAt: nowSec() + 3600 };
    session.start({ keyringId: 'k', name: 'n', email: null, emailVerified: true }, tokens);
    session.rotate({ ...tokens, refreshToken: 'r2' });
    session.clear();
    expect(events).toEqual(['in', 'out']);
    w.stop();
  });
});

describe('BackgroundFeed', () => {
  it('서버 주소를 절대 주소로 바꾼다 (네이티브는 페이지 주소를 모른다)', () => {
    const page = 'https://keyring.moida.ai.kr/#/home';
    expect(absoluteBaseUrl('', page)).toBe('https://keyring.moida.ai.kr');           // 운영: 같은 출처
    expect(absoluteBaseUrl('/api', page)).toBe('https://keyring.moida.ai.kr/api');
    expect(absoluteBaseUrl('/api/', page)).toBe('https://keyring.moida.ai.kr/api');
    expect(absoluteBaseUrl('http://localhost:8787', 'http://localhost:5173/')).toBe('http://localhost:8787');  // 개발
    expect(absoluteBaseUrl('http://localhost:8787/', 'http://localhost:5173/')).toBe('http://localhost:8787');
  });

  it('widgets.configure에 절대 주소를 넘긴다', async () => {
    const sent: { method: string; params: Record<string, unknown> }[] = [];
    const w: Record<string, unknown> = {};
    w.MoidaAndroid = {
      postMessage(json: string) {
        const { id, method, params } = JSON.parse(json);
        sent.push({ method, params });
        queueMicrotask(() => (w.__moidaBridge as { receive(m: unknown): void }).receive({ id, ok: true, result: {} }));
      },
    };
    const api = { baseUrl: '', feedToken: async () => ({ token: 't', expiresAt: 123 }) };
    const feed = new BackgroundFeed(new NativeBridge(w), api, () => 'https://keyring.moida.ai.kr/');
    await feed.ensure();
    expect(sent).toEqual([{ method: 'widgets.configure', params: { baseUrl: 'https://keyring.moida.ai.kr', token: 't', expiresAt: 123, gate: null } }]);
  });
});

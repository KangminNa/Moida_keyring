import { describe, expect, it } from 'vitest';
import { FLAG, decodeMessage, fromBase64 } from '@moida/shared';
import type { ServerAdapter } from '../adapters/types';
import { AdapterRunner } from '../adapters/runner';
import { AdapterCache } from '../cache';
import { MemoryKv } from '../infra/kv';
import { RateLimiter } from '../http/security';
import { configDefault, type ConfigReader } from '../settings/configs';
import type { DB } from '../db/client';
import { renderWidgets } from './render';
import { widgetRoutes } from './routes';
import { TokenSigner } from '../lib/token';
import type { Context } from 'hono';

const configs: ConfigReader = { get: async (k) => configDefault(k) as never };
const secrets = { get: async () => '' };

/** installed_functions 조회만 흉내 내는 DB */
const fakeDb = (rows: unknown[]) =>
  ({ select: () => ({ from: () => ({ where: () => ({ orderBy: async () => rows }) }) }) }) as unknown as DB;

const row = (over: Record<string, unknown>) => ({
  id: 'inst-1', keyringId: 'k1', functionId: 'dday', functionVersion: 2, settings: { title: '생일', date: '2027-01-01' }, enabled: true, slot: 3, sortOrder: 0,
  ...over,
});

function setup(dday: ServerAdapter) {
  const kv = new MemoryKv();
  const runner = new AdapterRunner({ dday }, new AdapterCache(new MemoryKv()), secrets, configs);
  return { kv, runner, limiter: new RateLimiter(new MemoryKv()) };
}

describe('renderWidgets (서버가 만드는 키링 위젯)', () => {
  let fail = false;
  const dday: ServerAdapter = {
    name: 'dday',
    cacheKey: (p) => (fail ? `x${Math.random()}` : p.date ?? ''),
    load: async () => (fail ? { ok: false, error: 'UPSTREAM_TIMEOUT', fetched_at: 0, ttl: 60 } : { ok: true, fetched_at: 1000, ttl: 600, data: { target_at: 1798729200, date_label: '1월 1일' } }),
  };

  it('설치된 기능을 실행해 위젯과 키링 메시지를 만든다', async () => {
    const d = setup(dday);
    const out = await renderWidgets({ db: fakeDb([row({}), row({ id: 'off', enabled: false, slot: 4 })]), ...d }, 'k1', 2000);
    expect(out.items).toHaveLength(1);   // 꺼진 기능은 빠진다
    const it0 = out.items[0];
    expect(it0.slot).toBe(3);
    expect(it0.widget?.title).toBe('생일');
    expect(it0.ttl).toBe(600);
    // message = 키링에 그대로 보낼 WIDGET_PUT
    const decoded = decodeMessage(Uint8Array.from(Buffer.from(it0.message!, 'base64')));
    expect(decoded).toMatchObject({ type: 'widget_put', widget: { id: 3, title: '생일' } });
    expect(out.nextRefreshSec).toBe(600);
    expect(out.serverTime).toBe(2000);
  });

  it('갱신에 실패하면 이전 위젯에 "갱신 실패" 표시를 켜서 준다', async () => {
    const d = setup(dday);
    fail = false;
    await renderWidgets({ db: fakeDb([row({})]), ...d }, 'k1');
    fail = true;
    const out = await renderWidgets({ db: fakeDb([row({})]), ...d }, 'k1');
    fail = false;
    expect(out.items[0].error).toBe('UPSTREAM_TIMEOUT');
    expect(out.items[0].widget?.title).toBe('생일');
    expect((out.items[0].widget!.flags ?? 0) & FLAG.ERROR).toBeTruthy();
    expect(out.nextRefreshSec).toBe(60);
  });

  it('카탈로그에 없는 기능은 건너뛰고, 기능이 없으면 오래 뒤에 다시 묻게 한다', async () => {
    const d = setup(dday);
    const out = await renderWidgets({ db: fakeDb([row({ functionId: 'no-such' })]), ...d }, 'k1');
    expect(out.items).toEqual([]);
    expect(out.nextRefreshSec).toBe(30 * 60);
  });
});

describe('위젯 라우트 인증 (feed token)', () => {
  const signer = new TokenSigner(Buffer.alloc(32, 1));
  const feedSigner = new TokenSigner(Buffer.alloc(32, 1), 'widget-feed-token');
  const p = { sid: 's', kid: 'k1', pid: 'p', exp: Math.floor(Date.now() / 1000) + 600 };
  const check = (sg: TokenSigner) => async (c: Context) =>
    sg.verify(c.req.header('authorization')?.replace('Bearer ', '') ?? '')
      ? ({ ok: true, keyringId: 'k1' } as const)
      : ({ ok: false, status: 401, error: 'TOKEN_INVALID' } as const);
  const d = setup({ name: 'dday', cacheKey: () => '', load: async () => ({ ok: true, fetched_at: 0, ttl: 60, data: {} }) });
  const app = widgetRoutes({
    db: fakeDb([]),
    ...d,
    authenticate: check(signer),
    feed: { authenticate: check(feedSigner), issue: async () => ({ ok: true, token: feedSigner.sign(p), expiresAt: p.exp }) },
  });
  const req = (method: string, path: string, token: string) =>
    app.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify({ functionId: 'custom-text', settings: { title: 'A' } }) : undefined });

  it('위젯 토큰은 GET /widgets에만 쓸 수 있고, access token과 서로 바꿔 쓸 수 없다', async () => {
    const feed = feedSigner.sign(p);
    expect(signer.verify(feed)).toBeNull();
    expect((await req('GET', '/', feed)).status).toBe(200);
    const synced = (await (await req('GET', '/?tz=540', feed)).json()) as { sync: string[] };
    expect(synced.sync.map((m) => (decodeMessage(fromBase64(m)) as { type: string }).type)).toEqual(['time_sync', 'widget_del']);
    expect((await req('POST', '/preview', feed)).status).toBe(401);
    expect((await req('POST', '/preview', signer.sign(p))).status).toBe(200);
    expect((await req('POST', '/feed-token', feed)).status).toBe(200);   // issue가 access token을 확인 (여기선 가짜)
  });
});

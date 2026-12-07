import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { fail, type AdapterResponse } from '@moida/shared';
import { AdapterCache } from './cache';
import { MemoryKv } from './infra/kv';
import { Hono } from 'hono';
import { createAdminApp, createApp } from './app';
import { RateLimiter, parseAllowlist, safeErrorMessage, setTrustProxy } from './http/security';
import type { ServerAdapter } from './adapters/types';
import { hashPassword, passwordProblem, seal, unseal, verifyPassword, last4, sha256 } from './lib/crypto';
import { LoginThrottle } from './admin/auth';
import { AdminGuard, adminGuard, type SecurityEvent } from './admin/guard';
import { TokenSigner } from './lib/token';
import { renderText } from './mail/templates';
import { maskEmail } from './admin/routes';
import { configDefault, validateConfig, type ConfigKey, type ConfigReader, type ConfigValue } from './settings/configs';
import type { SecretName, SecretReader } from './settings/secrets';

const ok = (n: number, ttl = 30): AdapterResponse => ({ ok: true, fetched_at: 0, ttl, data: { n } });

describe('AdapterCache', () => {
  it('serves from cache until ttl, then reloads', async () => {
    let t = 0;
    const cache = new AdapterCache(new MemoryKv(() => t), () => t);
    let calls = 0;
    const load = async () => ok(++calls);
    expect((await cache.get('k', load)).data).toEqual({ n: 1 });
    t = 29_000;
    const cached = await cache.get('k', load);
    expect(cached.data).toEqual({ n: 1 });
    expect(cached.ttl).toBe(1);
    t = 31_000;
    expect((await cache.get('k', load)).data).toEqual({ n: 2 });
    expect(cache.getStats()).toMatchObject({ hits: 1, misses: 2 });
  });

  it('coalesces concurrent requests into one upstream call', async () => {
    const cache = new AdapterCache(new MemoryKv(() => 0), () => 0);
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const load = async () => {
      calls++;
      await gate;
      return ok(calls);
    };
    const all = Promise.all([cache.get('k', load), cache.get('k', load), cache.get('k', load)]);
    release();
    const results = await all;
    expect(calls).toBe(1);
    expect(results.every((r) => r.data?.n === 1)).toBe(true);
    expect(cache.getStats().coalesced).toBe(2);
  });

  it('returns stale data when upstream fails', async () => {
    let t = 0;
    const cache = new AdapterCache(new MemoryKv(() => t), () => t);
    await cache.get('k', async () => ok(1));
    t = 60_000;
    const res = await cache.get('k', async () => fail('UPSTREAM_500', 30));
    expect(res).toMatchObject({ ok: true, stale: true, data: { n: 1 } });
    const thrown = await cache.get('other', async () => {
      throw new Error('boom');
    });
    expect(thrown).toMatchObject({ ok: false, error: 'boom' });
  });
});

describe('crypto', () => {
  it('hashes and verifies passwords', async () => {
    const h = await hashPassword('correct horse 1');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse 1', h)).toBe(true);
    expect(await verifyPassword('wrong horse 1', h)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  it('checks password rules', () => {
    expect(passwordProblem('short1')).not.toBeNull();
    expect(passwordProblem('onlyletters')).not.toBeNull();
    expect(passwordProblem('letters1234')).toBeNull();
  });

  it('seals secrets with AES-GCM and detects tampering', () => {
    const key = randomBytes(32);
    const s = seal('my-api-key-1234', key);
    expect(unseal(s, key)).toBe('my-api-key-1234');
    expect(() => unseal({ ...s, tag: Buffer.alloc(16).toString('base64') }, key)).toThrow();
    expect(() => unseal(s, randomBytes(32))).toThrow();
    expect(last4('my-api-key-1234')).toBe('1234');
    expect(sha256('a')).toBe(sha256('a'));
  });
});

describe('admin helpers', () => {
  it('locks login after 5 failures for 10 minutes', async () => {
    let t = 0;
    const th = new LoginThrottle(new MemoryKv(() => t));
    const keys = ['e:a@b.c', 'ip:1.2.3.4'];
    const policy = { maxFails: 5, lockMs: 600_000 };
    for (let i = 0; i < 4; i++) expect(await th.fail(keys, policy)).toEqual([]);
    expect(await th.lockedFor(keys)).toBe(0);
    expect(await th.fail(keys, policy)).toEqual(keys);   // 이번에 잠긴 키를 알려 준다 (기록용)
    expect(await th.lockedFor(keys)).toBe(600);
    expect(await th.lockedFor(['ip:1.2.3.4'])).toBe(600);   // 같은 IP의 다른 이메일도 잠김
    t = 600_001;
    expect(await th.lockedFor(keys)).toBe(0);
    await th.fail(keys, policy);                       // 잠금이 풀린 뒤 1회부터 다시 셈
    expect(await th.lockedFor(keys)).toBe(0);
  });

  it('masks emails', () => {
    expect(maskEmail('someone@example.com')).toBe('so*****@example.com');
    expect(maskEmail('ab@x.com')).toBe('ab*@x.com');
    expect(maskEmail(null)).toBeNull();
  });

  it('validates configs and fills defaults', () => {
    expect(configDefault('app.remote')).toMatchObject({ minAppVersion: '0.0.0', maintenance: { on: false } });
    expect(configDefault('mail.smtp')).toMatchObject({ port: 587, secure: false, retries: 3 });
    expect(configDefault('mail.templates').verifyCode.subject).toContain('{{code}}');
    expect(configDefault('auth.emailCode')).toMatchObject({ length: 6, ttlMinutes: 10, maxAttempts: 5 });
    expect(validateConfig('inquiry', { categories: [] }).ok).toBe(false);
    expect(validateConfig('mail.smtp', { host: 'smtp.x.com', port: 99999 }).ok).toBe(false);
    const v = validateConfig('adapters', { weather: { enabled: false } });
    expect(v.ok && v.value.weather).toEqual({ enabled: false, source: 'live', ttlOverride: null });
  });
});

describe('public API', () => {
  const fakeSecrets = (values: Partial<Record<SecretName, string>>): SecretReader => ({ get: async (n) => values[n] ?? '' });
  const fakeConfigs = (over: Partial<{ [K in ConfigKey]: ConfigValue<K> }> = {}): ConfigReader => ({
    get: async (k) => (over[k] ?? configDefault(k)) as never,
  });

  let loads = 0;
  const echo: ServerAdapter = {
    name: 'echo',
    cacheKey: (p) => p.stop ?? '',
    load: async (p) => {
      loads++;
      return { ok: true, fetched_at: 0, ttl: 30, data: { stop: p.stop, routes: ['1', '2'] } };
    },
    select: (res, p) => ({ ...res, data: { ...res.data, routes: (res.data!.routes as string[]).filter((r) => !p.route || r === p.route) } }),
  };
  let seenKey = '';
  const bus: ServerAdapter = {
    name: 'bus',
    requires: ['DATA_GO_KR_KEY'],
    cacheKey: () => 'all',
    load: async (_p, ctx) => {
      seenKey = ctx.secrets.DATA_GO_KR_KEY ?? '';
      return ok(0);
    },
  };

  it('shares the cache across users and filters per request', async () => {
    const app = createApp({ corsOrigins: [], secrets: fakeSecrets({}), configs: fakeConfigs(), adapters: { echo } });
    const a = (await (await app.request('/adapters/echo?stop=100&route=1')).json()) as any;
    const b = (await (await app.request('/adapters/echo?stop=100&route=2')).json()) as any;
    expect(a.data.routes).toEqual(['1']);
    expect(b.data.routes).toEqual(['2']);
    expect(loads).toBe(1);
  });

  it('uses keys from the secret store and reports missing ones', async () => {
    const without = createApp({ corsOrigins: [], secrets: fakeSecrets({}), configs: fakeConfigs(), adapters: { bus } });
    const res = await without.request('/adapters/bus');
    expect(res.status).toBe(503);
    expect((await res.json() as any).error).toBe('MISSING_KEY:DATA_GO_KR_KEY');

    const withKey = createApp({ corsOrigins: [], secrets: fakeSecrets({ DATA_GO_KR_KEY: 'k-123' }), configs: fakeConfigs(), adapters: { bus } });
    expect((await withKey.request('/adapters/bus')).status).toBe(200);
    expect(seenKey).toBe('k-123');
    expect((await withKey.request('/adapters/nope')).status).toBe(404);
  });

  it('honors adapter on/off and ttl override from the admin console', async () => {
    const off = createApp({
      corsOrigins: [], secrets: fakeSecrets({}), adapters: { echo },
      configs: fakeConfigs({ adapters: { echo: { enabled: false, source: 'live', ttlOverride: null } } }),
    });
    expect((await (await off.request('/adapters/echo?stop=1')).json() as any).error).toBe('ADAPTER_DISABLED');
    const ttl = createApp({
      corsOrigins: [], secrets: fakeSecrets({}), adapters: { echo },
      configs: fakeConfigs({ adapters: { echo: { enabled: true, source: 'live', ttlOverride: 90 } } }),
    });
    expect((await (await ttl.request('/adapters/echo?stop=2')).json() as any).ttl).toBe(90);
  });

  it('serves public app config', async () => {
    const app = createApp({ corsOrigins: [], secrets: fakeSecrets({}), configs: fakeConfigs() });
    const cfg = (await (await app.request('/config')).json()) as any;
    expect(cfg.app).toMatchObject({ minAppVersion: '0.0.0' });
    expect(cfg.terms).toMatchObject({ version: '2026-12', required: ['terms', 'privacy', 'age14'] });
    expect(cfg.inquiry.categories.map((x: { id: string }) => x.id)).toEqual(['question', 'feature', 'bug']);
  });
});

describe('app tokens and templates', () => {
  it('signs and verifies access tokens, rejecting tampering and expiry', () => {
    const signer = new TokenSigner(randomBytes(32));
    const t = signer.sign({ sid: 's1', kid: 'k1', pid: 'p1', exp: 2000 });
    expect(signer.verify(t, 1000)).toMatchObject({ sid: 's1', kid: 'k1', pid: 'p1' });
    expect(signer.verify(t, 2000)).toBeNull();                       // 만료
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ sid: 's1', kid: 'OTHER', pid: 'p1', exp: 2000 })).toString('base64url');
    expect(signer.verify(`${forged}.${sig}`, 1000)).toBeNull();      // 내용 바꿔치기
    expect(signer.verify(`${body}.x${sig}`, 1000)).toBeNull();
    expect(new TokenSigner(randomBytes(32)).verify(t, 1000)).toBeNull(); // 다른 키
  });

  it('renders mail templates', () => {
    expect(renderText('코드 {{code}}, {{ minutes }}분 {{missing}}', { code: '123456', minutes: 10 })).toBe('코드 123456, 10분 ');
  });
});

describe('security', () => {
  const fakeConfigs = (limits: Partial<ConfigValue<'limits'>> = {}): ConfigReader => ({
    get: async (k) => (k === 'limits' ? { ...configDefault('limits'), ...limits } : configDefault(k)) as never,
  });
  const noSecrets: SecretReader = { get: async () => '' };

  it('rate limiter allows N per window, then tells when to retry', async () => {
    let t = 0;
    const rl = new RateLimiter(new MemoryKv(() => t));
    for (let i = 0; i < 3; i++) expect((await rl.take('k', 3, 60_000)).ok).toBe(true);
    const blocked = await rl.take('k', 3, 60_000);
    expect(blocked).toEqual({ ok: false, retryAfter: 60 });
    expect((await rl.take('other', 3, 60_000)).ok).toBe(true);
    t = 60_000;
    expect((await rl.take('k', 3, 60_000)).ok).toBe(true);
  });

  it('parses IP allowlists with CIDR', () => {
    const allow = parseAllowlist('10.0.0.0/8, 203.0.113.7, ::1')!;
    expect(allow('10.1.2.3')).toBe(true);
    expect(allow('11.0.0.1')).toBe(false);
    expect(allow('203.0.113.7')).toBe(true);
    expect(allow('203.0.113.8')).toBe(false);
    expect(allow('::1')).toBe(true);
    expect(parseAllowlist('  ')).toBeNull();
  });

  it('public server has no admin routes and sends security headers', async () => {
    const app = createApp({ corsOrigins: [], secrets: noSecrets, configs: fakeConfigs() });
    expect((await app.request('/admin/auth/me')).status).toBe(404);
    const res = await app.request('/health');
    expect(await res.json() as any).toEqual({ ok: true });   // 내부 통계 없음
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('rate-limits the public API per IP from the admin setting', async () => {
    const app = createApp({ corsOrigins: [], secrets: noSecrets, configs: fakeConfigs({ publicRequestsPerMinute: 10 }) });
    for (let i = 0; i < 10; i++) expect((await app.request('/health')).status).toBe(200);
    const res = await app.request('/health');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
  });

  it('rejects oversized bodies', async () => {
    const app = createApp({ corsOrigins: [], secrets: noSecrets, configs: fakeConfigs({ requestBodyMaxKb: 8 }), appApi: new Hono().post('/echo', (c) => c.json({ ok: true })) });
    const res = await app.request('/echo', { method: 'POST', body: 'x'.repeat(9 * 1024), headers: { 'content-type': 'text/plain', 'content-length': String(9 * 1024) } });
    expect(res.status).toBe(413);
  });

  it('admin server enforces the IP allowlist and never trusts X-Forwarded-For unless told to', async () => {
    const admin = new Hono().get('/ping', (c) => c.json({ ok: true }));
    const app = createAdminApp({ corsOrigins: [], allowedIps: '10.0.0.0/8', configs: fakeConfigs(), admin });
    const spoofed = { headers: { 'x-forwarded-for': '10.0.0.5' } };
    setTrustProxy(false);
    expect((await app.request('/admin/ping', spoofed)).status).toBe(403);   // 헤더 위조로 통과 불가
    setTrustProxy(true);
    const ok = await app.request('/admin/ping', spoofed);                     // 프록시 뒤라고 설정한 경우만
    expect(ok.status).toBe(200);
    expect(ok.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(ok.headers.get('cache-control')).toBe('no-store');
    setTrustProxy(false);
  });

  it('admin guard blocks an IP after repeated failures, logs it, and can unblock', async () => {
    let t = 0;
    const kv = new MemoryKv(() => t);
    const guard = new AdminGuard(kv);
    const events: SecurityEvent[] = [];
    const admin = new Hono().get('/ping', (c) => c.json({ ok: true })).get('/secret', (c) => c.json({ error: 'no' }, 401));
    const cfg: ConfigReader = {
      get: async (k) => (k === 'auth.admin' ? { ...configDefault('auth.admin'), suspiciousLimit: 5, suspiciousWindowMinutes: 10, banMinutes: 60 } : configDefault(k)) as never,
    };
    const app = createAdminApp({
      corsOrigins: [],
      allowedIps: '',
      configs: cfg,
      admin,
      guard: adminGuard({ guard, limiter: new RateLimiter(kv), configs: cfg, log: async (e) => void events.push(e) }),
    });
    setTrustProxy(true);
    const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } });
    for (let i = 0; i < 4; i++) expect((await app.request('/admin/secret', from('1.1.1.1'))).status).toBe(401);
    expect((await app.request('/admin/ping', from('1.1.1.1'))).status).toBe(200);   // 아직 차단 전
    expect((await app.request('/admin/nope', from('1.1.1.1'))).status).toBe(404);   // 5번째 실패 → 차단
    expect(events.map((e) => e.action)).toEqual(['security.ip_blocked']);
    const blocked = await app.request('/admin/ping', from('1.1.1.1'));
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ error: 'BLOCKED' });
    expect((await app.request('/admin/ping', from('2.2.2.2'))).status).toBe(200);   // 다른 IP는 그대로
    await guard.unblock('1.1.1.1');
    expect((await app.request('/admin/ping', from('1.1.1.1'))).status).toBe(200);
    t = 3_600_001;
    expect(await guard.blockedFor('1.1.1.1')).toBe(0);
    setTrustProxy(false);
  });

  it('admin guard limits requests per IP per minute', async () => {
    const kv = new MemoryKv(() => 0);
    const cfg: ConfigReader = {
      get: async (k) => (k === 'auth.admin' ? { ...configDefault('auth.admin'), requestsPerMinute: 30 } : configDefault(k)) as never,
    };
    const app = createAdminApp({
      corsOrigins: [],
      allowedIps: '',
      configs: cfg,
      admin: new Hono().get('/ping', (c) => c.json({ ok: true })),
      guard: adminGuard({ guard: new AdminGuard(kv), limiter: new RateLimiter(kv), configs: cfg, log: async () => {} }),
    });
    for (let i = 0; i < 30; i++) expect((await app.request('/admin/ping')).status).toBe(200);
    const res = await app.request('/admin/ping');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
  });

  it('does not leak query params (emails) into error logs', () => {
    const err = new Error("Failed query: select id from admins where email = $1\nparams: someone@example.com,1");
    err.name = 'DrizzleQueryError';
    const msg = safeErrorMessage(err);
    expect(msg).toContain('Failed query');
    expect(msg).not.toContain('someone@example.com');
  });
});

describe('kv store', () => {
  it('memory kv: nx, ttl, incr with expiry', async () => {
    let t = 0;
    const kv = new MemoryKv(() => t);
    expect(await kv.set('a', '1', { nx: true, pxMs: 1000 })).toBe(true);
    expect(await kv.set('a', '2', { nx: true })).toBe(false);
    expect(await kv.get('a')).toBe('1');
    expect(await kv.pttl('a')).toBe(1000);
    expect(await kv.incr('n', 500)).toBe(1);
    expect(await kv.incr('n', 500)).toBe(2);
    t = 1000;
    expect(await kv.get('a')).toBeNull();
    expect(await kv.incr('n', 500)).toBe(1);   // 만료 후 새로
    expect(await kv.pttl('missing')).toBe(-2);
  });

  it('cache waits for another server that holds the lock instead of calling upstream again', async () => {
    const kv = new MemoryKv();
    const a = new AdapterCache(kv);
    const b = new AdapterCache(kv);   // 같은 Redis를 쓰는 두 번째 서버
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const load = async () => {
      calls++;
      await gate;
      return ok(calls);
    };
    const pa = a.get('k', load);
    await new Promise((r) => setTimeout(r, 10));   // a가 잠금을 잡을 시간
    const pb = b.get('k', load);
    release();
    const [ra, rb] = await Promise.all([pa, pb]);
    expect(calls).toBe(1);
    expect(ra.data).toEqual({ n: 1 });
    expect(rb.data).toEqual({ n: 1 });
  });
});

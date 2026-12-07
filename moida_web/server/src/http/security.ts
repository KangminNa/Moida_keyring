// HTTP 보안 공통: 클라이언트 IP, IP 허용 목록, 요청 수 제한, 보안 헤더, 오류 응답.

import type { Context, MiddlewareHandler } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import { MemoryKv, type Kv } from '../infra/kv';

// ---- 클라이언트 IP ----
// X-Forwarded-For는 누구나 써서 보낼 수 있으므로 기본은 실제 접속 주소(소켓)를 쓴다.
// 리버스 프록시(nginx 등) 뒤에 둘 때만 TRUST_PROXY=true로 헤더를 믿는다.

let trustProxy = false;
export const setTrustProxy = (v: boolean) => (trustProxy = v);

export function clientIp(c: Context): string {
  if (trustProxy) {
    const fwd = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || c.req.header('x-real-ip');
    if (fwd) return normalizeIp(fwd);
  }
  try {
    return normalizeIp(getConnInfo(c).remote.address ?? '');
  } catch {
    return '';   // 테스트(app.request) 등 소켓 정보가 없는 경우
  }
}

/** 기록용 브라우저 정보 (길이 제한) */
export const userAgent = (c: Context) => (c.req.header('user-agent') ?? '').slice(0, 200);

/** ::ffff:127.0.0.1 → 127.0.0.1 */
export const normalizeIp = (ip: string) => ip.replace(/^::ffff:/, '');

// ---- IP 허용 목록 ----

/** "127.0.0.1, 10.0.0.0/8, ::1" → 검사 함수. 빈 목록이면 모두 허용 */
export function parseAllowlist(spec: string): ((ip: string) => boolean) | null {
  const rules = spec.split(',').map((s) => s.trim()).filter(Boolean);
  if (rules.length === 0) return null;
  const matchers = rules.map((r) => {
    const [base, bits] = r.split('/');
    if (bits === undefined || base.includes(':')) return (ip: string) => ip === base;   // 단일 주소 (IPv6는 단일만)
    const n = Number(bits);
    const toInt = (ip: string) => ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
    const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
    const net = toInt(base) & mask;
    return (ip: string) => /^\d+\.\d+\.\d+\.\d+$/.test(ip) && (toInt(ip) & mask) === net;
  });
  return (ip: string) => matchers.some((m) => m(ip));
}

export function ipAllowlist(spec: string): MiddlewareHandler {
  const allowed = parseAllowlist(spec);
  return async (c, next) => {
    if (allowed && !allowed(clientIp(c))) return c.json({ error: 'FORBIDDEN' }, 403);
    await next();
  };
}

// ---- 요청 수 제한 (고정 창) ----
// 저장소는 Kv: Redis면 서버 여러 대가 함께 센다, 없으면 서버 메모리.

export class RateLimiter {
  constructor(private readonly kv: Kv = new MemoryKv()) {}

  /** limit회/windowMs. 넘으면 남은 초를 돌려준다 */
  async take(key: string, limit: number, windowMs: number): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
    const n = await this.kv.incr(`rl:${key}`, windowMs);
    if (n <= limit) return { ok: true };
    const left = await this.kv.pttl(`rl:${key}`);
    return { ok: false, retryAfter: Math.max(1, Math.ceil((left > 0 ? left : windowMs) / 1000)) };
  }
}

/**
 * 분당 요청 수 제한. 기본은 IP별, keyOf로 다른 기준(키링 id 등)을 줄 수 있다.
 * 한도는 요청마다 읽는다 (관리자 설정이 바로 반영되도록)
 */
export function rateLimit(limiter: RateLimiter, bucket: string, perMinute: () => Promise<number>, keyOf: (c: Context) => string = clientIp): MiddlewareHandler {
  return async (c, next) => {
    const r = await limiter.take(`${bucket}:${keyOf(c)}`, await perMinute(), 60_000);
    if (!r.ok) {
      c.header('Retry-After', String(r.retryAfter));
      return c.json({ error: 'TOO_MANY_REQUESTS', retryAfter: r.retryAfter }, 429);
    }
    await next();
  };
}

// ---- 오류 응답: 내부 내용(쿼리 값·스택)을 밖으로 내보내지 않고, 로그에도 개인정보를 남기지 않는다 ----

export function safeErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  // DrizzleQueryError의 message는 "Failed query: ...\nparams: 이메일,..." → 첫 줄(쿼리)만
  const first = err.message.split('\n')[0];
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  return `${err.name}: ${first}${cause?.code ? ` (cause: ${cause.code})` : ''}`;
}

export function onError(err: Error, c: Context) {
  console.error(`[error] ${c.req.method} ${c.req.path} — ${safeErrorMessage(err)}`);
  return c.json({ error: 'INTERNAL_ERROR' }, 500);
}

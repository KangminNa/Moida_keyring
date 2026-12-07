// 관리자 API 보호: 이상 접근 IP 자동 차단 + IP당 요청 수 제한 + 보안 이벤트 기록.
//
// - 실패 응답(401·403·404·429)이 정해진 시간 안에 일정 횟수 쌓인 IP는 일정 시간 통째로 막는다.
//   (비밀번호 맞히기, 토큰 바꿔 가며 찌르기, 경로 훑기 같은 접근이 여기에 걸린다)
// - 로그인 실패 잠금(같은 이메일·같은 IP)은 admin/auth.ts의 LoginThrottle이 따로 한다.
// - 저장소는 Kv: Redis면 서버를 다시 시작해도 차단이 유지된다.
// - 차단 해제: 시간이 지나면 풀린다. 급하면 npm run admin:unblock -- <IP> (server/scripts/unblock-ip.ts)

import type { Context, MiddlewareHandler } from 'hono';
import type { DB } from '../db/client';
import { adminAuditLogs } from '../db/schema';
import type { Kv } from '../infra/kv';
import { clientIp, type RateLimiter } from '../http/security';
import type { ConfigReader } from '../settings/configs';

export interface GuardPolicy {
  suspiciousLimit: number;
  windowMs: number;
  banMs: number;
}

/** 보안 이벤트 한 건. 감사 로그(관리자 화면 > 감사 로그)와 서버 로그에 남긴다 */
export interface SecurityEvent {
  action: string;          // auth.login_failed, auth.locked, security.ip_blocked, ...
  ip: string;
  email?: string;          // 로그인 시도에 쓴 이메일 (관리자 계정 이메일)
  adminId?: string;
  detail?: Record<string, unknown>;
}
export type SecurityLog = (e: SecurityEvent) => Promise<void>;

/** 감사 로그 테이블 + 서버 로그(docker logs)에 남긴다. 기록이 실패해도 요청은 계속 처리한다 */
export function securityLogger(db: DB, log: (msg: string) => void = console.warn): SecurityLog {
  return async (e) => {
    log(`[security] ${e.action} ip=${e.ip || '-'}${e.email ? ` email=${e.email}` : ''}${e.detail ? ` ${JSON.stringify(e.detail)}` : ''}`);
    try {
      await db.insert(adminAuditLogs).values({
        adminId: e.adminId ?? null,
        adminEmail: e.email ?? null,
        action: e.action,
        detail: e.detail ?? {},
        ip: e.ip || null,
      });
    } catch (err) {
      log(`[security] 감사 로그 기록 실패: ${(err as Error).message}`);
    }
  };
}

const SUSPICIOUS = new Set([401, 403, 404, 429]);

export class AdminGuard {
  constructor(private readonly kv: Kv) {}

  /** 막혀 있으면 남은 초, 아니면 0 */
  async blockedFor(ip: string): Promise<number> {
    const ms = await this.kv.pttl(`ban:${ip}`);
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  }

  /** 실패 응답 1회. 이번에 차단됐으면 true */
  async suspicious(ip: string, p: GuardPolicy): Promise<boolean> {
    const n = await this.kv.incr(`sus:${ip}`, p.windowMs);
    if (n < p.suspiciousLimit) return false;
    await this.kv.set(`ban:${ip}`, '1', { pxMs: p.banMs });
    await this.kv.del(`sus:${ip}`);
    return true;
  }

  /** 차단·실패 횟수·로그인 잠금(IP 기준)을 모두 푼다 */
  async unblock(ip: string) {
    for (const k of [`ban:${ip}`, `sus:${ip}`, `lock:ip:${ip}`, `fail:ip:${ip}`, `lock:setup:${ip}`, `fail:setup:${ip}`]) await this.kv.del(k);
  }
}

export async function guardPolicy(configs: ConfigReader): Promise<GuardPolicy & { requestsPerMinute: number }> {
  const a = await configs.get('auth.admin');
  return {
    suspiciousLimit: a.suspiciousLimit,
    windowMs: a.suspiciousWindowMinutes * 60_000,
    banMs: a.banMinutes * 60_000,
    requestsPerMinute: a.requestsPerMinute,
  };
}

/**
 * 관리자 서버의 모든 요청 앞에서:
 *  1) 차단된 IP → 403 BLOCKED (더 세지 않는다)
 *  2) IP당 분당 요청 수 초과 → 429
 *  3) 응답이 실패(401·403·404·429)면 세고, 한도를 넘으면 IP 차단 + 기록
 */
export function adminGuard(deps: { guard: AdminGuard; limiter: RateLimiter; configs: ConfigReader; log: SecurityLog }): MiddlewareHandler {
  const { guard, limiter, configs, log } = deps;
  return async (c: Context, next) => {
    if (c.req.method === 'OPTIONS') return next();   // CORS 사전 요청은 세지 않는다
    const ip = clientIp(c);
    const blocked = await guard.blockedFor(ip);
    if (blocked) {
      c.header('Retry-After', String(blocked));
      return c.json({ error: 'BLOCKED', message: `비정상적인 접근으로 차단되었습니다. ${Math.ceil(blocked / 60)}분 후 다시 시도하세요.`, retryAfter: blocked }, 403);
    }
    const p = await guardPolicy(configs);

    const r = await limiter.take(`adm:${ip}`, p.requestsPerMinute, 60_000);
    if (!r.ok) {
      c.header('Retry-After', String(r.retryAfter));
      c.res = c.json({ error: 'TOO_MANY_REQUESTS', retryAfter: r.retryAfter }, 429);
    } else {
      await next();
    }

    if (SUSPICIOUS.has(c.res.status) && (await guard.suspicious(ip, p))) {
      await log({
        action: 'security.ip_blocked',
        ip,
        detail: { minutes: p.banMs / 60_000, reason: `${p.windowMs / 60_000}분 안에 실패 응답 ${p.suspiciousLimit}회`, lastPath: c.req.path, lastStatus: c.res.status },
      });
    }
  };
}

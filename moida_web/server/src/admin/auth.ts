// 관리자 인증: 이메일 + 비밀번호 (OTP 없음 — 2026-12-05 결정).
// 세션 토큰은 Bearer로 주고받고, DB에는 해시만 저장한다. 8시간 유효.

import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { DB } from '../db/client';
import { adminSessions, admins } from '../db/schema';
import { writeAudit } from './audit';
import { newToken, passwordProblem, sha256, verifyPassword } from '../lib/crypto';
import type { ConfigReader } from '../settings/configs';
import { MemoryKv, type Kv } from '../infra/kv';
import type { SecurityLog } from './guard';

export type AdminRole = 'owner' | 'operator' | 'viewer';
export const ADMIN_ROLES: AdminRole[] = ['owner', 'operator', 'viewer'];

export interface AdminPrincipal {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  sessionId: string;
}

export type AdminEnv = { Variables: { admin: AdminPrincipal } };

import { clientIp } from '../http/security';
import { apiError } from '../http/respond';

// ---- 로그인 실패 잠금: 같은 이메일 또는 같은 IP에서 N회 실패 → M분 (설정 auth.admin) ----

export interface LockPolicy {
  maxFails: number;
  lockMs: number;
}

/** 저장소는 Kv: Redis면 서버 여러 대·재시작에도 유지 */
export class LoginThrottle {
  constructor(private readonly kv: Kv = new MemoryKv()) {}

  /** 잠겨 있으면 남은 초, 아니면 0 */
  async lockedFor(keys: string[]): Promise<number> {
    let max = 0;
    for (const k of keys) {
      const ms = await this.kv.pttl(`lock:${k}`);
      if (ms > 0) max = Math.max(max, Math.ceil(ms / 1000));
    }
    return max;
  }

  /** 실패 1회. 잠금 시간 안에 maxFails번 쌓이면 잠근다. 이번에 잠긴 키를 돌려준다 */
  async fail(keys: string[], policy: LockPolicy): Promise<string[]> {
    const lockedNow: string[] = [];
    for (const k of keys) {
      const n = await this.kv.incr(`fail:${k}`, policy.lockMs);
      if (n >= policy.maxFails) {
        await this.kv.set(`lock:${k}`, '1', { pxMs: policy.lockMs });
        await this.kv.del(`fail:${k}`);
        lockedNow.push(k);
      }
    }
    return lockedNow;
  }

  async reset(keys: string[]) {
    for (const k of keys) {
      await this.kv.del(`fail:${k}`);
      await this.kv.del(`lock:${k}`);
    }
  }
}

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; admin: Omit<AdminPrincipal, 'sessionId'> }
  | { ok: false; status: 401 | 403 | 429; error: string };

export async function lockPolicy(configs: ConfigReader): Promise<LockPolicy> {
  const a = await configs.get('auth.admin');
  return { maxFails: a.maxFails, lockMs: a.lockMinutes * 60_000 };
}

/**
 * 관리자 이메일·비밀번호 확인 (잠금·실패 기록 포함). 관리자 로그인과 앱 테스트 게이트(app-api/gate.ts)가 함께 쓴다.
 * via: 기록에 남길 입구 (admin = 관리자 화면, gate = 앱 테스트 게이트)
 */
export async function checkAdminPassword(
  db: DB,
  throttle: LoginThrottle,
  configs: ConfigReader,
  input: { email: string; password: string; ip: string; userAgent: string },
  log: SecurityLog = async () => {},
  via: 'admin' | 'gate' = 'admin',
): Promise<{ ok: true; admin: typeof admins.$inferSelect } | { ok: false; status: 401 | 403 | 429; error: string }> {
  const email = input.email.trim().toLowerCase();
  const keys = [`e:${email}`, `ip:${input.ip}`];
  const ua = input.userAgent;
  const locked = await throttle.lockedFor(keys);
  if (locked) {
    await log({ action: 'auth.login_blocked', ip: input.ip, email, detail: { via, secondsLeft: locked, userAgent: ua } });
    return { ok: false, status: 429, error: `로그인 시도가 너무 많습니다. ${Math.ceil(locked / 60)}분 후 다시 시도하세요.` };
  }

  const [a] = await db.select().from(admins).where(eq(admins.email, email)).limit(1);
  const valid = a ? await verifyPassword(input.password, a.passwordHash) : false;
  if (!a || !valid) {
    const policy = await lockPolicy(configs);
    const lockedNow = await throttle.fail(keys, policy);
    // 없는 계정인지 비밀번호가 틀렸는지는 응답에서는 숨기고 기록에만 남긴다
    await log({ action: 'auth.login_failed', ip: input.ip, email, adminId: a?.id, detail: { via, reason: a ? 'bad_password' : 'no_account', userAgent: ua } });
    if (lockedNow.length) {
      await log({
        action: 'auth.locked',
        ip: input.ip,
        email,
        adminId: a?.id,
        detail: { via, by: lockedNow.map((k) => (k.startsWith('ip:') ? 'ip' : 'email')), minutes: policy.lockMs / 60_000, afterFails: policy.maxFails },
      });
    }
    return { ok: false, status: 401, error: '이메일 또는 비밀번호가 맞지 않습니다.' };
  }
  if (a.status !== 'active') {
    await log({ action: 'auth.login_disabled', ip: input.ip, email, adminId: a.id, detail: { via, userAgent: ua } });
    return { ok: false, status: 403, error: '비활성화된 계정입니다.' };
  }
  await throttle.reset(keys);
  return { ok: true, admin: a };
}

export async function login(
  db: DB,
  throttle: LoginThrottle,
  configs: ConfigReader,
  input: { email: string; password: string; ip: string; userAgent: string },
  log: SecurityLog = async () => {},
): Promise<LoginResult> {
  const checked = await checkAdminPassword(db, throttle, configs, input, log, 'admin');
  if (!checked.ok) return checked;
  const a = checked.admin;

  const token = newToken();
  const expiresAt = new Date(Date.now() + (await configs.get('auth.admin')).sessionHours * 3_600_000);
  await db.insert(adminSessions).values({ adminId: a.id, tokenHash: sha256(token), expiresAt, ip: input.ip, userAgent: input.userAgent });
  await db.update(admins).set({ lastLoginAt: new Date() }).where(eq(admins.id, a.id));
  await writeAudit(db, { action: 'auth.login', adminId: a.id, adminEmail: a.email, ip: input.ip, detail: { userAgent: input.userAgent } });
  return { ok: true, token, expiresAt, admin: { id: a.id, email: a.email, name: a.name, role: a.role as AdminRole } };
}

/** Authorization: Bearer <token> → c.var.admin */
export function adminAuth(db: DB): MiddlewareHandler<AdminEnv> {
  return async (c, next) => {
    const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return apiError(c, 401, '로그인이 필요합니다.');
    const [row] = await db
      .select({ sessionId: adminSessions.id, id: admins.id, email: admins.email, name: admins.name, role: admins.role, status: admins.status })
      .from(adminSessions)
      .innerJoin(admins, eq(admins.id, adminSessions.adminId))
      .where(and(eq(adminSessions.tokenHash, sha256(token)), isNull(adminSessions.revokedAt), gt(adminSessions.expiresAt, new Date())))
      .limit(1);
    if (!row || row.status !== 'active') return apiError(c, 401, '로그인이 만료되었습니다.');
    c.set('admin', { id: row.id, email: row.email, name: row.name, role: row.role as AdminRole, sessionId: row.sessionId });
    await next();
  };
}

/** 역할 제한. viewer는 조회만, operator는 운영 변경, owner는 비밀값·관리자·감사 로그까지 */
export function requireRole(...roles: AdminRole[]): MiddlewareHandler<AdminEnv> {
  return async (c, next) => {
    if (!roles.includes(c.var.admin.role)) return apiError(c, 403, '권한이 없습니다.');
    await next();
  };
}

/** 감사 로그 기록 */
export async function audit(
  db: DB,
  c: Context<AdminEnv>,
  action: string,
  target?: { type: string; id: string | number },
  detail: Record<string, unknown> = {},
) {
  const a = c.var.admin;
  await writeAudit(db, { action, adminId: a.id, adminEmail: a.email, target, detail, ip: clientIp(c) });
}

/** 관리자의 살아 있는 세션을 끊는다. except = 지금 쓰는 세션은 남긴다 (비밀번호 변경). 끊은 수를 돌려준다 */
export async function revokeAdminSessions(db: DB, adminId: string, opts: { except?: string } = {}): Promise<number> {
  const rows = await db
    .update(adminSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(adminSessions.adminId, adminId), isNull(adminSessions.revokedAt), opts.except ? ne(adminSessions.id, opts.except) : undefined))
    .returning({ id: adminSessions.id });
  return rows.length;
}

/** 관리자 비밀번호 규칙 확인 (최소 길이는 관리자 설정). 문제가 없으면 null */
export async function adminPasswordProblem(configs: ConfigReader, password: string): Promise<string | null> {
  return passwordProblem(password, (await configs.get('auth.admin')).passwordMinLength);
}

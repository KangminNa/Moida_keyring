// ⚠ 임시: 앱 테스트 게이트 — 출시 전에 지운다.
//
// 앱 API 전체를 "관리자 계정으로 로그인한 폰"만 쓸 수 있게 막는다.
// 출시 전 테스트 기간에 아무나 키링 등록·인증 메일 발송·API 키(어댑터) 호출을 하지 못하게 하기 위해서다.
//
// - 켜기/끄기: 환경 변수 APP_GATE=admin | off (운영 docker-compose 기본 admin, 개발 기본 off)
// - 앱은 처음에 GET /gate/status로 확인하고, 필요하면 관리자 로그인 화면(front/src/ui/GateScreen.tsx)을 띄운다
// - 로그인하면 게이트 토큰을 받고, 이후 모든 요청에 X-Moida-Gate 헤더로 보낸다
// - 토큰이 없거나 틀리면 401 + 응답 헤더 X-Moida-Gate: required → 앱이 로그인 화면으로 돌아간다
// - 로그인 실패 잠금·실패 기록은 관리자 로그인과 같다 (admin/auth.ts checkAdminPassword)
//
// 지우는 법: 이 파일, front/src/ui/GateScreen.tsx, front/src/core/server/gate.ts를 지우고
//           "APP_GATE" · "gate"로 검색되는 연결 부분(app.ts, index.ts, env.ts, main.tsx, api.ts)을 걷어 낸다.

import { Hono, type MiddlewareHandler } from 'hono';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { admins } from '../db/schema';
import { writeAudit } from '../admin/audit';
import type { Kv } from '../infra/kv';
import { newToken, sha256 } from '../lib/crypto';
import { checkAdminPassword, type LoginThrottle } from '../admin/auth';
import type { SecurityLog } from '../admin/guard';
import { clientIp, userAgent } from '../http/security';
import type { ConfigReader } from '../settings/configs';
import { apiError } from '../http/respond';

import { GATE_HEADER } from '@moida/shared';
export { GATE_HEADER };
const TTL_MS = 7 * 24 * 60 * 60 * 1000;   // 7일

/** 게이트 없이 열어 두는 경로 */
const OPEN = new Set(['/health', '/gate/status', '/gate/login', '/gate/logout']);

export class AppGate {
  constructor(
    private readonly db: DB,
    private readonly kv: Kv,
  ) {}

  async issue(adminId: string): Promise<string> {
    const token = newToken();
    await this.kv.set(`gate:${sha256(token)}`, adminId, { pxMs: TTL_MS });
    return token;
  }

  /** 유효하면 관리자 id. 그 관리자가 비활성화됐으면 무효 */
  async check(token: string | undefined): Promise<string | null> {
    if (!token) return null;
    const adminId = await this.kv.get(`gate:${sha256(token)}`);
    if (!adminId) return null;
    const [a] = await this.db.select({ status: admins.status }).from(admins).where(eq(admins.id, adminId)).limit(1);
    return a?.status === 'active' ? adminId : null;
  }

  async revoke(token: string | undefined) {
    if (token) await this.kv.del(`gate:${sha256(token)}`);
  }
}

/** 앱 API 앞에서: 게이트 토큰이 없으면 401 */
export function gateMiddleware(gate: AppGate): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === 'OPTIONS' || OPEN.has(c.req.path)) return next();
    if (await gate.check(c.req.header(GATE_HEADER))) return next();
    c.header(GATE_HEADER, 'required');
    return apiError(c, 401, '테스트 기간에는 관리자 계정으로 로그인해야 합니다.', 'GATE_REQUIRED');
  };
}

export function gateRoutes(deps: { db: DB; gate: AppGate; throttle: LoginThrottle; configs: ConfigReader; log: SecurityLog; enabled: boolean }) {
  const { db, gate, throttle, configs, log, enabled } = deps;
  const r = new Hono();

  r.get('/status', async (c) => {
    if (!enabled) return c.json({ required: false, ok: true });
    return c.json({ required: true, ok: !!(await gate.check(c.req.header(GATE_HEADER))) });
  });

  r.post('/login', async (c) => {
    if (!enabled) return c.json({ error: 'GATE_OFF' }, 400);
    const b = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(await c.req.json().catch(() => undefined));
    if (!b.success) return apiError(c, 400, '이메일과 비밀번호를 입력하세요.');
    const ip = clientIp(c);
    const ua = userAgent(c);
    const res = await checkAdminPassword(db, throttle, configs, { ...b.data, ip, userAgent: ua }, log, 'gate');
    if (!res.ok) return apiError(c, res.status, res.error);
    const token = await gate.issue(res.admin.id);
    await writeAudit(db, { action: 'gate.login', adminId: res.admin.id, adminEmail: res.admin.email, ip, detail: { userAgent: ua } });
    return c.json({ token, expiresInDays: TTL_MS / 86_400_000 });
  });

  r.post('/logout', async (c) => {
    await gate.revoke(c.req.header(GATE_HEADER));
    return c.json({ ok: true });
  });

  return r;
}

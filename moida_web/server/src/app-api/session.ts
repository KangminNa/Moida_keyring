// 앱 세션 = (키링, 폰). 키링당 살아 있는 세션은 1개 (docs/APP_DESIGN.md §3, D8).
// access token: 서명 토큰(짧게), refresh token: 무작위(DB에는 해시만, 쓸 때마다 교체).

import { and, eq, isNull } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import type { DB } from '../db/client';
import { keyringSessions, keyrings, phones } from '../db/schema';
import { newToken, sha256 } from '../lib/crypto';
import type { TokenSigner } from '../lib/token';
import type { ConfigReader } from '../settings/configs';

/** 트랜잭션 안에서도 쓰기 위해 db·tx 둘 다 받는다 */
type Tx = Parameters<Parameters<DB['transaction']>[0]>[0] | DB;

export interface AppPrincipal {
  sessionId: string;
  keyringId: string;
  phoneId: string;
}

export type AppEnv = { Variables: { app: AppPrincipal } };

export interface IssuedTokens {
  accessToken: string;
  accessExpiresAt: number;     // epoch 초
  refreshToken: string;
  refreshExpiresAt: number;
}

async function ttl(configs: ConfigReader) {
  const a = await configs.get('auth.app');
  return { accessSec: a.accessTokenMinutes * 60, refreshSec: a.refreshTokenDays * 86400 };
}

function access(signer: TokenSigner, p: { sid: string; kid: string; pid: string }, accessSec: number) {
  const exp = Math.floor(Date.now() / 1000) + accessSec;
  return { accessToken: signer.sign({ ...p, exp }), accessExpiresAt: exp };
}

/** 키링의 살아 있는 세션을 모두 끊고 새 세션을 만든다 (키링당 1개). 끊은 세션의 폰 id 목록을 돌려준다 */
export async function openSession(
  tx: Tx,
  signer: TokenSigner,
  configs: ConfigReader,
  keyringId: string,
  phoneId: string,
): Promise<{ tokens: IssuedTokens; replacedPhones: string[] }> {
  const { accessSec, refreshSec } = await ttl(configs);
  const revoked = await tx
    .update(keyringSessions)
    .set({ revokedAt: new Date(), revokeReason: 'replaced' })
    .where(and(eq(keyringSessions.keyringId, keyringId), isNull(keyringSessions.revokedAt)))
    .returning({ phoneId: keyringSessions.phoneId });
  const refreshToken = newToken();
  const refreshExp = Math.floor(Date.now() / 1000) + refreshSec;
  const [s] = await tx
    .insert(keyringSessions)
    .values({ keyringId, phoneId, refreshTokenHash: sha256(refreshToken), expiresAt: new Date(refreshExp * 1000), lastUsedAt: new Date() })
    .returning({ id: keyringSessions.id });
  return {
    tokens: { ...access(signer, { sid: s.id, kid: keyringId, pid: phoneId }, accessSec), refreshToken, refreshExpiresAt: refreshExp },
    replacedPhones: revoked.map((r) => r.phoneId).filter((p) => p !== phoneId),
  };
}

export type RefreshResult =
  | { ok: true; tokens: IssuedTokens; keyringId: string }
  | { ok: false; status: 401 | 403; error: string };

/** refresh token 교체. 이미 교체된 토큰이 다시 오면 탈취로 보고 그 세션을 끊는다 */
export async function refreshSession(db: DB, signer: TokenSigner, configs: ConfigReader, refreshToken: string): Promise<RefreshResult> {
  const hash = sha256(refreshToken);
  const [s] = await db.select().from(keyringSessions).where(eq(keyringSessions.refreshTokenHash, hash)).limit(1);
  if (!s) {
    const [reused] = await db
      .select({ id: keyringSessions.id })
      .from(keyringSessions)
      .where(and(eq(keyringSessions.previousRefreshHash, hash), isNull(keyringSessions.revokedAt)))
      .limit(1);
    if (reused) {
      await db.update(keyringSessions).set({ revokedAt: new Date(), revokeReason: 'reuse' }).where(eq(keyringSessions.id, reused.id));
    }
    return { ok: false, status: 401, error: 'SESSION_INVALID' };
  }
  if (s.revokedAt) return { ok: false, status: 401, error: s.revokeReason === 'replaced' ? 'SESSION_REPLACED' : 'SESSION_REVOKED' };
  if (s.expiresAt.getTime() <= Date.now()) return { ok: false, status: 401, error: 'SESSION_EXPIRED' };
  const [k] = await db.select({ status: keyrings.status }).from(keyrings).where(eq(keyrings.id, s.keyringId)).limit(1);
  if (!k) return { ok: false, status: 401, error: 'SESSION_INVALID' };
  if (k.status !== 'active') return { ok: false, status: 403, error: 'KEYRING_SUSPENDED' };

  const { accessSec, refreshSec } = await ttl(configs);
  const next = newToken();
  const refreshExp = Math.floor(Date.now() / 1000) + refreshSec;
  const now = new Date();
  await db
    .update(keyringSessions)
    .set({ refreshTokenHash: sha256(next), previousRefreshHash: hash, rotatedAt: now, lastUsedAt: now, expiresAt: new Date(refreshExp * 1000) })
    .where(eq(keyringSessions.id, s.id));
  await db.update(keyrings).set({ lastSeenAt: now }).where(eq(keyrings.id, s.keyringId));
  await db.update(phones).set({ lastSeenAt: now }).where(eq(phones.id, s.phoneId));
  return {
    ok: true,
    keyringId: s.keyringId,
    tokens: { ...access(signer, { sid: s.id, kid: s.keyringId, pid: s.phoneId }, accessSec), refreshToken: next, refreshExpiresAt: refreshExp },
  };
}

export type AuthResult =
  | { ok: true; principal: AppPrincipal }
  | { ok: false; status: 401 | 403; error: 'NO_TOKEN' | 'TOKEN_INVALID' | 'SESSION_INVALID' | 'SESSION_REPLACED' | 'SESSION_REVOKED' | 'KEYRING_SUSPENDED' };

/** access token 서명·만료 + 세션이 살아 있는지 + 키링 정지 여부 */
export async function authenticate(db: DB, signer: TokenSigner, authorization: string | undefined): Promise<AuthResult> {
  const token = authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return { ok: false, status: 401, error: 'NO_TOKEN' };
  const p = signer.verify(token);
  if (!p) return { ok: false, status: 401, error: 'TOKEN_INVALID' };
  const [row] = await db
    .select({ revokedAt: keyringSessions.revokedAt, revokeReason: keyringSessions.revokeReason, status: keyrings.status })
    .from(keyringSessions)
    .innerJoin(keyrings, eq(keyrings.id, keyringSessions.keyringId))
    .where(eq(keyringSessions.id, p.sid))
    .limit(1);
  if (!row) return { ok: false, status: 401, error: 'SESSION_INVALID' };
  if (row.revokedAt) return { ok: false, status: 401, error: row.revokeReason === 'replaced' ? 'SESSION_REPLACED' : 'SESSION_REVOKED' };
  if (row.status !== 'active') return { ok: false, status: 403, error: 'KEYRING_SUSPENDED' };
  return { ok: true, principal: { sessionId: p.sid, keyringId: p.kid, phoneId: p.pid } };
}

/**
 * Authorization: Bearer <access token> → c.var.app
 * 서명·만료 확인 후 세션이 살아 있는지 DB로 확인 (다른 폰이 이어받았으면 즉시 SESSION_REPLACED).
 */
export function appAuth(db: DB, signer: TokenSigner): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const r = await authenticate(db, signer, c.req.header('authorization'));
    if (!r.ok) return c.json({ error: r.error === 'NO_TOKEN' ? 'TOKEN_INVALID' : r.error }, r.status);
    c.set('app', r.principal);
    await next();
  };
}

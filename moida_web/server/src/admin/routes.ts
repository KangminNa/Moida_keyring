// /admin/* — 관리자 콘솔 API (docs/APP_DESIGN.md §5)
// 권한: viewer = 조회, operator = 운영 변경(키링·문의·설정·테스트 메일), owner = 비밀값·관리자 계정·감사 로그

import { Hono, type Context } from 'hono';
import { and, count, desc, eq, gte, ilike, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import {
  adminAuditLogs,
  adminSessions,
  admins,
  agreements,
  emailLogs,
  inquiries,
  inquiryMessages,
  installedFunctions,
  keyringSessions,
  keyrings,
  phones,
} from '../db/schema';
import { hashPassword, passwordProblem, verifyPassword } from '../lib/crypto';
import { resetKeyring } from '../domain/keyring';
import type { Kv } from '../infra/kv';
import { lastCleanup, runCleanupOnce } from '../jobs/cleanup';
import { noticeAdminRoutes } from '../notices/notices';
import { testSecret } from '../settings/secretTest';
import { renderMail } from '../mail/templates';
import type { Mailer } from '../mail/mailer';
import { CONFIG_DEFS, isConfigKey, validateConfig, type ConfigKey, type ConfigStore } from '../settings/configs';
import { isSecretName, type SecretStore } from '../settings/secrets';
import type { AdapterCache } from '../cache';
import { ADMIN_ROLES, LoginThrottle, adminAuth, audit, clientIp, lockPolicy, login, requireRole, type AdminEnv } from './auth';
import type { SetupGate } from './setup';
import type { AdminGuard, SecurityLog } from './guard';
import type { PushResult, PushService } from '../push/service';

export interface AdminDeps {
  db: DB;
  secrets: SecretStore;
  configs: ConfigStore;
  mailer: Mailer;
  cache: AdapterCache;
  setup: SetupGate;
  /** 서버에 있는 어댑터 이름 (환경설정 > 어댑터 화면용) */
  adapterNames: string[];
  /** 로그인 실패 횟수 저장소 (Redis 또는 메모리) */
  throttle: LoginThrottle;
  /** 대시보드 표시용: 캐시·요청 제한 저장소 상태 */
  kvStatus: () => { backend: 'redis' | 'memory'; healthy: boolean };
  /** 정리 작업 잠금·결과 저장 */
  kv: Kv;
  /** FCM 푸시 */
  push: PushService;
  /** 보안 이벤트 기록 (로그인 실패·잠금·차단). 없으면 기록하지 않는다 */
  securityLog?: SecurityLog;
  /** IP 차단 해제용 */
  guard?: AdminGuard;
}

const OPERATORS = ['owner', 'operator'] as const;

/** 요청 본문 검증. 실패하면 400 응답을 돌려준다 */
async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  const raw = await c.req.json().catch(() => undefined);
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  return c.json({ error: r.error.issues.map((i) => `${i.path.join('.') || '(본문)'}: ${i.message}`).join(', ') }, 400);
}

function paging(c: Context) {
  const page = Math.max(1, Number(c.req.query('page')) || 1);
  const size = Math.min(100, Math.max(1, Number(c.req.query('size')) || 20));
  return { page, size, offset: (page - 1) * size };
}

/** so***@example.com */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [user, domain] = email.split('@');
  if (!domain) return '***';
  return `${user.slice(0, 2)}${'*'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}

const DAY = 24 * 60 * 60 * 1000;

export function adminRoutes(deps: AdminDeps) {
  const { db, secrets, configs, mailer, cache, setup, adapterNames, throttle, kvStatus, kv, push } = deps;
  const securityLog: SecurityLog = deps.securityLog ?? (async () => {});
  const r = new Hono<AdminEnv>();

  // ---------------------------------------------------------------- 인증

  r.post('/auth/login', async (c) => {
    const b = await body(c, z.object({ email: z.string().email(), password: z.string().min(1) }));
    if (b instanceof Response) return b;
    const res = await login(db, throttle, configs, { ...b, ip: clientIp(c), userAgent: c.req.header('user-agent') ?? '' }, securityLog);
    if (!res.ok) return c.json({ error: res.error }, res.status);
    return c.json({ token: res.token, expiresAt: res.expiresAt, admin: res.admin });
  });

  // ---------------------------------------------------------------- 첫 관리자 설정 (로그인 전)

  r.get('/setup/status', async (c) => {
    const needsSetup = await setup.needsSetup();
    if (needsSetup) await setup.prepare();   // 서버 시작 뒤 DB가 비게 된 경우에도 코드를 만든다
    return c.json({ needsSetup });
  });

  r.post('/setup', async (c) => {
    const b = await body(
      c,
      z.object({ code: z.string().min(1), email: z.string().email(), name: z.string().trim().min(1).max(50), password: z.string() }),
    );
    if (b instanceof Response) return b;
    const ip = clientIp(c);
    const keys = [`setup:${ip}`];
    const locked = await throttle.lockedFor(keys);
    if (locked) return c.json({ error: `시도가 너무 많습니다. ${Math.ceil(locked / 60)}분 후 다시 시도하세요.` }, 429);
    if (!(await setup.needsSetup())) return c.json({ error: '이미 관리자가 있습니다. 로그인하세요.' }, 409);
    if (!(await setup.verify(b.code))) {
      await throttle.fail(keys, await lockPolicy(configs));
      await securityLog({ action: 'setup.code_failed', ip, email: b.email.trim().toLowerCase() });
      return c.json({ error: '설정 코드가 맞지 않습니다. 서버 로그에 찍힌 코드를 확인하세요.' }, 403);
    }
    const problem = passwordProblem(b.password, (await configs.get('auth.admin')).passwordMinLength);
    if (problem) return c.json({ error: problem }, 400);
    const created = await setup.createOwner({ email: b.email, name: b.name, password: b.password, ip });
    if (created === 'already') return c.json({ error: '이미 관리자가 있습니다. 로그인하세요.' }, 409);
    await throttle.reset(keys);
    // 만든 계정으로 바로 로그인
    const res = await login(db, throttle, configs, { email: b.email, password: b.password, ip, userAgent: c.req.header('user-agent') ?? '' });
    if (!res.ok) return c.json({ error: res.error }, res.status);
    return c.json({ token: res.token, expiresAt: res.expiresAt, admin: res.admin }, 201);
  });

  // 위의 로그인·설정을 뺀 나머지는 관리자 로그인 필요
  const OPEN = ['/auth/login', '/setup', '/setup/status'];
  r.use('*', async (c, next) => (OPEN.some((p) => c.req.path.endsWith(p)) ? next() : adminAuth(db)(c, next)));

  r.get('/auth/me', (c) => c.json({ admin: c.var.admin }));

  r.post('/auth/logout', async (c) => {
    await db.update(adminSessions).set({ revokedAt: new Date() }).where(eq(adminSessions.id, c.var.admin.sessionId));
    return c.json({ ok: true });
  });

  r.post('/auth/password', async (c) => {
    const b = await body(c, z.object({ current: z.string(), next: z.string() }));
    if (b instanceof Response) return b;
    const problem = passwordProblem(b.next, (await configs.get('auth.admin')).passwordMinLength);
    if (problem) return c.json({ error: problem }, 400);
    const [a] = await db.select().from(admins).where(eq(admins.id, c.var.admin.id)).limit(1);
    if (!a || !(await verifyPassword(b.current, a.passwordHash))) return c.json({ error: '현재 비밀번호가 맞지 않습니다.' }, 400);
    await db.update(admins).set({ passwordHash: await hashPassword(b.next) }).where(eq(admins.id, a.id));
    // 다른 세션은 모두 끊는다
    await db
      .update(adminSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(adminSessions.adminId, a.id), ne(adminSessions.id, c.var.admin.sessionId), isNull(adminSessions.revokedAt)));
    await audit(db, c, 'auth.password_change');
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- 보안 (owner)

  /** 차단된 IP 풀기 (이상 접근 차단·로그인 잠금). 차단 기록은 감사 로그에서 security.·auth.로 찾는다 */
  r.delete('/security/blocks/:ip', requireRole('owner'), async (c) => {
    if (!deps.guard) return c.json({ error: '차단 기능이 꺼져 있습니다.' }, 400);
    const ip = c.req.param('ip').trim();
    await deps.guard.unblock(ip);
    await audit(db, c, 'security.ip_unblocked', { type: 'ip', id: ip });
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- 대시보드

  r.get('/dashboard', async (c) => {
    const since7 = new Date(Date.now() - 7 * DAY);
    const since1 = new Date(Date.now() - DAY);
    const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
    const [keyringTotal, keyringNew7, keyringActive7, suspended, phoneTotal, openInquiries, mailFailed24h] = await Promise.all([
      n(db.select({ n: count() }).from(keyrings)),
      n(db.select({ n: count() }).from(keyrings).where(gte(keyrings.createdAt, since7))),
      n(db.select({ n: count() }).from(keyrings).where(gte(keyrings.lastSeenAt, since7))),
      n(db.select({ n: count() }).from(keyrings).where(eq(keyrings.status, 'suspended'))),
      n(db.select({ n: count() }).from(phones)),
      n(db.select({ n: count() }).from(inquiries).where(or(eq(inquiries.status, 'open'), eq(inquiries.status, 'in_progress')))),
      n(db.select({ n: count() }).from(emailLogs).where(and(eq(emailLogs.status, 'failed'), gte(emailLogs.createdAt, since1)))),
    ]);
    const secretList = await secrets.list();
    return c.json({
      keyrings: { total: keyringTotal, new7d: keyringNew7, active7d: keyringActive7, suspended },
      phones: { total: phoneTotal },
      inquiries: { open: openInquiries },
      mail: { failed24h: mailFailed24h },
      adapters: { cache: cache.getStats() },
      infra: { kv: kvStatus() },
      secrets: secretList.map((s) => ({ name: s.name, label: s.label, isSet: s.isSet })),
    });
  });

  // ---------------------------------------------------------------- 회원(키링)

  r.get('/keyrings', async (c) => {
    const { page, size, offset } = paging(c);
    const q = c.req.query('q')?.trim();
    const status = c.req.query('status');
    const conds: SQL[] = [];
    if (q) {
      const like = `%${q}%`;
      conds.push(or(ilike(keyrings.serial, like), ilike(keyrings.name, like), ilike(keyrings.email, like), sql`${keyrings.id}::text = ${q}`)!);
    }
    if (status === 'active' || status === 'suspended') conds.push(eq(keyrings.status, status));
    const where = conds.length ? and(...conds) : undefined;
    const [rows, [{ n }]] = await Promise.all([
      db.select().from(keyrings).where(where).orderBy(desc(keyrings.createdAt)).limit(size).offset(offset),
      db.select({ n: count() }).from(keyrings).where(where),
    ]);
    return c.json({
      total: n,
      page,
      size,
      items: rows.map((k) => ({
        id: k.id,
        serial: k.serial,
        name: k.name,
        email: maskEmail(k.email),
        emailVerified: !!k.emailVerifiedAt,
        status: k.status,
        fwVersion: k.fwVersion,
        createdAt: k.createdAt,
        lastSeenAt: k.lastSeenAt,
      })),
    });
  });

  r.get('/keyrings/:id', async (c) => {
    const id = c.req.param('id');
    const [k] = await db.select().from(keyrings).where(eq(keyrings.id, id)).limit(1);
    if (!k) return c.json({ error: '키링을 찾을 수 없습니다.' }, 404);
    const [sessions, installed, agreed, recentInquiries] = await Promise.all([
      db
        .select({
          id: keyringSessions.id,
          phoneId: keyringSessions.phoneId,
          platform: phones.platform,
          appVersion: phones.appVersion,
          hasPush: sql<boolean>`${phones.pushToken} is not null`,
          pushUpdatedAt: phones.pushUpdatedAt,
          createdAt: keyringSessions.createdAt,
          lastUsedAt: keyringSessions.lastUsedAt,
          revokedAt: keyringSessions.revokedAt,
          revokeReason: keyringSessions.revokeReason,
        })
        .from(keyringSessions)
        .innerJoin(phones, eq(phones.id, keyringSessions.phoneId))
        .where(eq(keyringSessions.keyringId, id))
        .orderBy(desc(keyringSessions.createdAt))
        .limit(10),
      db.select().from(installedFunctions).where(eq(installedFunctions.keyringId, id)).orderBy(installedFunctions.slot),
      db.select().from(agreements).where(eq(agreements.keyringId, id)).orderBy(desc(agreements.agreedAt)),
      db
        .select({ id: inquiries.id, category: inquiries.category, title: inquiries.title, status: inquiries.status, createdAt: inquiries.createdAt })
        .from(inquiries)
        .where(eq(inquiries.keyringId, id))
        .orderBy(desc(inquiries.createdAt))
        .limit(10),
    ]);
    return c.json({
      keyring: { ...k, claimSecretHash: undefined, email: maskEmail(k.email), emailVerified: !!k.emailVerifiedAt },
      sessions,
      installed,
      agreements: agreed,
      inquiries: recentInquiries,
    });
  });

  /** 이메일 원문 보기 — 감사 로그에 남는다 */
  r.get('/keyrings/:id/email', async (c) => {
    const id = c.req.param('id');
    const [k] = await db.select({ email: keyrings.email }).from(keyrings).where(eq(keyrings.id, id)).limit(1);
    if (!k) return c.json({ error: '키링을 찾을 수 없습니다.' }, 404);
    await audit(db, c, 'keyring.reveal_email', { type: 'keyring', id });
    return c.json({ email: k.email });
  });

  r.post('/keyrings/:id/suspend', requireRole(...OPERATORS), async (c) => {
    const id = c.req.param('id');
    const b = await body(c, z.object({ reason: z.string().min(1).max(500) }));
    if (b instanceof Response) return b;
    await db.update(keyrings).set({ status: 'suspended' }).where(eq(keyrings.id, id));
    await revokeKeyringSessions(db, id, 'admin');
    await audit(db, c, 'keyring.suspend', { type: 'keyring', id }, { reason: b.reason });
    return c.json({ ok: true });
  });

  r.post('/keyrings/:id/unsuspend', requireRole(...OPERATORS), async (c) => {
    const id = c.req.param('id');
    await db.update(keyrings).set({ status: 'active' }).where(eq(keyrings.id, id));
    await audit(db, c, 'keyring.unsuspend', { type: 'keyring', id });
    return c.json({ ok: true });
  });

  r.post('/keyrings/:id/revoke-sessions', requireRole(...OPERATORS), async (c) => {
    const id = c.req.param('id');
    const n = await revokeKeyringSessions(db, id, 'admin');
    await audit(db, c, 'keyring.revoke_sessions', { type: 'keyring', id }, { revoked: n });
    return c.json({ ok: true, revoked: n });
  });

  /**
   * 데이터 비우기: 설치 기능·인증 코드·이메일 삭제, 세션 끊기.
   * 키링 행·약관 동의 기록·문의는 남긴다 (법정·운영 보관, docs/SERVER_ERD.md §3)
   */
  r.delete('/keyrings/:id', requireRole(...OPERATORS), async (c) => {
    const id = c.req.param('id');
    const [k] = await db.select({ serial: keyrings.serial }).from(keyrings).where(eq(keyrings.id, id)).limit(1);
    if (!k) return c.json({ error: '키링을 찾을 수 없습니다.' }, 404);
    const res = await db.transaction((tx) => resetKeyring(tx, id, 'admin'));
    await audit(db, c, 'keyring.reset', { type: 'keyring', id }, { serial: k.serial, ...res });
    return c.json({ ok: true, ...res });
  });

  // ---------------------------------------------------------------- 문의

  r.get('/inquiries', async (c) => {
    const { page, size, offset } = paging(c);
    const conds: SQL[] = [];
    const status = c.req.query('status');
    const category = c.req.query('category');
    const q = c.req.query('q')?.trim();
    if (status) conds.push(eq(inquiries.status, status));
    if (category) conds.push(eq(inquiries.category, category));
    if (q) conds.push(or(ilike(inquiries.title, `%${q}%`), ilike(inquiries.email, `%${q}%`), sql`${inquiries.id}::text = ${q}`)!);
    const where = conds.length ? and(...conds) : undefined;
    const [rows, [{ n }]] = await Promise.all([
      db
        .select({
          id: inquiries.id,
          category: inquiries.category,
          title: inquiries.title,
          email: inquiries.email,
          status: inquiries.status,
          keyringId: inquiries.keyringId,
          createdAt: inquiries.createdAt,
          updatedAt: inquiries.updatedAt,
        })
        .from(inquiries)
        .where(where)
        .orderBy(desc(inquiries.createdAt))
        .limit(size)
        .offset(offset),
      db.select({ n: count() }).from(inquiries).where(where),
    ]);
    return c.json({ total: n, page, size, items: rows.map((i) => ({ ...i, email: maskEmail(i.email) })) });
  });

  r.get('/inquiries/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const [i] = await db.select().from(inquiries).where(eq(inquiries.id, id)).limit(1);
    if (!i) return c.json({ error: '문의를 찾을 수 없습니다.' }, 404);
    const messages = await db.select().from(inquiryMessages).where(eq(inquiryMessages.inquiryId, id)).orderBy(inquiryMessages.createdAt);
    // 문의 상세는 답장을 위해 이메일 원문이 필요 → 조회 기록
    await audit(db, c, 'inquiry.view', { type: 'inquiry', id });
    return c.json({ inquiry: i, messages });
  });

  r.patch('/inquiries/:id', requireRole(...OPERATORS), async (c) => {
    const id = Number(c.req.param('id'));
    const b = await body(
      c,
      z.object({ status: z.enum(['open', 'in_progress', 'answered', 'closed']).optional(), adminMemo: z.string().max(5000).nullable().optional() }),
    );
    if (b instanceof Response) return b;
    await db.update(inquiries).set({ ...b, updatedAt: new Date() }).where(eq(inquiries.id, id));
    await audit(db, c, 'inquiry.update', { type: 'inquiry', id }, b);
    return c.json({ ok: true });
  });

  /** 콘솔에서 답장: 사용자에게 메일 + 내 문의에 표시 */
  r.post('/inquiries/:id/reply', requireRole(...OPERATORS), async (c) => {
    const id = Number(c.req.param('id'));
    const b = await body(c, z.object({ body: z.string().min(1).max(10000) }));
    if (b instanceof Response) return b;
    const [i] = await db.select().from(inquiries).where(eq(inquiries.id, id)).limit(1);
    if (!i) return c.json({ error: '문의를 찾을 수 없습니다.' }, 404);
    const mail = await renderMail(configs, 'inquiryReply', { id, title: i.title, reply: b.body });
    const sent = await mailer.send({ to: i.email, ...mail, template: 'inquiry_reply', keyringId: i.keyringId });
    await db.insert(inquiryMessages).values({
      inquiryId: id,
      author: 'admin',
      adminId: c.var.admin.id,
      body: b.body,
      emailedAt: sent.ok ? new Date() : null,
    });
    await db.update(inquiries).set({ status: 'answered', updatedAt: new Date() }).where(eq(inquiries.id, id));
    await audit(db, c, 'inquiry.reply', { type: 'inquiry', id }, { emailed: sent.ok });
    return c.json({ ok: true, emailed: sent.ok, mailError: sent.error });
  });

  // ---------------------------------------------------------------- 환경설정: 비밀값 (owner)

  r.get('/adapters', (c) => c.json({ items: adapterNames }));

  // ---------------------------------------------------------------- 앱 알림
  r.route('/notices', noticeAdminRoutes(db, push));

  // ---------------------------------------------------------------- 푸시 테스트
  r.post('/push/test', requireRole(...OPERATORS), async (c) => {
    const b = await body(c, z.object({ keyringId: z.string().uuid(), title: z.string().trim().min(1).max(100).default('MOIDA KEY 테스트'), body: z.string().trim().min(1).max(300).default('푸시 알림이 잘 도착했습니다.') }));
    if (b instanceof Response) return b;
    let res: PushResult | { error: string };
    try {
      res = await push.sendTest(b.keyringId, b.title, b.body);
    } catch (err) {
      res = { error: err instanceof Error ? err.message.slice(0, 200) : String(err) };
    }
    await audit(db, c, 'push.test', { type: 'keyring', id: b.keyringId }, { ...res });
    return c.json(res);
  });

  // ---------------------------------------------------------------- 정리 작업
  r.get('/jobs/cleanup', async (c) => c.json({ last: await lastCleanup(kv), retention: await configs.get('retention') }));

  r.post('/jobs/cleanup/run', requireRole('owner'), async (c) => {
    const res = await runCleanupOnce(db, configs, kv, 'admin');
    if (!res) return c.json({ error: '다른 서버에서 정리 작업이 실행 중입니다.' }, 409);
    await audit(db, c, 'job.cleanup', undefined, res.counts);
    return c.json(res);
  });

  // ---------------------------------------------------------------- API 키 연결 테스트
  /** body.value가 있으면 저장 전 새 값을, 없으면 저장된 값을 시험한다. 값은 기록하지 않는다 */
  r.post('/settings/secrets/:name/test', requireRole(...OPERATORS), async (c) => {
    const name = c.req.param('name');
    if (!isSecretName(name)) return c.json({ error: '알 수 없는 항목입니다.' }, 404);
    const b = await body(c, z.object({ value: z.string().max(4000).optional() }).default({}));
    if (b instanceof Response) return b;
    const value = b.value?.trim() || (await secrets.get(name));
    const res = await testSecret(name, value, configs);
    await audit(db, c, 'secret.test', { type: 'secret', id: name }, { ok: res.ok, stored: !b.value });
    return c.json(res);
  });

  r.get('/settings/secrets', async (c) => c.json({ items: await secrets.list() }));

  r.put('/settings/secrets/:name', requireRole('owner'), async (c) => {
    const name = c.req.param('name');
    if (!isSecretName(name)) return c.json({ error: '알 수 없는 항목입니다.' }, 404);
    const b = await body(c, z.object({ value: z.string().trim().min(1).max(4000) }));
    if (b instanceof Response) return b;
    await secrets.set(name, b.value, c.var.admin.id);
    await audit(db, c, 'secret.set', { type: 'secret', id: name });   // 값은 기록하지 않는다
    return c.json({ ok: true });
  });

  r.delete('/settings/secrets/:name', requireRole('owner'), async (c) => {
    const name = c.req.param('name');
    if (!isSecretName(name)) return c.json({ error: '알 수 없는 항목입니다.' }, 404);
    await secrets.remove(name);
    await audit(db, c, 'secret.remove', { type: 'secret', id: name });
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- 환경설정: 설정값

  r.get('/settings/configs', async (c) => c.json({ items: await configs.all() }));

  r.put('/settings/configs/:key', requireRole(...OPERATORS), async (c) => {
    const key = c.req.param('key');
    if (!isConfigKey(key)) return c.json({ error: '알 수 없는 설정입니다.' }, 404);
    const raw = await c.req.json().catch(() => undefined);
    const v = validateConfig(key as ConfigKey, raw);
    if (!v.ok) return c.json({ error: v.error }, 400);
    const before = await configs.get(key as ConfigKey);
    await configs.set(key as ConfigKey, v.value as never, c.var.admin.id);
    await audit(db, c, 'config.set', { type: 'config', id: key }, { before, after: v.value });
    return c.json({ ok: true, value: v.value });
  });

  r.get('/settings/configs/schema', (c) =>
    c.json({ items: Object.entries(CONFIG_DEFS).map(([key, d]) => ({ key, label: d.label, isPublic: d.isPublic })) }),
  );

  r.post('/settings/mail/test', requireRole(...OPERATORS), async (c) => {
    const b = await body(c, z.object({ to: z.string().email() }));
    if (b instanceof Response) return b;
    const res = await mailer.send({ to: b.to, ...(await renderMail(configs, 'test', {})), template: 'test' });
    await audit(db, c, 'mail.test', undefined, { to: b.to, ok: res.ok, error: res.error });
    return c.json(res);
  });

  r.get('/mail/logs', async (c) => {
    const { page, size, offset } = paging(c);
    const rows = await db.select().from(emailLogs).orderBy(desc(emailLogs.createdAt)).limit(size).offset(offset);
    return c.json({ page, size, items: rows.map((m) => ({ ...m, to: maskEmail(m.to) })) });
  });

  // ---------------------------------------------------------------- 감사 로그 (owner)

  r.get('/audit-logs', requireRole('owner'), async (c) => {
    const { page, size, offset } = paging(c);
    const action = c.req.query('action');
    const where = action ? ilike(adminAuditLogs.action, `${action}%`) : undefined;
    const [rows, [{ n }]] = await Promise.all([
      db.select().from(adminAuditLogs).where(where).orderBy(desc(adminAuditLogs.createdAt)).limit(size).offset(offset),
      db.select({ n: count() }).from(adminAuditLogs).where(where),
    ]);
    return c.json({ total: n, page, size, items: rows });
  });

  // ---------------------------------------------------------------- 관리자 계정 (owner)

  r.get('/admins', requireRole('owner'), async (c) => {
    const rows = await db
      .select({ id: admins.id, email: admins.email, name: admins.name, role: admins.role, status: admins.status, createdAt: admins.createdAt, lastLoginAt: admins.lastLoginAt })
      .from(admins)
      .orderBy(admins.createdAt);
    return c.json({ items: rows });
  });

  r.post('/admins', requireRole('owner'), async (c) => {
    const b = await body(
      c,
      z.object({ email: z.string().email(), name: z.string().min(1).max(50), role: z.enum(ADMIN_ROLES as [string, ...string[]]), password: z.string() }),
    );
    if (b instanceof Response) return b;
    const problem = passwordProblem(b.password, (await configs.get('auth.admin')).passwordMinLength);
    if (problem) return c.json({ error: problem }, 400);
    const email = b.email.trim().toLowerCase();
    const [exists] = await db.select({ id: admins.id }).from(admins).where(eq(admins.email, email)).limit(1);
    if (exists) return c.json({ error: '이미 있는 이메일입니다.' }, 409);
    const [a] = await db
      .insert(admins)
      .values({ email, name: b.name, role: b.role, passwordHash: await hashPassword(b.password) })
      .returning({ id: admins.id });
    await audit(db, c, 'admin.create', { type: 'admin', id: a.id }, { email, role: b.role });
    return c.json({ ok: true, id: a.id }, 201);
  });

  r.patch('/admins/:id', requireRole('owner'), async (c) => {
    const id = c.req.param('id');
    const b = await body(
      c,
      z.object({
        name: z.string().min(1).max(50).optional(),
        role: z.enum(ADMIN_ROLES as [string, ...string[]]).optional(),
        status: z.enum(['active', 'disabled']).optional(),
        password: z.string().optional(),
      }),
    );
    if (b instanceof Response) return b;
    if (id === c.var.admin.id && (b.role && b.role !== 'owner' || b.status === 'disabled')) {
      return c.json({ error: '자기 자신의 owner 권한을 내리거나 비활성화할 수 없습니다.' }, 400);
    }
    const patch: Partial<typeof admins.$inferInsert> = {};
    if (b.name) patch.name = b.name;
    if (b.role) patch.role = b.role;
    if (b.status) patch.status = b.status;
    if (b.password) {
      const problem = passwordProblem(b.password, (await configs.get('auth.admin')).passwordMinLength);
      if (problem) return c.json({ error: problem }, 400);
      patch.passwordHash = await hashPassword(b.password);
    }
    await db.update(admins).set(patch).where(eq(admins.id, id));
    if (b.status === 'disabled' || b.password) {
      await db.update(adminSessions).set({ revokedAt: new Date() }).where(and(eq(adminSessions.adminId, id), isNull(adminSessions.revokedAt)));
    }
    await audit(db, c, 'admin.update', { type: 'admin', id }, { ...b, password: b.password ? '(changed)' : undefined });
    return c.json({ ok: true });
  });

  return r;
}

/** 키링의 살아 있는 세션 전부 폐기. 폐기한 수를 돌려준다 */
async function revokeKeyringSessions(db: DB, keyringId: string, reason: string): Promise<number> {
  const rows = await db
    .update(keyringSessions)
    .set({ revokedAt: new Date(), revokeReason: reason })
    .where(and(eq(keyringSessions.keyringId, keyringId), isNull(keyringSessions.revokedAt)))
    .returning({ id: keyringSessions.id });
  return rows.length;
}

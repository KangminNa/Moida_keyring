// 앱(WebView)이 부르는 API — docs/APP_DESIGN.md §3
//  POST /keyrings/claim            키링 등록 = 로그인
//  POST /auth/refresh · /auth/logout
//  GET·PATCH·DELETE /keyrings/me   내 키링 · 이름/광고 수신 변경 · 키링 초기화
//  PUT  /keyrings/me/email · POST /keyrings/me/email/verify
//  GET·PUT /keyrings/me/functions  설치 기능 동기화
//  POST /inquiries · GET /inquiries/mine
// 숫자 기준(유효 시간, 한도, 글자 수 등)은 모두 관리자 콘솔 설정값을 읽는다.

import { randomInt } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { and, count, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { agreements, emailCodes, inquiries, inquiryMessages, installedFunctions, keyringSessions, keyrings, phones } from '../db/schema';
import { resetKeyring } from '../domain/keyring';
import { clientIp, rateLimit, type RateLimiter } from '../http/security';
import { sha256 } from '../lib/crypto';
import type { TokenSigner } from '../lib/token';
import type { Mailer } from '../mail/mailer';
import { renderMail } from '../mail/templates';
import type { ConfigStore } from '../settings/configs';
import { maskEmail } from '../admin/routes';
import { appAuth, openSession, refreshSession, type AppEnv } from './session';
import { noticeAppRoutes } from '../notices/notices';

export interface AppApiDeps {
  db: DB;
  configs: ConfigStore;
  mailer: Mailer;
  signer: TokenSigner;
  limiter: RateLimiter;
}

const DAY = 86_400_000;

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  const raw = await c.req.json().catch(() => undefined);
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  return c.json({ error: 'BAD_REQUEST', detail: r.error.issues.map((i) => `${i.path.join('.') || '(본문)'}: ${i.message}`).join(', ') }, 400);
}

/** 이메일 인증 코드 해시: 키링 id를 섞어 다른 키링의 코드와 구분 */
const codeHash = (keyringId: string, code: string) => sha256(`${keyringId}:${code}`);

const KIND = z.enum(['terms', 'privacy', 'age14', 'marketing']);

export function appRoutes(deps: AppApiDeps) {
  const { db, configs, mailer, signer, limiter } = deps;
  const r = new Hono<AppEnv>();
  const auth = appAuth(db, signer);

  // ---------------------------------------------------------------- 키링 등록 = 로그인

  // 등록은 IP당 분당 시도 수를 따로 더 좁게 제한 (설정 limits.claimPerMinutePerIp)
  const claimLimit = rateLimit(limiter, 'claim', async () => (await configs.get('limits')).claimPerMinutePerIp);

  r.post('/keyrings/claim', claimLimit, async (c) => {
    const limits = await configs.get('limits');
    const b = await body(
      c,
      z.object({
        serial: z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9-]+$/),
        claimSecret: z.string().min(16).max(256),
        phone: z.object({
          id: z.string().uuid(),
          platform: z.enum(['android', 'ios', 'web']),
          appVersion: z.string().max(32).optional(),
        }),
        keyring: z
          .object({ hwModel: z.string().max(64).optional(), fwVersion: z.string().max(32).optional(), display: z.string().max(32).optional() })
          .default({}),
        name: z.string().trim().min(1).max(limits.keyringNameMaxLength).optional(),
        agreements: z.array(z.object({ kind: KIND, version: z.string().max(32), agreed: z.boolean() })).default([]),
      }),
    );
    if (b instanceof Response) return b;

    // 필수 약관: 현재 버전에 동의했는지
    const terms = await configs.get('terms');
    const missing = terms.required.filter((k) => !b.agreements.some((a) => a.kind === k && a.agreed && a.version === terms.version));
    // 약관 버전이 바뀌었으면 다시 받는다 → 앱이 약관 화면을 보여 줌.
    // (키링이 이미 등록됐는지는 응답에 넣지 않는다: 남이 serial만으로 등록 여부를 알아내지 못하도록)
    if (missing.length) return c.json({ error: 'TERMS_REQUIRED', missing, version: terms.version }, 400);

    const secretHash = sha256(b.claimSecret);
    await db
      .insert(phones)
      .values({ id: b.phone.id, platform: b.phone.platform, appVersion: b.phone.appVersion ?? null })
      .onConflictDoUpdate({ target: phones.id, set: { platform: b.phone.platform, appVersion: b.phone.appVersion ?? null, lastSeenAt: new Date() } });

    const result = await db.transaction(async (tx) => {
      // 같은 serial의 동시 등록을 한 줄로 세운다
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${b.serial}))`);
      const [k] = await tx.select().from(keyrings).where(eq(keyrings.serial, b.serial)).limit(1);
      const hw = { hwModel: b.keyring.hwModel ?? null, fwVersion: b.keyring.fwVersion ?? null, displayType: b.keyring.display ?? null };
      let keyringId: string;
      let restored = false;

      if (!k) {
        const [created] = await tx
          .insert(keyrings)
          .values({ serial: b.serial, claimSecretHash: secretHash, name: b.name ?? '내 키링', ...hw })
          .returning({ id: keyrings.id });
        keyringId = created.id;
      } else if (k.status !== 'active') {
        return { error: 'KEYRING_SUSPENDED' as const };
      } else if (k.claimSecretHash === secretHash) {
        // 같은 키링: 앱 재설치·폰 교체 → 설정 복원
        keyringId = k.id;
        restored = true;
        await tx.update(keyrings).set({ ...hw, lastSeenAt: new Date() }).where(eq(keyrings.id, k.id));
      } else {
        // 비밀값이 바뀜 = 키링을 공장 초기화함 → 새 주인. 이전 데이터 비우기 (약관 기록·문의는 보관)
        keyringId = k.id;
        await resetKeyring(tx, k.id, 'reset');
        await tx
          .update(keyrings)
          .set({ claimSecretHash: secretHash, name: b.name ?? '내 키링', ...hw, lastSeenAt: new Date() })
          .where(eq(keyrings.id, k.id));
      }

      for (const a of b.agreements) {
        await tx.insert(agreements).values({ keyringId, phoneId: b.phone.id, kind: a.kind, version: a.version, agreed: a.agreed });
      }
      const marketing = b.agreements.find((a) => a.kind === 'marketing');
      if (marketing) {
        await tx
          .update(keyrings)
          .set({ marketingOptIn: marketing.agreed, marketingOptInAt: marketing.agreed ? new Date() : null })
          .where(eq(keyrings.id, keyringId));
      }

      const session = await openSession(tx, signer, configs, keyringId, b.phone.id);
      return { keyringId, restored, ...session };
    });

    if ('error' in result) return c.json({ error: result.error }, 403);

    const [k] = await db.select().from(keyrings).where(eq(keyrings.id, result.keyringId)).limit(1);
    const [{ n: installedCount }] = await db.select({ n: count() }).from(installedFunctions).where(eq(installedFunctions.keyringId, result.keyringId));

    // 다른 폰이 이어받았으면 등록된 이메일로 알림 (설정으로 끌 수 있음)
    if (result.replacedPhones.length && k.email && k.emailVerifiedAt && (await configs.get('auth.app')).notifyNewDevice) {
      const mail = await renderMail(configs, 'newDevice', {
        keyringName: k.name,
        platform: b.phone.platform,
        time: new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }),
      });
      void mailer.send({ to: k.email, ...mail, template: 'newDevice', keyringId: k.id });
    }

    return c.json(
      {
        keyringId: k.id,
        restored: result.restored,
        name: k.name,
        email: maskEmail(k.email),
        emailVerified: !!k.emailVerifiedAt,
        installedCount,
        ...result.tokens,
      },
      result.restored ? 200 : 201,
    );
  });

  r.post('/auth/refresh', async (c) => {
    const b = await body(c, z.object({ refreshToken: z.string().min(10) }));
    if (b instanceof Response) return b;
    const res = await refreshSession(db, signer, configs, b.refreshToken);
    if (!res.ok) return c.json({ error: res.error }, res.status);
    return c.json(res.tokens);
  });

  // ---------------------------------------------------------------- 여기부터 로그인 필요

  r.post('/auth/logout', auth, async (c) => {
    await db
      .update(keyringSessions)
      .set({ revokedAt: new Date(), revokeReason: 'logout' })
      .where(and(eq(keyringSessions.id, c.var.app.sessionId), isNull(keyringSessions.revokedAt)));
    return c.json({ ok: true });
  });

  r.get('/keyrings/me', auth, async (c) => {
    const [k] = await db.select().from(keyrings).where(eq(keyrings.id, c.var.app.keyringId)).limit(1);
    return c.json({
      id: k.id,
      serial: k.serial,
      name: k.name,
      email: maskEmail(k.email),
      emailVerified: !!k.emailVerifiedAt,
      marketingOptIn: k.marketingOptIn,
      fwVersion: k.fwVersion,
      createdAt: k.createdAt,
    });
  });

  r.patch('/keyrings/me', auth, async (c) => {
    const limits = await configs.get('limits');
    const b = await body(c, z.object({ name: z.string().trim().min(1).max(limits.keyringNameMaxLength).optional(), marketingOptIn: z.boolean().optional() }));
    if (b instanceof Response) return b;
    const id = c.var.app.keyringId;
    if (b.name !== undefined) await db.update(keyrings).set({ name: b.name }).where(eq(keyrings.id, id));
    if (b.marketingOptIn !== undefined) {
      const terms = await configs.get('terms');
      await db.update(keyrings).set({ marketingOptIn: b.marketingOptIn, marketingOptInAt: b.marketingOptIn ? new Date() : null }).where(eq(keyrings.id, id));
      await db.insert(agreements).values({ keyringId: id, phoneId: c.var.app.phoneId, kind: 'marketing', version: terms.version, agreed: b.marketingOptIn });
    }
    return c.json({ ok: true });
  });

  /** 키링 초기화: 서버의 설정·이메일을 비우고 모든 세션을 끊는다. 같은 키링을 다시 등록하면 빈 상태로 시작 */
  r.delete('/keyrings/me', auth, async (c) => {
    const id = c.var.app.keyringId;
    await db.transaction((tx) => resetKeyring(tx, id, 'reset'));
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- 이메일 인증

  r.put('/keyrings/me/email', auth, async (c) => {
    const b = await body(c, z.object({ email: z.string().trim().toLowerCase().email().max(254) }));
    if (b instanceof Response) return b;
    const id = c.var.app.keyringId;
    const rule = await configs.get('auth.emailCode');

    const [last] = await db.select().from(emailCodes).where(eq(emailCodes.keyringId, id)).orderBy(desc(emailCodes.createdAt)).limit(1);
    if (last) {
      const wait = Math.ceil((last.createdAt.getTime() + rule.resendSeconds * 1000 - Date.now()) / 1000);
      if (wait > 0) return c.json({ error: 'RESEND_TOO_SOON', retryAfter: wait }, 429);
    }
    const [{ n: today }] = await db
      .select({ n: count() })
      .from(emailCodes)
      .where(and(eq(emailCodes.keyringId, id), gte(emailCodes.createdAt, new Date(Date.now() - DAY))));
    if (today >= rule.dailyLimit) return c.json({ error: 'DAILY_LIMIT' }, 429);

    const code = String(randomInt(0, 10 ** rule.length)).padStart(rule.length, '0');
    const expiresAt = new Date(Date.now() + rule.ttlMinutes * 60_000);
    // 이전 코드는 무효로
    await db.update(emailCodes).set({ usedAt: new Date() }).where(and(eq(emailCodes.keyringId, id), isNull(emailCodes.usedAt)));
    await db.insert(emailCodes).values({ keyringId: id, email: b.email, codeHash: codeHash(id, code), expiresAt });

    const mail = await renderMail(configs, 'verifyCode', { code, minutes: rule.ttlMinutes });
    const sent = await mailer.send({ to: b.email, ...mail, template: 'verifyCode', keyringId: id });
    if (!sent.ok) return c.json({ error: 'MAIL_FAILED' }, 502);
    return c.json({ sentTo: maskEmail(b.email), expiresAt, resendAfter: rule.resendSeconds, length: rule.length });
  });

  r.post('/keyrings/me/email/verify', auth, async (c) => {
    const b = await body(c, z.object({ code: z.string().trim().regex(/^\d+$/) }));
    if (b instanceof Response) return b;
    const id = c.var.app.keyringId;
    const rule = await configs.get('auth.emailCode');
    const [ec] = await db
      .select()
      .from(emailCodes)
      .where(and(eq(emailCodes.keyringId, id), isNull(emailCodes.usedAt)))
      .orderBy(desc(emailCodes.createdAt))
      .limit(1);
    if (!ec) return c.json({ error: 'NO_CODE' }, 400);
    if (ec.expiresAt.getTime() <= Date.now()) return c.json({ error: 'CODE_EXPIRED' }, 400);
    if (ec.attempts >= rule.maxAttempts) return c.json({ error: 'TOO_MANY_ATTEMPTS' }, 429);
    if (ec.codeHash !== codeHash(id, b.code)) {
      await db.update(emailCodes).set({ attempts: ec.attempts + 1 }).where(eq(emailCodes.id, ec.id));
      return c.json({ error: 'CODE_MISMATCH', attemptsLeft: Math.max(0, rule.maxAttempts - ec.attempts - 1) }, 400);
    }
    await db.update(emailCodes).set({ usedAt: new Date() }).where(eq(emailCodes.id, ec.id));
    await db.update(keyrings).set({ email: ec.email, emailVerifiedAt: new Date() }).where(eq(keyrings.id, id));
    return c.json({ ok: true, email: maskEmail(ec.email) });
  });

  // ---------------------------------------------------------------- 설치 기능 동기화

  r.get('/keyrings/me/functions', auth, async (c) => {
    const f = installedFunctions;
    const rows = await db
      .select({ id: f.id, functionId: f.functionId, functionVersion: f.functionVersion, settings: f.settings, enabled: f.enabled, slot: f.slot, sortOrder: f.sortOrder, updatedAt: f.updatedAt })
      .from(f)
      .where(eq(f.keyringId, c.var.app.keyringId))
      .orderBy(f.sortOrder);
    return c.json({ items: rows });
  });

  /** 전체 교체: 앱이 가진 목록이 기준 (기기가 원본, 서버는 사본 — docs/SERVER_ERD.md §5) */
  r.put('/keyrings/me/functions', auth, async (c) => {
    const limits = await configs.get('limits');
    const b = await body(
      c,
      z.object({
        items: z
          .array(
            z.object({
              id: z.string().uuid().optional(),
              functionId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
              functionVersion: z.number().int().min(1),
              settings: z.record(z.string(), z.unknown()),
              enabled: z.boolean(),
              slot: z.number().int().min(0).max(limits.maxInstalledFunctions - 1),
              sortOrder: z.number().int().default(0),
            }),
          )
          .max(limits.maxInstalledFunctions),
      }),
    );
    if (b instanceof Response) return b;
    const slots = new Set(b.items.map((i) => i.slot));
    if (slots.size !== b.items.length) return c.json({ error: 'DUPLICATE_SLOT' }, 400);
    const big = b.items.find((i) => Buffer.byteLength(JSON.stringify(i.settings)) > limits.settingsMaxBytes);
    if (big) return c.json({ error: 'SETTINGS_TOO_LARGE', slot: big.slot, maxBytes: limits.settingsMaxBytes }, 400);

    const id = c.var.app.keyringId;
    await db.transaction(async (tx) => {
      await tx.delete(installedFunctions).where(eq(installedFunctions.keyringId, id));
      if (b.items.length) {
        await tx.insert(installedFunctions).values(
          b.items.map((i) => ({
            ...(i.id ? { id: i.id } : {}),
            keyringId: id,
            functionId: i.functionId,
            functionVersion: i.functionVersion,
            settings: i.settings,
            enabled: i.enabled,
            slot: i.slot,
            sortOrder: i.sortOrder,
            updatedAt: new Date(),
          })),
        );
      }
    });
    return c.json({ ok: true, count: b.items.length });
  });

  // ---------------------------------------------------------------- 문의

  r.post('/inquiries', auth, async (c) => {
    const rule = await configs.get('inquiry');
    const b = await body(
      c,
      z.object({
        category: z.string(),
        title: z.string().trim().min(1).max(rule.titleMaxLength),
        body: z.string().trim().min(1).max(rule.bodyMaxLength),
        context: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()])).default({}),
      }),
    );
    if (b instanceof Response) return b;
    const cat = rule.categories.find((x) => x.id === b.category);
    if (!cat) return c.json({ error: 'BAD_CATEGORY', allowed: rule.categories.map((x) => x.id) }, 400);

    const { keyringId, phoneId } = c.var.app;
    const [k] = await db.select().from(keyrings).where(eq(keyrings.id, keyringId)).limit(1);
    if (rule.requireVerifiedEmail && (!k.email || !k.emailVerifiedAt)) return c.json({ error: 'EMAIL_REQUIRED' }, 400);
    if (!k.email) return c.json({ error: 'EMAIL_REQUIRED' }, 400);

    const [{ n: today }] = await db
      .select({ n: count() })
      .from(inquiries)
      .where(and(eq(inquiries.keyringId, keyringId), gte(inquiries.createdAt, new Date(Date.now() - DAY))));
    if (today >= rule.dailyLimitPerKeyring) return c.json({ error: 'DAILY_LIMIT' }, 429);

    const [ph] = await db.select().from(phones).where(eq(phones.id, phoneId)).limit(1);
    const context = { ...b.context, platform: ph?.platform ?? '', appVersion: ph?.appVersion ?? '', fwVersion: k.fwVersion ?? '', serial: k.serial, ip: clientIp(c) };
    const [inq] = await db
      .insert(inquiries)
      .values({ keyringId, phoneId, email: k.email, category: cat.id, title: b.title, body: b.body, context })
      .returning({ id: inquiries.id });

    const smtp = await configs.get('mail.smtp');
    const vars = { id: inq.id, title: b.title, body: b.body, category: cat.label, email: k.email, keyringId, context: Object.entries(context).map(([a, v]) => `${a}: ${v}`).join('\n') };
    if (rule.forwardToSupport && smtp.supportInbox) {
      const fwd = await renderMail(configs, 'inquiryForward', vars);
      void mailer.send({ to: smtp.supportInbox, replyTo: k.email, ...fwd, template: 'inquiryForward', keyringId });
    }
    if (rule.sendReceipt) {
      const rec = await renderMail(configs, 'inquiryReceived', vars);
      void mailer.send({ to: k.email, ...rec, template: 'inquiryReceived', keyringId });
    }
    return c.json({ id: inq.id }, 201);
  });

  r.get('/inquiries/mine', auth, async (c) => {
    const rows = await db
      .select({ id: inquiries.id, category: inquiries.category, title: inquiries.title, body: inquiries.body, status: inquiries.status, createdAt: inquiries.createdAt, updatedAt: inquiries.updatedAt })
      .from(inquiries)
      .where(eq(inquiries.keyringId, c.var.app.keyringId))
      .orderBy(desc(inquiries.createdAt))
      .limit(50);
    const ids = rows.map((x) => x.id);
    const replies = ids.length
      ? await db
          .select({ inquiryId: inquiryMessages.inquiryId, author: inquiryMessages.author, body: inquiryMessages.body, createdAt: inquiryMessages.createdAt })
          .from(inquiryMessages)
          .where(inArray(inquiryMessages.inquiryId, ids))
          .orderBy(inquiryMessages.createdAt)
      : [];
    return c.json({ items: rows.map((i) => ({ ...i, messages: replies.filter((m) => m.inquiryId === i.id) })) });
  });

  // ---------------------------------------------------------------- 푸시 토큰
  /** 앱이 FCM 토큰을 받거나 바뀌면 등록. 알림 권한을 끄면 token: null */
  r.put('/phones/me/push', auth, async (c) => {
    const b = await body(c, z.object({ token: z.string().min(20).max(4096).nullable(), platform: z.enum(['android', 'ios']) }));
    if (b instanceof Response) return b;
    const { phoneId } = c.var.app;
    // 같은 토큰이 다른 폰 행에 남아 있으면(앱 재설치 등) 거기서 지워 중복 발송을 막는다
    if (b.token) await db.update(phones).set({ pushToken: null }).where(and(eq(phones.pushToken, b.token), sql`${phones.id} <> ${phoneId}`));
    await db.update(phones).set({ pushToken: b.token, pushPlatform: b.platform, pushUpdatedAt: new Date() }).where(eq(phones.id, phoneId));
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- 앱 알림
  r.route('/notices', noticeAppRoutes(db, auth));

  return r;
}

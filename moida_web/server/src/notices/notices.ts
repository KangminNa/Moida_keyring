// 앱 알림: 관리자가 작성·게시 → 앱이 열려 있을 때 주기적으로 받아 감 → 원하면 키링 화면에도 표시.
// "푸시로도 보내기"를 켜면 게시할 때 FCM 푸시도 한 번 보낸다 (push/service.ts). 광고성은 별도 규칙.

import { Hono } from 'hono';
import { and, count, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { noticeReads, notices } from '../db/schema';
import { audit, requireRole, type AdminEnv } from '../admin/auth';
import type { AppEnv } from '../app-api/session';
import type { MiddlewareHandler } from 'hono';
import { parseBody } from '../http/respond';
import type { PushService } from '../push/service';
import { apiError } from '../http/respond';

export type NoticeTarget = { type: 'all' } | { type: 'keyrings'; ids: string[] };

const TargetSchema = z.union([
  z.object({ type: z.literal('all') }),
  z.object({ type: z.literal('keyrings'), ids: z.array(z.string().uuid()).min(1).max(1000) }),
]);

const NoticeFields = z.object({
  title: z.string().trim().min(1).max(100),
  body: z.string().trim().min(1).max(5000),
  level: z.enum(['info', 'important']),
  target: TargetSchema,
  showOnKeyring: z.boolean(),
  /** 키링 화면(128×64)에 맞게 짧게 */
  keyringText: z.string().trim().max(30).nullable(),
  startsAt: z.coerce.date().nullable(),
  endsAt: z.coerce.date().nullable(),
  /** 게시할 때 푸시로도 */
  sendPush: z.boolean(),
  /** 광고성: 마케팅 동의자만, "(광고)" 표시, 금지 시간 발송 불가 */
  isAd: z.boolean(),
});
/** 새로 만들 때: 빠진 값은 기본값 */
const NoticeCreate = NoticeFields.extend({
  level: NoticeFields.shape.level.default('info'),
  target: TargetSchema.default({ type: 'all' }),
  showOnKeyring: z.boolean().default(false),
  keyringText: NoticeFields.shape.keyringText.default(null),
  startsAt: NoticeFields.shape.startsAt.default(null),
  endsAt: NoticeFields.shape.endsAt.default(null),
  sendPush: z.boolean().default(false),
  isAd: z.boolean().default(false),
});
/** 고칠 때: 보낸 값만 바꾼다 (기본값으로 덮어쓰지 않도록 default 없는 스키마) */
const NoticePatch = NoticeFields.partial();

/** 지금 이 키링에 보여 줄 알림 조건: 게시됨 + 기간 안 + 대상 */
function activeFor(keyringId: string) {
  const now = new Date();
  return and(
    eq(notices.status, 'published'),
    or(isNull(notices.startsAt), lte(notices.startsAt, now)),
    or(isNull(notices.endsAt), gt(notices.endsAt, now)),
    or(sql`${notices.target}->>'type' = 'all'`, sql`${notices.target}->'ids' @> jsonb_build_array(${keyringId}::text)`),
  );
}

// ---------------------------------------------------------------- 관리자 (/admin/notices)

/** 게시 직후 푸시는 응답을 기다리지 않고 뒤에서 보낸다 (대상이 많으면 오래 걸림) */
function pushInBackground(push: PushService, id: number, force: boolean) {
  void push.sendNotice(id, force).catch((e) => console.error('[push] notice', id, e instanceof Error ? e.message : e));
}

export function noticeAdminRoutes(db: DB, push: PushService) {
  const r = new Hono<AdminEnv>();
  const OPS = requireRole('owner', 'operator');

  r.get('/', async (c) => {
    const status = c.req.query('status');
    const reads = db
      .select({ noticeId: noticeReads.noticeId, n: count().as('n') })
      .from(noticeReads)
      .groupBy(noticeReads.noticeId)
      .as('reads');
    const rows = await db
      .select({ notice: notices, readCount: sql<number>`coalesce(${reads.n}, 0)`.mapWith(Number) })
      .from(notices)
      .leftJoin(reads, eq(reads.noticeId, notices.id))
      .where(status ? eq(notices.status, status) : undefined)
      .orderBy(desc(notices.createdAt))
      .limit(200);
    return c.json({ items: rows.map((x) => ({ ...x.notice, readCount: x.readCount })) });
  });

  r.post('/', OPS, async (c) => {
    const b = await parseBody(c, NoticeCreate);
    if (b instanceof Response) return b;
    if (b.showOnKeyring && !b.keyringText) return c.json({ error: 'BAD_REQUEST', detail: '키링에 표시하려면 키링 문구가 필요합니다.' }, 400);
    const [n] = await db.insert(notices).values({ ...b, createdBy: c.var.admin.id }).returning({ id: notices.id });
    await audit(db, c, 'notice.create', { type: 'notice', id: n.id }, { title: b.title });
    return c.json({ id: n.id }, 201);
  });

  r.patch('/:id', OPS, async (c) => {
    const id = Number(c.req.param('id'));
    const b = await parseBody(c, NoticePatch);
    if (b instanceof Response) return b;
    await db.update(notices).set({ ...b, updatedAt: new Date() }).where(eq(notices.id, id));
    await audit(db, c, 'notice.update', { type: 'notice', id }, { fields: Object.keys(b) });
    return c.json({ ok: true });
  });

  r.post('/:id/publish', OPS, async (c) => {
    const id = Number(c.req.param('id'));
    await db.update(notices).set({ status: 'published', publishedAt: new Date(), updatedAt: new Date() }).where(eq(notices.id, id));
    await audit(db, c, 'notice.publish', { type: 'notice', id });
    const [n] = await db.select({ sendPush: notices.sendPush }).from(notices).where(eq(notices.id, id)).limit(1);
    if (n?.sendPush) pushInBackground(push, id, false);
    return c.json({ ok: true, pushing: !!n?.sendPush });
  });

  /** 푸시 다시 보내기 (실패했거나 금지 시간이라 못 보낸 경우). 끝날 때까지 기다려 결과를 돌려준다 */
  r.post('/:id/push', OPS, async (c) => {
    const id = Number(c.req.param('id'));
    const res = await push.sendNotice(id, true);
    if (!res) return apiError(c, 400, '푸시로 보내도록 설정된 알림이 아닙니다 (고치기 > 푸시로도 보내기).');
    await audit(db, c, 'notice.push', { type: 'notice', id }, { sent: res.sent, total: res.total, error: res.error });
    return c.json(res);
  });

  r.post('/:id/archive', OPS, async (c) => {
    const id = Number(c.req.param('id'));
    await db.update(notices).set({ status: 'archived', updatedAt: new Date() }).where(eq(notices.id, id));
    await audit(db, c, 'notice.archive', { type: 'notice', id });
    return c.json({ ok: true });
  });

  r.delete('/:id', OPS, async (c) => {
    const id = Number(c.req.param('id'));
    await db.delete(notices).where(eq(notices.id, id));
    await audit(db, c, 'notice.delete', { type: 'notice', id });
    return c.json({ ok: true });
  });

  return r;
}

// ---------------------------------------------------------------- 앱 (/notices)

export function noticeAppRoutes(db: DB, auth: MiddlewareHandler<AppEnv>) {
  const r = new Hono<AppEnv>();

  r.get('/', auth, async (c) => {
    const kid = c.var.app.keyringId;
    const rows = await db
      .select({
        id: notices.id,
        title: notices.title,
        body: notices.body,
        level: notices.level,
        showOnKeyring: notices.showOnKeyring,
        keyringText: notices.keyringText,
        publishedAt: notices.publishedAt,
        readAt: noticeReads.readAt,
      })
      .from(notices)
      .leftJoin(noticeReads, and(eq(noticeReads.noticeId, notices.id), eq(noticeReads.keyringId, kid)))
      .where(activeFor(kid))
      .orderBy(desc(notices.publishedAt))
      .limit(50);
    return c.json({ items: rows.map(({ readAt, ...n }) => ({ ...n, read: readAt !== null })) });
  });

  /** 읽음 표시 (여러 개 한 번에) */
  r.post('/read', auth, async (c) => {
    const b = await parseBody(c, z.object({ ids: z.array(z.number().int().positive()).min(1).max(100) }));
    if (b instanceof Response) return b;
    const kid = c.var.app.keyringId;
    // 이 키링에 보이는 알림만
    const visible = await db.select({ id: notices.id }).from(notices).where(and(inArray(notices.id, b.ids), activeFor(kid)));
    if (visible.length) {
      await db
        .insert(noticeReads)
        .values(visible.map((v) => ({ noticeId: v.id, keyringId: kid })))
        .onConflictDoNothing();
    }
    return c.json({ ok: true, count: visible.length });
  });

  return r;
}

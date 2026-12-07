// 정기 정리 작업 — 보관 기간(관리자 화면 > 한도·보관)이 지난 데이터를 지운다.
// 매일 정해진 시각(한국 시간, 기본 04시)에 한 번. 서버가 여러 대여도 잠금으로 한 대만 실행.
// 관리자 화면에서 "지금 실행"도 가능.

import { and, eq, exists, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import {
  adminAuditLogs,
  adminSessions,
  emailCodes,
  emailLogs,
  inquiries,
  installedFunctions,
  keyringSessions,
  keyrings,
  notices,
  phones,
} from '../db/schema';
import { resetKeyring } from '../domain/keyring';
import type { Kv } from '../infra/kv';
import type { ConfigReader, ConfigValue } from '../settings/configs';
import { kstNow } from '../lib/time';
import { DAY_MS } from '../lib/time';

export interface CleanupResult {
  at: string;
  trigger: 'schedule' | 'admin';
  durationMs: number;
  counts: Record<string, number>;
  error?: string;
}

const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
const KEYRING_BATCH = 500;

/** 실제 정리. 지운(비운) 개수를 항목별로 돌려준다 */
export async function runCleanup(db: DB, r: ConfigValue<'retention'>): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const n = async (label: string, q: Promise<unknown[]>) => {
    counts[label] = (await q).length;
  };

  // 오래 안 쓴 폰 → 그 폰의 세션도 함께 (FK cascade)
  await n('phones', db.delete(phones).where(lt(phones.lastSeenAt, ago(r.phoneInactiveDays))).returning({ id: phones.id }));

  // 끊겼거나 만료된 세션 기록
  await n(
    'endedSessions',
    db
      .delete(keyringSessions)
      .where(
        or(
          and(isNotNull(keyringSessions.revokedAt), lt(keyringSessions.revokedAt, ago(r.endedSessionKeepDays))),
          lt(keyringSessions.expiresAt, ago(r.endedSessionKeepDays)),
        ),
      )
      .returning({ id: keyringSessions.id }),
  );

  // 오래 안 쓴 키링: 데이터를 비운다 (키링 행·약관 기록·문의는 남김). 이미 비어 있는 키링은 건너뜀
  const stale = await db
    .select({ id: keyrings.id })
    .from(keyrings)
    .where(
      and(
        lt(keyrings.lastSeenAt, ago(r.keyringInactiveDays)),
        or(isNotNull(keyrings.email), exists(db.select({ x: sql`1` }).from(installedFunctions).where(eq(installedFunctions.keyringId, keyrings.id)))),
      ),
    )
    .limit(KEYRING_BATCH);
  for (const k of stale) await db.transaction((tx) => resetKeyring(tx, k.id, 'reset'));
  counts.inactiveKeyringsReset = stale.length;

  // 이미 쓴 코드, 만료된 코드
  await n('emailCodes', db.delete(emailCodes).where(or(isNotNull(emailCodes.usedAt), lt(emailCodes.expiresAt, new Date()))).returning({ id: emailCodes.id }));

  // 끝났거나 만료된 관리자 세션 — 7일 지나면
  await n(
    'adminSessions',
    db
      .delete(adminSessions)
      .where(or(lt(adminSessions.expiresAt, ago(7)), and(isNotNull(adminSessions.revokedAt), lt(adminSessions.revokedAt, ago(7)))))
      .returning({ id: adminSessions.id }),
  );

  // 처리가 끝난 문의 (답변 메시지는 cascade)
  await n(
    'inquiries',
    db
      .delete(inquiries)
      .where(and(inArray(inquiries.status, ['answered', 'closed']), lt(inquiries.updatedAt, ago(r.inquiryKeepDays))))
      .returning({ id: inquiries.id }),
  );

  await n('emailLogs', db.delete(emailLogs).where(lt(emailLogs.createdAt, ago(r.emailLogKeepDays))).returning({ id: emailLogs.id }));
  await n('auditLogs', db.delete(adminAuditLogs).where(lt(adminAuditLogs.createdAt, ago(r.auditLogKeepDays))).returning({ id: adminAuditLogs.id }));

  // 보관 처리했거나 게시 기간이 끝난 알림 (읽음 표시는 cascade)
  await n(
    'notices',
    db
      .delete(notices)
      .where(
        or(
          and(eq(notices.status, 'archived'), lt(notices.updatedAt, ago(r.archivedNoticeKeepDays))),
          and(isNotNull(notices.endsAt), lt(notices.endsAt, ago(r.archivedNoticeKeepDays))),
        ),
      )
      .returning({ id: notices.id }),
  );

  return counts;
}

const LAST_KEY = 'job:cleanup:last';
const DAY_KEY = 'job:cleanup:day';
const LOCK_KEY = 'job:cleanup:lock';

/** 잠금을 잡고 실행한 뒤 결과를 저장소에 남긴다. 다른 서버가 실행 중이면 null */
export async function runCleanupOnce(db: DB, configs: ConfigReader, kv: Kv, trigger: CleanupResult['trigger']): Promise<CleanupResult | null> {
  const locked = await kv.set(LOCK_KEY, '1', { pxMs: 30 * 60_000, nx: true });
  if (!locked) return null;
  const started = Date.now();
  let result: CleanupResult;
  try {
    const counts = await runCleanup(db, await configs.get('retention'));
    result = { at: new Date().toISOString(), trigger, durationMs: Date.now() - started, counts };
  } catch (err) {
    result = { at: new Date().toISOString(), trigger, durationMs: Date.now() - started, counts: {}, error: err instanceof Error ? err.message.split('\n')[0] : String(err) };
  } finally {
    await kv.del(LOCK_KEY);
  }
  await kv.set(LAST_KEY, JSON.stringify(result), { pxMs: 90 * DAY_MS });
  console.log(`[cleanup] ${trigger} ${result.error ? `실패: ${result.error}` : JSON.stringify(result.counts)}`);
  return result;
}

export async function lastCleanup(kv: Kv): Promise<CleanupResult | null> {
  const raw = await kv.get(LAST_KEY);
  return raw ? (JSON.parse(raw) as CleanupResult) : null;
}

/** 10분마다 확인: 설정한 시각(한국 시간)이고 오늘 아직 안 돌았으면 실행 */
export function startCleanupScheduler(db: DB, configs: ConfigReader, kv: Kv): () => void {
  const tick = async () => {
    const r = await configs.get('retention');
    if (!r.cleanupEnabled) return;
    const now = kstNow();
    if (now.getUTCHours() !== r.cleanupHourKst) return;
    const today = now.toISOString().slice(0, 10);
    if ((await kv.get(DAY_KEY)) === today) return;
    const res = await runCleanupOnce(db, configs, kv, 'schedule');
    if (res) await kv.set(DAY_KEY, today, { pxMs: 3 * DAY_MS });
  };
  const timer = setInterval(() => void tick().catch((e) => console.error('[cleanup] scheduler', e instanceof Error ? e.message : e)), 10 * 60_000);
  timer.unref();
  void tick().catch(() => undefined);
  return () => clearInterval(timer);
}


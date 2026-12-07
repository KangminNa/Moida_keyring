// 감사 로그 쓰기 — 관리자 화면 > 감사 로그. 감사 로그는 모두 이 함수로 쓴다.
//   관리자가 한 일: audit(db, c, …)            (admin/auth.ts, 로그인한 관리자·IP를 c에서 꺼냄)
//   보안 이벤트:   securityLogger(db)(…)       (admin/guard.ts, 서버 로그에도 [security]로 남김)
//   그 밖(로그인 성공·터미널 스크립트): writeAudit(db, …)

import type { DB } from '../db/client';
import { adminAuditLogs } from '../db/schema';

export interface AuditRow {
  /** 점으로 나눈 이름: auth.login, keyring.suspend, security.ip_blocked … */
  action: string;
  adminId?: string | null;
  adminEmail?: string | null;
  target?: { type: string; id: string | number };
  detail?: Record<string, unknown>;
  ip?: string | null;
}

/** db 자리에 트랜잭션(tx)을 넘겨도 된다 */
export async function writeAudit(db: Pick<DB, 'insert'>, row: AuditRow) {
  await db.insert(adminAuditLogs).values({
    adminId: row.adminId ?? null,
    adminEmail: row.adminEmail ?? null,
    action: row.action,
    targetType: row.target?.type ?? null,
    targetId: row.target ? String(row.target.id) : null,
    detail: row.detail ?? {},
    ip: row.ip || null,
  });
}

// 키링 데이터 비우기 — 사용자 "키링 초기화", 공장 초기화 후 재등록, 관리자 "데이터 비우기"가 함께 쓴다.
// 키링 행은 지우지 않는다: 약관 동의 기록(agreements)과 문의는 법정·운영 보관을 위해 남긴다 (docs/SERVER_ERD.md §3).

import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from '../db/client';
import { emailCodes, installedFunctions, keyringSessions, keyrings } from '../db/schema';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

export async function resetKeyring(tx: Tx, keyringId: string, reason: 'reset' | 'admin'): Promise<{ sessionsRevoked: number }> {
  await tx.delete(installedFunctions).where(eq(installedFunctions.keyringId, keyringId));
  await tx.delete(emailCodes).where(eq(emailCodes.keyringId, keyringId));
  await tx
    .update(keyrings)
    .set({ name: '내 키링', email: null, emailVerifiedAt: null, marketingOptIn: false, marketingOptInAt: null })
    .where(eq(keyrings.id, keyringId));
  const revoked = await tx
    .update(keyringSessions)
    .set({ revokedAt: new Date(), revokeReason: reason })
    .where(and(eq(keyringSessions.keyringId, keyringId), isNull(keyringSessions.revokedAt)))
    .returning({ id: keyringSessions.id });
  return { sessionsRevoked: revoked.length };
}

// 오류 응답 규칙 (모든 API 공통):
//   { error: 'CODE', message?: '사용자에게 보여 줄 한국어 문장' }
//   - error  : 프로그램이 분기하는 기계용 코드 (대문자 스네이크). 앱은 코드로 문구를 고른다
//   - message: 사람에게 그대로 보여 줄 문장. 관리자 화면은 message가 있으면 그것을 보여 준다
// 코드를 따로 정하지 않으면 상태 코드에 맞는 기본 코드를 쓴다.

import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';

const DEFAULT_CODE: Partial<Record<number, string>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'TOO_MANY_REQUESTS',
  502: 'UPSTREAM_ERROR',
  503: 'UNAVAILABLE',
};

/** 오류 응답. apiError(c, 404, '키링을 찾을 수 없습니다.') / apiError(c, 403, '…', 'BLOCKED') */
export function apiError(c: Context, status: ContentfulStatusCode, message?: string, code?: string) {
  return c.json({ error: code ?? DEFAULT_CODE[status] ?? 'ERROR', ...(message ? { message } : {}) }, status);
}

/** zod 오류 → "필드: 이유, …" */
export const describeIssues = (e: z.ZodError, root = '(본문)') => e.issues.map((i) => `${i.path.join('.') || root}: ${i.message}`).join(', ');

/** 요청 본문 검증. 실패하면 400 { error: 'BAD_REQUEST', message } 응답을 돌려준다 */
export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  const raw = await c.req.json().catch(() => undefined);
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  return apiError(c, 400, describeIssues(r.error));
}

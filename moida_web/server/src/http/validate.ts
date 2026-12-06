import type { Context } from 'hono';
import type { z } from 'zod';

/** 요청 본문 검증. 실패하면 400 응답(Response)을 돌려준다 */
export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  const raw = await c.req.json().catch(() => undefined);
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  return c.json({ error: 'BAD_REQUEST', detail: r.error.issues.map((i) => `${i.path.join('.') || '(본문)'}: ${i.message}`).join(', ') }, 400);
}

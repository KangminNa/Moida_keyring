// 키링 위젯 API (docs/ARCHITECTURE.md D2)
//
//  GET /widgets[?tz=분]       이 키링의 위젯 전체 (앱 화면·네이티브 백그라운드 갱신이 함께 쓴다). tz를 주면 sync(시계·전체 삭제)도
//  POST /widgets/preview     설치 전 미리보기: {functionId, settings} → 위젯 하나
//  POST /widgets/feed-token  네이티브 백그라운드 갱신용 토큰 (GET /widgets만 쓸 수 있다)
//
// 네이티브가 refresh token을 같이 쓰면 웹과 네이티브가 서로의 토큰을 교체해 세션이 끊긴다(재사용 감지).
// 그래서 네이티브에는 따로 서명한 읽기 전용 토큰을 준다. 세션이 끊기면(다른 폰이 이어받음 등) 이 토큰도 바로 못 쓴다.

import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { findDefinition, previewOne, resetMessages } from '@moida/shared';
import { authErrorCode, requireApp, type AppAuthenticate, type KeyringEnv } from '../http/appAuth';
import { apiError, parseBody } from '../http/respond';
import { quotaCall, renderWidgets, type RenderDeps } from './render';

export interface FeedTokens {
  /** 위젯 토큰 확인 (서명 + 세션이 살아 있는지) */
  authenticate: AppAuthenticate;
  /** access token으로 확인한 뒤 위젯 토큰 발급 */
  issue(c: Context): Promise<{ ok: true; token: string; expiresAt: number } | { ok: false; status: 401 | 403; error: string }>;
}

export function widgetRoutes(deps: RenderDeps & { authenticate: AppAuthenticate; feed?: FeedTokens }) {
  const r = new Hono<KeyringEnv>();

  const appOnly = requireApp(deps.authenticate);
  const appOrFeed = deps.feed ? requireApp(deps.authenticate, deps.feed.authenticate) : appOnly;

  r.get('/', appOrFeed, async (c) => {
    const out = await renderWidgets(deps, c.get('keyringId'));
    // tz(분)를 주면 키링을 처음부터 맞출 메시지도 준다 (네이티브 백그라운드 갱신)
    const tz = Number(c.req.query('tz'));
    if (c.req.query('tz') !== undefined && Number.isInteger(tz) && Math.abs(tz) <= 14 * 60) out.sync = resetMessages(out.serverTime, tz);
    return c.json(out);
  });

  r.post('/feed-token', async (c) => {
    if (!deps.feed) return apiError(c, 404, undefined, 'NOT_FOUND');
    const t = await deps.feed.issue(c);
    if (!t.ok) return apiError(c, t.status, undefined, authErrorCode(t.error));
    return c.json({ token: t.token, expiresAt: t.expiresAt });
  });

  r.use('/preview', appOnly);

  r.post('/preview', async (c) => {
    const b = await parseBody(c, z.object({ functionId: z.string().max(64), settings: z.record(z.string(), z.string().max(500)) }));
    if (b instanceof Response) return b;
    if (!findDefinition(b.functionId)) return apiError(c, 404, '없는 기능입니다.', 'UNKNOWN_FUNCTION');
    return c.json(await previewOne(b.functionId, b.settings, quotaCall(deps, c.get('keyringId'))));
  });

  return r;
}

// 앱(키링) 로그인 확인 미들웨어 (한곳). lookup·widgets 라우트가 같이 쓴다.

import type { Context, MiddlewareHandler } from 'hono';
import { apiError } from './respond';

/** 앱(키링) 로그인 확인 결과. 실패 코드: NO_TOKEN, TOKEN_INVALID, SESSION_* … */
export type AppAuthenticate = (c: Context) => Promise<{ ok: true; keyringId: string } | { ok: false; status: 401 | 403; error: string }>;

export type KeyringEnv = { Variables: { keyringId: string } };

/** NO_TOKEN도 TOKEN_INVALID로 알린다: 앱이 토큰을 갱신해 다시 시도한다 */
export const authErrorCode = (error: string) => (error === 'NO_TOKEN' ? 'TOKEN_INVALID' : error);

/**
 * 로그인한 키링만 통과 (c.var.keyringId). 확인 방법을 여러 개 주면 토큰이 맞지 않을 때만 다음 것을 시도한다
 * (예: access token, 안 되면 위젯 전용 토큰). 세션이 끊긴 경우 등은 바로 거절한다.
 */
export function requireApp(...auths: AppAuthenticate[]): MiddlewareHandler<KeyringEnv> {
  return async (c, next) => {
    let who: Awaited<ReturnType<AppAuthenticate>> = { ok: false, status: 401, error: 'NO_TOKEN' };
    for (const auth of auths) {
      who = await auth(c);
      if (who.ok || (who.error !== 'TOKEN_INVALID' && who.error !== 'NO_TOKEN')) break;
    }
    if (!who.ok) return apiError(c, who.status, undefined, authErrorCode(who.error));
    c.set('keyringId', who.keyringId);
    await next();
  };
}

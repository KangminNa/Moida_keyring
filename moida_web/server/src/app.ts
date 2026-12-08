import { authErrorCode, type AppAuthenticate } from './http/appAuth';
import { Hono, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { fail } from '@moida/shared';
import { adapters as defaultAdapters } from './adapters';
import type { ServerAdapter } from './adapters/types';
import { AdapterCache } from './cache';
import { AdapterRunner, adapterStatus } from './adapters/runner';
import { RateLimiter, ipAllowlist, onError, rateLimit } from './http/security';
import type { ConfigReader } from './settings/configs';
import type { SecretReader } from './settings/secrets';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const HEADERS = ['Content-Type', 'Authorization', 'X-Moida-Gate'];   // X-Moida-Gate: 임시 테스트 게이트 (app-api/gate.ts)

/** 요청 본문 크기 제한 — 한도는 관리자 설정(limits.requestBodyMaxKb)을 요청마다 읽는다 */
function bodyMax(configs: ConfigReader): MiddlewareHandler {
  return async (c, next) => {
    const kb = (await configs.get('limits')).requestBodyMaxKb;
    return bodyLimit({ maxSize: kb * 1024, onError: (cc) => cc.json({ error: 'PAYLOAD_TOO_LARGE', maxKb: kb }, 413) })(c, next);
  };
}

export type { AppAuthenticate };

export interface AppDeps {
  corsOrigins: string[];
  secrets: SecretReader;
  configs: ConfigReader;
  adapters?: Record<string, ServerAdapter>;
  cache?: AdapterCache;
  limiter?: RateLimiter;
  /** 어댑터 실행 (없으면 adapters·cache로 만든다). 위젯 만들기와 함께 쓰려면 밖에서 만들어 넘긴다 */
  runner?: AdapterRunner;
  /** 키링 위젯 (widgets/routes.ts): 서버가 만든 위젯을 앱 화면과 네이티브(백그라운드)에 준다 */
  widgets?: Hono<any>;
  /** 앱(WebView)용 API: 키링 등록·세션·이메일·설치 기능·문의 */
  appApi?: Hono<any>;
  /** 앱 로그인 확인 (어댑터 호출 한도용). 없으면(테스트) 확인하지 않는다 */
  authenticate?: AppAuthenticate;
  /** ⚠ 임시 테스트 게이트 (app-api/gate.ts): 관리자 로그인한 폰만 앱 API 사용. 출시 전에 지운다 */
  gate?: { middleware: MiddlewareHandler; routes: Hono<any> };
  /** 설정 화면용 검색: 버스 정류장·노선, 지하철 역·방면 (lookup/transit.ts) */
  lookup?: Hono<any>;
}

/**
 * 공개 서버 (앱이 부르는 곳). 관리자 API는 여기에 없다 — createAdminApp 참고.
 *  GET /health
 *  GET /config               공개 설정: app(원격 설정), terms(약관), inquiry(문의 규칙)
 *  GET /adapters/:name       어댑터 호출
 *  /keyrings/*, /auth/*, /inquiries/*   앱 API (app-api/routes.ts)
 */
export function createApp(deps: AppDeps) {
  const registry = deps.adapters ?? defaultAdapters;
  const cache = deps.cache ?? new AdapterCache();
  const limiter = deps.limiter ?? new RateLimiter();
  const runner = deps.runner ?? new AdapterRunner(registry, cache, deps.secrets, deps.configs);
  const app = new Hono();

  app.onError(onError);
  app.use('*', secureHeaders({ xFrameOptions: 'DENY', referrerPolicy: 'no-referrer', crossOriginResourcePolicy: 'cross-origin' }));
  app.use('*', cors({ origin: deps.corsOrigins, allowHeaders: HEADERS, allowMethods: METHODS, exposeHeaders: ['X-Moida-Gate'] }));
  app.use('*', rateLimit(limiter, 'pub', async () => (await deps.configs.get('limits')).publicRequestsPerMinute));
  app.use('*', bodyMax(deps.configs));
  if (deps.gate) {
    app.use('*', deps.gate.middleware);
    app.route('/gate', deps.gate.routes);
  }

  // 공개 서버에는 캐시 통계 같은 내부 정보를 내보내지 않는다
  app.get('/health', (c) => c.json({ ok: true }));

  app.get('/config', async (c) => {
    const [remote, terms, inquiry] = await Promise.all([deps.configs.get('app.remote'), deps.configs.get('terms'), deps.configs.get('inquiry')]);
    return c.json({
      app: remote,
      terms,
      inquiry: { categories: inquiry.categories, titleMaxLength: inquiry.titleMaxLength, bodyMaxLength: inquiry.bodyMaxLength },
    });
  });

  app.get('/adapters/:name', async (c) => {
    const name = c.req.param('name');
    if (!runner.has(name)) return c.json(fail('UNKNOWN_ADAPTER', 3600), 404);
    const limits = await deps.configs.get('limits');

    // 앱 로그인 확인 → 키링별 하루 호출 한도 (설정 limits.adaptersRequireAuth, adapterCallsPerKeyringPerDay)
    if (deps.authenticate) {
      const who = await deps.authenticate(c);
      if (!who.ok && (who.error !== 'NO_TOKEN' || limits.adaptersRequireAuth)) {
        return c.json(fail(authErrorCode(who.error), 60), who.status);
      }
      if (who.ok) {
        const over = await runner.takeQuota(limiter, who.keyringId);
        if (over) return c.json(over, 429);
      }
    }
    const res = await runner.call(name, c.req.query());
    return c.json(res, adapterStatus(res));
  });

  if (deps.lookup) app.route('/lookup', deps.lookup);
  if (deps.widgets) app.route('/widgets', deps.widgets);
  if (deps.appApi) app.route('/', deps.appApi);

  return app;
}


export interface AdminAppDeps {
  corsOrigins: string[];
  /** ADMIN_ALLOWED_IPS. 비우면 바인드 주소(기본 127.0.0.1)로만 제한 */
  allowedIps: string;
  configs: ConfigReader;
  /** /admin 하위 라우트 (admin/routes.ts) */
  admin: Hono<any>;
  /** 이상 접근 IP 차단·요청 수 제한 (admin/guard.ts). 없으면 끈다 */
  guard?: MiddlewareHandler;
}

/**
 * 관리자 서버 — 공개 서버와 다른 포트에서 따로 뜬다 (기본 127.0.0.1:8788).
 * 경로는 /admin/* 그대로라 관리자 화면 코드는 서버 주소만 다르다.
 */
export function createAdminApp(deps: AdminAppDeps) {
  const app = new Hono();
  app.onError(onError);
  app.use('*', ipAllowlist(deps.allowedIps));
  if (deps.guard) app.use('*', deps.guard);
  app.use(
    '*',
    secureHeaders({
      xFrameOptions: 'DENY',
      referrerPolicy: 'no-referrer',
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    }),
  );
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Cache-Control', 'no-store');
  });
  app.use('*', cors({ origin: deps.corsOrigins, allowHeaders: HEADERS, allowMethods: METHODS }));
  app.use('*', bodyMax(deps.configs));
  app.route('/admin', deps.admin);
  return app;
}

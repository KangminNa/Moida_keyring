import { serve } from '@hono/node-server';
import { adminRoutes } from './admin/routes';
import { SetupGate } from './admin/setup';
import { adapters } from './adapters';
import { appRoutes } from './app-api/routes';
import { authenticate } from './app-api/session';
import { createAdminApp, createApp } from './app';
import { AdapterCache } from './cache';
import { createDb } from './db/client';
import { env, splitList } from './env';
import { RateLimiter, safeErrorMessage, setTrustProxy } from './http/security';
import { createKv } from './infra/kv';
import { startCleanupScheduler } from './jobs/cleanup';
import { PushService } from './push/service';
import { LoginThrottle } from './admin/auth';
import { parseMasterKey } from './lib/crypto';
import { TokenSigner } from './lib/token';
import { Mailer } from './mail/mailer';
import { ConfigStore } from './settings/configs';
import { AdminGuard, adminGuard, securityLogger } from './admin/guard';
import { AppGate, gateMiddleware, gateRoutes } from './app-api/gate';
import { lookupRoutes } from './lookup/transit';
import { widgetRoutes } from './widgets/routes';
import { AdapterRunner } from './adapters/runner';
import { SecretStore } from './settings/secrets';
import type { Context } from 'hono';

if (!env.SECRETS_MASTER_KEY) {
  console.error('SECRETS_MASTER_KEY가 없습니다. .env에 넣어 주세요 (생성: openssl rand -base64 32)');
  process.exit(1);
}
setTrustProxy(env.TRUST_PROXY);

const db = createDb(env.DATABASE_URL);
const masterKey = parseMasterKey(env.SECRETS_MASTER_KEY);
const secrets = new SecretStore(db, masterKey);
const signer = new TokenSigner(masterKey);
// 네이티브 백그라운드 갱신용 위젯 토큰: 다른 키로 서명해 access token 자리에는 쓸 수 없다 (widgets/routes.ts)
const feedSigner = new TokenSigner(masterKey, 'widget-feed-token');
const FEED_TOKEN_DAYS = 30;
const configs = new ConfigStore(db);
const kv = createKv(env.REDIS_URL);   // Redis 또는 메모리
const cache = new AdapterCache(kv.kv);
const limiter = new RateLimiter(kv.kv);
const runner = new AdapterRunner(adapters, cache, secrets, configs);
const throttle = new LoginThrottle(kv.kv);
const guard = new AdminGuard(kv.kv);
const securityLog = securityLogger(db);
// ⚠ 임시 테스트 게이트 (출시 전에 지운다)
const appGate = new AppGate(db, kv.kv);
const gateOn = env.APP_GATE === 'admin';
const mailer = new Mailer(db, configs, secrets, env.MAIL_TRANSPORT);
const setup = new SetupGate(db, kv.kv);
const push = new PushService(db, configs, secrets);

try {
  const seeded = await secrets.seedFromEnv(env);
  if (seeded.length) console.log(`.env의 초기값을 DB로 옮겼습니다: ${seeded.join(', ')} (이제 .env의 SEED_* 값은 지워도 됩니다)`);
  await setup.prepare();   // 관리자가 없으면 설정 코드 출력
} catch (err) {
  console.error('DB에 연결하지 못했습니다. DB가 떠 있는지, 마이그레이션을 했는지 확인하세요 (moida_web에서 npm run dev).');
  console.error(safeErrorMessage(err));
}

const appAuthenticate = async (c: Context) => {
  const r = await authenticate(db, signer, c.req.header('authorization'));
  return r.ok ? ({ ok: true, keyringId: r.principal.keyringId } as const) : r;
};
const feedTokens = {
  async authenticate(c: Context) {
    const r = await authenticate(db, feedSigner, c.req.header('authorization'));
    return r.ok ? ({ ok: true, keyringId: r.principal.keyringId } as const) : r;
  },
  async issue(c: Context) {
    const r = await authenticate(db, signer, c.req.header('authorization'));
    if (!r.ok) return r;
    const expiresAt = Math.floor(Date.now() / 1000) + FEED_TOKEN_DAYS * 86400;
    const { sessionId: sid, keyringId: kid, phoneId: pid } = r.principal;
    return { ok: true, token: feedSigner.sign({ sid, kid, pid, exp: expiresAt }), expiresAt } as const;
  },
};

// ---- 공개 서버: 앱이 부르는 API. /admin은 없다 ----
const publicApp = createApp({
  corsOrigins: splitList(env.CORS_ORIGINS),
  secrets,
  configs,
  cache,
  limiter,
  appApi: appRoutes({ db, configs, mailer, signer, limiter }),
  gate: gateOn
    ? { middleware: gateMiddleware(appGate), routes: gateRoutes({ db, gate: appGate, throttle, configs, log: securityLog, enabled: true }) }
    : { middleware: async (_c, next) => next(), routes: gateRoutes({ db, gate: appGate, throttle, configs, log: securityLog, enabled: false }) },
  authenticate: appAuthenticate,
  lookup: lookupRoutes({ kv: kv.kv, secrets, configs, limiter, authenticate: appAuthenticate }),
  runner,
  widgets: widgetRoutes({ db, kv: kv.kv, runner, limiter, authenticate: appAuthenticate, feed: feedTokens }),
});
const publicServer = serve({ fetch: publicApp.fetch, port: env.PORT, hostname: env.HOST }, (info) => {
  console.log(`app API    http://${env.HOST}:${info.port} (mail: ${env.MAIL_TRANSPORT}, trust proxy: ${env.TRUST_PROXY}, kv: ${kv.status().backend}, gate: ${env.APP_GATE})`);
});

// ---- 관리자 서버: 다른 포트, 기본은 이 컴퓨터(127.0.0.1)에서만 ----
const adminApp = createAdminApp({
  corsOrigins: splitList(env.ADMIN_CORS_ORIGINS),
  allowedIps: env.ADMIN_ALLOWED_IPS,
  configs,
  guard: adminGuard({ guard, limiter, configs, log: securityLog }),
  admin: adminRoutes({ db, secrets, configs, mailer, cache, setup, throttle, kvStatus: kv.status, kv: kv.kv, push, securityLog, guard, adapterNames: Object.keys(adapters) }),
});
const adminServer = serve({ fetch: adminApp.fetch, port: env.ADMIN_PORT, hostname: env.ADMIN_HOST }, (info) => {
  const local = ['127.0.0.1', 'localhost', '::1'].includes(env.ADMIN_HOST);
  console.log(
    `admin API  http://${env.ADMIN_HOST}:${info.port}` +
      (env.ADMIN_ALLOWED_IPS ? ` (허용 IP: ${env.ADMIN_ALLOWED_IPS})` : '') +
      (!local && !env.ADMIN_ALLOWED_IPS ? '  ⚠ 바깥에 열려 있는데 ADMIN_ALLOWED_IPS가 비어 있습니다' : ''),
  );
});

// ---- 정기 정리 작업 (보관 기간 지난 데이터). 매일 설정한 시각에, 서버 여러 대여도 한 대만 ----
const stopCleanup = startCleanupScheduler(db, configs, kv.kv);

// ---- 종료 (Docker는 SIGTERM으로 멈춘다): 새 요청을 받지 않고 연결을 정리한 뒤 종료 ----
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log(`${sig} — 서버를 멈춥니다`);
    stopCleanup();
    publicServer.close();
    adminServer.close();
    void kv.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

// 차단된 IP 풀기 (서버 터미널에서). 관리자 화면에 들어갈 수 없을 때 쓴다.
// 사용: npm run admin:unblock -- 203.0.113.7
//   Docker: docker compose exec server npm run admin:unblock -- 203.0.113.7
// 이상 접근 차단, 그 IP의 로그인 잠금·설정 코드 잠금을 모두 풀고 감사 로그에 남긴다.
// (이메일 기준 로그인 잠금은 잠금 시간이 지나면 풀린다)

import { Redis } from 'ioredis';
import { createDb } from '../src/db/client';
import { adminAuditLogs } from '../src/db/schema';
import { env } from '../src/env';
import { RedisKv } from '../src/infra/kv';
import { AdminGuard } from '../src/admin/guard';

const ip = process.argv[2]?.trim();
if (!ip) {
  console.error('사용: npm run admin:unblock -- <IP>');
  process.exit(1);
}
if (!env.REDIS_URL) {
  console.error('REDIS_URL이 없습니다. 메모리 저장소를 쓰는 중이면 서버를 다시 시작하면 차단이 풀립니다.');
  process.exit(1);
}

const redis = new Redis(env.REDIS_URL);
await new AdminGuard(new RedisKv(redis)).unblock(ip);
await redis.quit();

const db = createDb(env.DATABASE_URL);
await db.insert(adminAuditLogs).values({ action: 'security.ip_unblocked', targetType: 'ip', targetId: ip, detail: { by: 'terminal' } });
console.log(`차단을 풀었습니다: ${ip}`);
process.exit(0);

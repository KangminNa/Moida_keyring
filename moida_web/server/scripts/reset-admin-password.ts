// 관리자 비밀번호 재설정 (서버 터미널에서만). 다른 owner가 없어 화면에서 재설정할 수 없을 때 쓴다.
// 사용: npm run admin:reset-password -- --email you@example.com
// - 새 비밀번호는 실행 중에 입력받는다 (셸 기록에 남지 않도록)
// - 그 계정의 로그인 세션은 모두 끊고, 비활성화된 계정이면 다시 활성화할지 묻는다
// - 감사 로그에 남긴다

import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { and, eq, isNull } from 'drizzle-orm';
import { createDb } from '../src/db/client';
import { adminSessions, admins } from '../src/db/schema';
import { writeAudit } from '../src/admin/audit';
import { env } from '../src/env';
import { hashPassword, passwordProblem } from '../src/lib/crypto';
import { ConfigStore } from '../src/settings/configs';

const { values } = parseArgs({ options: { email: { type: 'string' } } });
const email = values.email?.trim().toLowerCase();
if (!email) {
  console.error('사용: npm run admin:reset-password -- --email you@example.com');
  process.exit(1);
}

const db = createDb(env.DATABASE_URL);
const [a] = await db.select().from(admins).where(eq(admins.email, email)).limit(1);
if (!a) {
  const list = await db.select({ email: admins.email, role: admins.role }).from(admins);
  console.error(`그런 관리자가 없습니다: ${email}`);
  if (list.length) console.error(`있는 관리자: ${list.map((x) => `${x.email}(${x.role})`).join(', ')}`);
  else console.error('관리자가 한 명도 없습니다. npm run dev 후 관리자 화면의 초기 설정을 이용하세요.');
  process.exit(1);
}

const minLength = (await new ConfigStore(db).get('auth.admin')).passwordMinLength;
const rl = createInterface({ input: process.stdin, output: process.stdout });
const password = await rl.question(`새 비밀번호 (${minLength}자 이상, 영문+숫자): `);
const confirm = await rl.question('새 비밀번호 확인: ');
let reactivate = false;
if (a.status !== 'active') {
  reactivate = (await rl.question('비활성화된 계정입니다. 다시 활성화할까요? (y/N): ')).trim().toLowerCase() === 'y';
}
rl.close();

if (password !== confirm) {
  console.error('비밀번호 확인이 맞지 않습니다.');
  process.exit(1);
}
const problem = passwordProblem(password, minLength);
if (problem) {
  console.error(problem);
  process.exit(1);
}

await db
  .update(admins)
  .set({ passwordHash: await hashPassword(password), ...(reactivate ? { status: 'active' } : {}) })
  .where(eq(admins.id, a.id));
const revoked = await db
  .update(adminSessions)
  .set({ revokedAt: new Date() })
  .where(and(eq(adminSessions.adminId, a.id), isNull(adminSessions.revokedAt)))
  .returning({ id: adminSessions.id });
await writeAudit(db, {
  action: 'auth.password_reset_cli',
  adminId: a.id,
  adminEmail: a.email,
  target: { type: 'admin', id: a.id },
  detail: { reactivated: reactivate, sessionsRevoked: revoked.length },
});

console.log(`비밀번호를 바꿨습니다: ${a.email} (${a.role})${reactivate ? ', 계정 다시 활성화' : ''}. 기존 로그인 ${revoked.length}개를 끊었습니다.`);
process.exit(0);

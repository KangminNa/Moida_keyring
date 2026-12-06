// 첫 관리자(owner) 만들기. 이후 관리자는 콘솔의 [관리자 계정]에서 추가한다.
// 사용: npm run admin:create -- --email you@example.com --name 홍길동 [--role owner]
// 비밀번호는 실행 중에 입력받는다 (셸 기록에 남지 않도록).

import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { createDb } from '../src/db/client';
import { admins } from '../src/db/schema';
import { env } from '../src/env';
import { hashPassword, passwordProblem } from '../src/lib/crypto';
import { ConfigStore } from '../src/settings/configs';

const { values } = parseArgs({
  options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'owner' } },
});
const email = values.email?.trim().toLowerCase();
const name = values.name?.trim();
const role = values.role ?? 'owner';
if (!email || !name || !['owner', 'operator', 'viewer'].includes(role)) {
  console.error('사용: npm run admin:create -- --email you@example.com --name 이름 [--role owner|operator|viewer]');
  process.exit(1);
}

const db = createDb(env.DATABASE_URL);
const minLength = (await new ConfigStore(db).get('auth.admin')).passwordMinLength;

const rl = createInterface({ input: process.stdin, output: process.stdout });
const password = await rl.question(`비밀번호 (${minLength}자 이상, 영문+숫자): `);
rl.close();
const problem = passwordProblem(password, minLength);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const [exists] = await db.select({ id: admins.id }).from(admins).where(eq(admins.email, email)).limit(1);
if (exists) {
  console.error('이미 있는 이메일입니다.');
  process.exit(1);
}
await db.insert(admins).values({ email, name, role, passwordHash: await hashPassword(password) });
console.log(`관리자를 만들었습니다: ${email} (${role})`);
process.exit(0);

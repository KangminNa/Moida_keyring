// .env 준비: 없으면 .env.example로 만들고, SECRETS_MASTER_KEY가 비어 있으면 새로 만들어 채운다.
// 이미 들어 있는 값은 절대 바꾸지 않는다 (키를 바꾸면 저장된 비밀값을 못 읽으므로).

import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const ENV = '.env';

if (!existsSync(ENV)) {
  copyFileSync('.env.example', ENV);
  console.log('[env] .env.example로 .env를 만들었습니다.');
}

const text = readFileSync(ENV, 'utf8');
const m = /^SECRETS_MASTER_KEY=(.*)$/m.exec(text);
if (!m) {
  writeFileSync(ENV, `${text.trimEnd()}\nSECRETS_MASTER_KEY=${randomBytes(32).toString('base64')}\n`);
  console.log('[env] SECRETS_MASTER_KEY를 새로 만들어 추가했습니다. 안전하게 보관하세요.');
} else if (!m[1].trim()) {
  writeFileSync(ENV, text.replace(/^SECRETS_MASTER_KEY=.*$/m, `SECRETS_MASTER_KEY=${randomBytes(32).toString('base64')}`));
  console.log('[env] 비어 있던 SECRETS_MASTER_KEY를 채웠습니다. 안전하게 보관하세요.');
}

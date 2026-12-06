// 비밀번호 해시, 토큰, 비밀값 암호화. Node 내장 crypto만 사용 (네이티브 의존성 없음).

import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// ---- 비밀번호: scrypt ----
// 저장 형식: scrypt$N$r$p$salt(base64)$hash(base64)

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function scryptAsync(password: string, salt: Buffer, N: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keylen);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, r, p, saltB64, keyB64] = stored.split('$');
  if (algo !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scryptAsync(password, Buffer.from(saltB64, 'base64'), Number(n), Number(r), Number(p), expected.length);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** 비밀번호 규칙: minLength자 이상(관리자 설정 auth.admin.passwordMinLength), 영문·숫자 포함 */
export function passwordProblem(password: string, minLength = 10): string | null {
  if (password.length < minLength) return `비밀번호는 ${minLength}자 이상이어야 합니다.`;
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return '비밀번호에 영문과 숫자를 모두 넣어 주세요.';
  return null;
}

// ---- 토큰 ----

/** 추측 불가능한 토큰 (base64url, 32바이트) */
export const newToken = () => randomBytes(32).toString('base64url');

/** 토큰·코드는 DB에 해시만 저장 */
export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');

// ---- 비밀값 암호화: AES-256-GCM ----

export interface Sealed {
  ciphertext: string;
  iv: string;
  tag: string;
}

export function parseMasterKey(b64: string): Buffer {
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new Error('SECRETS_MASTER_KEY must be 32 bytes (base64). Generate: openssl rand -base64 32');
  return key;
}

export function seal(plaintext: string, key: Buffer): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

export function unseal(s: Sealed, key: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(s.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(s.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(s.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

/** 화면 표시용: 끝 4자리 */
export const last4 = (s: string) => (s.length <= 4 ? '••••' : s.slice(-4));

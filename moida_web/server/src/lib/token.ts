// 앱 access token: base64url(payload).base64url(HMAC-SHA256)
// 서명 키는 SECRETS_MASTER_KEY에서 HKDF로 파생 (별도 비밀값·JWT 라이브러리 불필요).
// 세션이 끊겼는지는 서명과 별개로 매 요청 DB에서 확인한다 (키링당 폰 1대 → 즉시 끊김 반영).

import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

export interface AccessPayload {
  sid: string;   // keyring_sessions.id
  kid: string;   // keyring id
  pid: string;   // phone id
  exp: number;   // epoch 초
}

export class TokenSigner {
  private readonly key: Buffer;

  constructor(masterKey: Buffer, purpose = 'app-access-token') {
    this.key = Buffer.from(hkdfSync('sha256', masterKey, Buffer.from('moida'), Buffer.from(purpose), 32));
  }

  sign(payload: AccessPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${this.mac(body)}`;
  }

  /** 서명이 맞고 만료 전이면 payload, 아니면 null */
  verify(token: string, nowSec = Math.floor(Date.now() / 1000)): AccessPayload | null {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = Buffer.from(this.mac(body));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AccessPayload;
      if (typeof p.exp !== 'number' || p.exp <= nowSec) return null;
      if (!p.sid || !p.kid || !p.pid) return null;
      return p;
    } catch {
      return null;
    }
  }

  private mac(body: string): string {
    return createHmac('sha256', this.key).update(body).digest('base64url');
  }
}

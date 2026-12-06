// FCM HTTP v1 발송기.
//   서비스 계정 JSON(관리자 화면 > API 키 > FCM_SERVICE_ACCOUNT)으로 JWT를 만들어 구글 OAuth 토큰을 받고,
//   POST https://fcm.googleapis.com/v1/projects/{project_id}/messages:send 로 한 건씩 보낸다.
// 외부 라이브러리 없이 node:crypto만 쓴다 (firebase-admin은 무겁고 필요한 건 이것뿐).

import { createSign } from 'node:crypto';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri: string;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const TIMEOUT = 10_000;

/** 관리자가 붙여 넣은 JSON 확인. 잘못됐으면 이유를 담아 throw */
export function parseServiceAccount(raw: string): ServiceAccount {
  let j: Partial<ServiceAccount> & { type?: string };
  try {
    j = JSON.parse(raw);
  } catch {
    throw new Error('JSON 형식이 아닙니다. 서비스 계정 키 파일 내용 전체를 붙여 넣으세요.');
  }
  if (j.type && j.type !== 'service_account') throw new Error(`서비스 계정 키가 아닙니다 (type: ${j.type}). google-services.json이 아니라 "새 비공개 키"로 받은 파일이어야 합니다.`);
  for (const k of ['project_id', 'client_email', 'private_key'] as const) {
    if (!j[k]) throw new Error(`${k} 항목이 없습니다.`);
  }
  return { project_id: j.project_id!, client_email: j.client_email!, private_key: j.private_key!, token_uri: j.token_uri || DEFAULT_TOKEN_URI };
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** 구글 OAuth용 JWT (RS256) */
export function signJwt(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri, iat: nowSec, exp: nowSec + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa.private_key, 'base64url');
  return `${head}.${claims}.${sig}`;
}

export interface PushMessage {
  title: string;
  body: string;
  /** 앱으로 전달되는 값 (모두 문자열이어야 함 — FCM 규칙) */
  data: Record<string, string>;
  androidChannelId: string;
}

export type SendResult = { ok: true } | { ok: false; invalidToken: boolean; error: string };

export class FcmClient {
  private token: { value: string; until: number } | null = null;
  private readonly sa: ServiceAccount;

  constructor(serviceAccountJson: string, private readonly fetchFn: typeof fetch = fetch) {
    this.sa = parseServiceAccount(serviceAccountJson);
  }

  get projectId() {
    return this.sa.project_id;
  }

  /** 액세스 토큰 (만료 5분 전까지 재사용) */
  async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const res = await this.fetchFn(this.sa.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signJwt(this.sa) }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !j.access_token) throw new Error(`구글 인증 실패 (${res.status}): ${j.error_description ?? j.error ?? '서비스 계정 키를 확인하세요'}`);
    this.token = { value: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 300) * 1000 };
    return j.access_token;
  }

  /**
   * 한 기기에 보내기. 429/5xx는 한 번 다시 시도.
   * validateOnly=true면 실제로 보내지 않고 요청만 검사 (키 테스트용).
   */
  async send(deviceToken: string, m: PushMessage, validateOnly = false): Promise<SendResult> {
    const body = JSON.stringify({
      validate_only: validateOnly,
      message: {
        token: deviceToken,
        notification: { title: m.title, body: m.body },
        data: m.data,
        android: { priority: 'high', notification: { channel_id: m.androidChannelId } },
        apns: { payload: { aps: { sound: 'default' } } },
      },
    });
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchFn(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.sa.project_id)}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(TIMEOUT),
      });
      if (res.ok) return { ok: true };
      if (res.status === 401) this.token = null; // 토큰 만료 → 다음 시도에서 새로
      if ((res.status === 429 || res.status >= 500 || res.status === 401) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      const j = (await res.json().catch(() => ({}))) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } };
      const code = j.error?.details?.find((d) => d.errorCode)?.errorCode ?? j.error?.status ?? `HTTP_${res.status}`;
      // 앱 삭제·토큰 만료 → 다시는 보내지 않도록 지운다
      const invalidToken = code === 'UNREGISTERED' || (code === 'INVALID_ARGUMENT' && /registration token/i.test(j.error?.message ?? ''));
      return { ok: false, invalidToken, error: `${code}: ${(j.error?.message ?? '').slice(0, 120)}` };
    }
  }
}

/** 동시 n개씩 처리 */
export async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < items.length) await fn(items[i++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

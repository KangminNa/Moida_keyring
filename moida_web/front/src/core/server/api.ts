// 서버 앱 API 클라이언트 (moida_web/server/src/app-api/routes.ts)
// - access token이 곧 만료되면 먼저 갱신, 401 TOKEN_INVALID면 한 번 갱신 후 재시도
// - 세션이 끊겼으면(SESSION_REPLACED 등) 저장된 세션을 지우고 onSessionLost로 알린다

import { fail, type AdapterParams, type AdapterResponse } from '@moida/shared';
import type { SessionStore, Tokens } from './session';
import { GATE_HEADER, gateToken, onGateRejected } from './gate';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** 세션을 잃는 오류: 화면을 등록·안내 쪽으로 보낸다 */
const SESSION_LOST = new Set(['SESSION_REPLACED', 'SESSION_REVOKED', 'SESSION_EXPIRED', 'SESSION_INVALID', 'KEYRING_SUSPENDED']);

export interface PublicConfig {
  app: {
    minAppVersion: string;
    notice: { text: string; level: 'info' | 'warn' } | null;
    maintenance: { on: boolean; message: string };
    features: Record<string, boolean>;
    noticePollMinutes: number;
  };
  terms: { version: string; required: string[]; termsUrl: string; privacyUrl: string };
  inquiry: { categories: { id: string; label: string }[]; titleMaxLength: number; bodyMaxLength: number };
}

export interface ClaimResult extends Tokens {
  keyringId: string;
  restored: boolean;
  name: string;
  email: string | null;
  emailVerified: boolean;
  installedCount: number;
}

export interface ServerFunction {
  id: string;
  functionId: string;
  functionVersion: number;
  settings: Record<string, unknown>;
  enabled: boolean;
  slot: number;
  sortOrder: number;
}

export interface MyInquiry {
  id: number;
  category: string;
  title: string;
  body: string;
  status: 'open' | 'in_progress' | 'answered' | 'closed';
  createdAt: string;
  messages: { author: 'user' | 'admin'; body: string; createdAt: string }[];
}

export interface AppNotice {
  id: number;
  title: string;
  body: string;
  level: 'info' | 'important';
  showOnKeyring: boolean;
  keyringText: string | null;
  publishedAt: string | null;
  read: boolean;
}

export interface BusStop {
  arsId: string;
  name: string;
  /** 다음 정류장 (같은 이름 정류장이 길 양쪽에 있을 때 방향 구분) */
  nextStop: string;
  routes: { route: string; direction: string }[];
}

export interface SubwayLine {
  line: string;
  label: string;
  directions: { dir: string; label: string }[];
}

export class ServerApi {
  private refreshing: Promise<void> | null = null;

  constructor(
    readonly baseUrl: string,
    private readonly session: SessionStore,
    private readonly onSessionLost: (code: string) => void,
  ) {}

  // ---- 공개 ----

  config() {
    return this.call<PublicConfig>('GET', '/config', undefined, false);
  }

  claim(body: {
    serial: string;
    claimSecret: string;
    phone: { id: string; platform: string; appVersion: string };
    keyring: { hwModel: string; fwVersion: string; display: string };
    name?: string;
    agreements: { kind: string; version: string; agreed: boolean }[];
  }) {
    return this.call<ClaimResult>('POST', '/keyrings/claim', body, false);
  }

  // ---- 로그인 필요 ----

  me() {
    return this.call<{ id: string; serial: string; name: string; email: string | null; emailVerified: boolean; marketingOptIn: boolean }>('GET', '/keyrings/me');
  }
  updateMe(body: { name?: string; marketingOptIn?: boolean }) {
    return this.call<{ ok: true }>('PATCH', '/keyrings/me', body);
  }
  resetKeyring() {
    return this.call<{ ok: true }>('DELETE', '/keyrings/me');
  }
  logout() {
    return this.call<{ ok: true }>('POST', '/auth/logout');
  }
  sendEmailCode(email: string) {
    return this.call<{ sentTo: string; expiresAt: string; resendAfter: number; length: number }>('PUT', '/keyrings/me/email', { email });
  }
  verifyEmail(code: string) {
    return this.call<{ ok: true; email: string }>('POST', '/keyrings/me/email/verify', { code });
  }
  getFunctions() {
    return this.call<{ items: ServerFunction[] }>('GET', '/keyrings/me/functions');
  }
  putFunctions(items: (Omit<ServerFunction, 'id' | 'sortOrder'> & { id?: string; sortOrder?: number })[]) {
    return this.call<{ ok: true; count: number }>('PUT', '/keyrings/me/functions', { items });
  }
  sendInquiry(body: { category: string; title: string; body: string; context: Record<string, string | number | boolean> }) {
    return this.call<{ id: number }>('POST', '/inquiries', body);
  }
  myInquiries() {
    return this.call<{ items: MyInquiry[] }>('GET', '/inquiries/mine');
  }

  notices() {
    return this.call<{ items: AppNotice[] }>('GET', '/notices');
  }
  readNotices(ids: number[]) {
    return this.call<{ ok: true; count: number }>('POST', '/notices/read', { ids });
  }

  /** FCM 토큰 등록 (null = 알림 끔/등록 해제) */
  setPushToken(token: string | null, platform: 'android' | 'ios') {
    return this.call<{ ok: true }>('PUT', '/phones/me/push', { token, platform });
  }

  /** 서버 어댑터 호출 (로그인 필요, 키링별 하루 한도). 오류도 어댑터 응답 형식으로 돌려준다 */
  async adapter(name: string, params: AdapterParams): Promise<AdapterResponse> {
    try {
      return await this.call<AdapterResponse>('GET', `/adapters/${encodeURIComponent(name)}?${new URLSearchParams(params)}`);
    } catch (e) {
      if (e instanceof ApiError) {
        const ttl = typeof e.data.ttl === 'number' ? e.data.ttl : 60;
        return { ...fail(e.code, ttl), data: e.data.data as Record<string, unknown> | undefined };
      }
      throw e;
    }
  }

  // ---- 설정 화면 검색 (로그인 필요) ----

  busStops(q: string) {
    return this.call<{ items: BusStop[]; more?: number }>('GET', `/lookup/bus/stops?q=${encodeURIComponent(q)}`);
  }
  busStop(arsId: string) {
    return this.call<BusStop>('GET', `/lookup/bus/stops/${encodeURIComponent(arsId)}`);
  }
  subwayStation(q: string) {
    return this.call<{ station: string; lines: SubwayLine[] }>('GET', `/lookup/subway/stations?q=${encodeURIComponent(q)}`);
  }

  // ---- 내부 ----

  private async call<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    if (auth) await this.ensureAccess();
    let res = await this.raw(method, path, body, auth);
    if (auth && res.status === 401) {
      const data = await res.clone().json().catch(() => ({}));
      if (data.error === 'TOKEN_INVALID') {
        await this.refresh();
        res = await this.raw(method, path, body, auth);
      }
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const code = String(data.error ?? `HTTP_${res.status}`);
      if (auth && SESSION_LOST.has(code)) this.lose(code);
      throw new ApiError(res.status, code, data);
    }
    return data as T;
  }

  private async raw(method: string, path: string, body: unknown, auth: boolean): Promise<Response> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    // ⚠ 임시 테스트 게이트 (core/server/gate.ts)
    const gate = gateToken.get();
    if (gate) headers[GATE_HEADER] = gate;
    if (auth) {
      const a = this.session.accessToken();
      if (a) headers.Authorization = `Bearer ${a.token}`;
    }
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch {
      throw new ApiError(0, 'NETWORK');
    }
    if (res.status === 401 && res.headers.get(GATE_HEADER) === 'required') {
      onGateRejected();
      throw new ApiError(401, 'GATE_REQUIRED');
    }
    return res;
  }

  /** access token이 없거나 30초 안에 만료되면 갱신 */
  private async ensureAccess() {
    const a = this.session.accessToken();
    if (a && a.exp * 1000 - Date.now() > 30_000) return;
    await this.refresh();
  }

  private refresh(): Promise<void> {
    // 동시에 여러 요청이 와도 갱신은 한 번만 (refresh token은 한 번 쓰면 바뀐다)
    this.refreshing ??= (async () => {
      try {
        const s = this.session.get();
        if (!s) {
          this.lose('NO_SESSION');
          throw new ApiError(401, 'NO_SESSION');
        }
        const res = await this.raw('POST', '/auth/refresh', { refreshToken: s.refreshToken }, false);
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) {
          const code = String(data.error ?? `HTTP_${res.status}`);
          if (res.status === 401 || res.status === 403) this.lose(code);
          throw new ApiError(res.status, code, data);
        }
        this.session.rotate(data as unknown as Tokens);
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  private lose(code: string) {
    this.session.clear();
    this.onSessionLost(code);
  }
}

// 앱 세션 저장 (docs/APP_DESIGN.md §3)
// - 기기 UUID: 앱 설치마다 하나
// - refresh token: 저장소 (브릿지가 생기면 Keystore/Keychain으로)
// - access token: 메모리에만
// 지금 저장소는 WebView localStorage (KeyValueStorage). 주소(origin)가 바뀌면 따로 저장되는 점에 주의.

import type { KeyValueStorage } from '../store';

const PHONE_KEY = 'moida.phoneId';
const SESSION_KEY = 'moida.session.v1';

export interface StoredSession {
  keyringId: string;
  name: string;
  email: string | null;          // 가린 이메일 (ka***@…)
  emailVerified: boolean;
  refreshToken: string;
  refreshExpiresAt: number;      // epoch 초
}

export interface Tokens {
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
}

export class SessionStore {
  private access: { token: string; exp: number } | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly storage: KeyValueStorage) {}

  phoneId(): string {
    let id = this.storage.getItem(PHONE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      this.storage.setItem(PHONE_KEY, id);
    }
    return id;
  }

  get(): StoredSession | null {
    const raw = this.storage.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      const s = JSON.parse(raw) as StoredSession;
      return s.refreshExpiresAt * 1000 > Date.now() ? s : null;
    } catch {
      return null;
    }
  }

  accessToken(): { token: string; exp: number } | null {
    return this.access;
  }

  /** 등록 직후 */
  start(info: Omit<StoredSession, 'refreshToken' | 'refreshExpiresAt'>, tokens: Tokens) {
    this.access = { token: tokens.accessToken, exp: tokens.accessExpiresAt };
    this.write({ ...info, refreshToken: tokens.refreshToken, refreshExpiresAt: tokens.refreshExpiresAt });
  }

  /** 토큰 갱신 */
  rotate(tokens: Tokens) {
    const s = this.get();
    if (!s) return;
    this.access = { token: tokens.accessToken, exp: tokens.accessExpiresAt };
    this.write({ ...s, refreshToken: tokens.refreshToken, refreshExpiresAt: tokens.refreshExpiresAt });
  }

  /** 이름·이메일 등 화면 정보 갱신 */
  patch(p: Partial<Omit<StoredSession, 'refreshToken' | 'refreshExpiresAt'>>) {
    const s = this.get();
    if (s) this.write({ ...s, ...p });
  }

  clear() {
    this.access = null;
    this.storage.removeItem(SESSION_KEY);
    this.emit();
  }

  subscribe(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private write(s: StoredSession) {
    this.storage.setItem(SESSION_KEY, JSON.stringify(s));
    this.emit();
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }
}

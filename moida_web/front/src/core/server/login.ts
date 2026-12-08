// 로그인(키링 등록) 상태가 바뀔 때만 알린다 (토큰 갱신처럼 세션 내용만 바뀐 경우는 무시).
// 로그인에 따라 켜고 끄는 것들(위젯 소스·백그라운드 갱신 토큰)을 main.tsx 한곳에서 묶는다.

import type { SessionStore } from './session';

export interface LoginAware {
  onLogin(): void;
  onLogout(): void;
}

export class LoginWatcher {
  private loggedIn = false;
  private unsub: (() => void) | null = null;

  constructor(
    private readonly session: SessionStore,
    private readonly parts: LoginAware[],
  ) {}

  /** 지금 로그인돼 있으면 onLogin, 그 뒤로는 바뀔 때마다 */
  start() {
    if (this.unsub) return;
    this.unsub = this.session.subscribe(() => this.check());
    this.check();
  }

  stop() {
    this.unsub?.();
    this.unsub = null;
  }

  private check() {
    const now = !!this.session.get();
    if (now === this.loggedIn) return;
    this.loggedIn = now;
    for (const p of this.parts) now ? p.onLogin() : p.onLogout();
  }
}

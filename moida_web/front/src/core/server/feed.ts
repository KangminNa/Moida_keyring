// 네이티브 백그라운드 갱신 (docs/ARCHITECTURE.md D2, docs/BRIDGE.md widgets.*)
// 앱이 백그라운드에 있으면 네이티브(KeyringService)가 서버 GET /widgets를 받아 키링에 보낸다.
// 그러려면 네이티브가 서버를 부를 수 있어야 하므로, 위젯 전용 토큰(POST /widgets/feed-token, 30일)을 받아 넘겨준다.
// refresh token은 넘기지 않는다: 웹과 네이티브가 같이 쓰면 서로 교체해 세션이 끊긴다.
// 앱을 켤 때마다·로그인할 때마다 새로 넘긴다 (같은 키링을 다시 등록하면 이전 토큰은 못 쓰므로).
// 네이티브 브릿지가 없으면(브라우저) 아무것도 하지 않는다.

import type { NativeBridge } from '../bridge/native';
import type { ServerApi } from './api';
import { gateToken } from './gate';

/**
 * 네이티브에 넘길 서버 주소. 네이티브는 페이지 주소를 모르니 항상 절대 주소로 바꾼다.
 * 운영 빌드는 API가 같은 출처라 baseUrl이 ""(→ fetch('/widgets'))이므로, 웹의 fetch와 같은 규칙으로 페이지 주소에 맞춰 푼다.
 * 끝의 '/'는 뗀다 (네이티브가 baseUrl + "/widgets"로 붙인다).
 */
export function absoluteBaseUrl(baseUrl: string, pageUrl: string): string {
  return new URL(baseUrl || '/', pageUrl).href.replace(/\/+$/, '');
}

export class BackgroundFeed {
  private configured = false;
  private busy = false;

  constructor(
    private readonly bridge: NativeBridge,
    private readonly api: Pick<ServerApi, 'baseUrl' | 'feedToken'>,
    private readonly pageUrl: () => string = () => location.href,
  ) {
    // 네이티브가 서버에서 토큰을 거절당하면(세션 끊김 등) 다시 받는다
    bridge.on('widgets.tokenInvalid', () => {
      this.configured = false;
      void this.ensure();
    });
  }

  /** 세션이 있을 때: 이번 실행에서 아직 안 넘겼으면 토큰을 받아 넘긴다 */
  async ensure() {
    if (!this.bridge.available || this.configured || this.busy) return;
    this.busy = true;
    try {
      const t = await this.api.feedToken();
      const baseUrl = absoluteBaseUrl(this.api.baseUrl, this.pageUrl());
      await this.bridge.call('widgets.configure', { baseUrl, token: t.token, expiresAt: t.expiresAt, gate: gateToken.get() });
      this.configured = true;
    } catch (e) {
      console.warn('백그라운드 갱신 토큰을 넘기지 못함 (다음에 다시 시도)', e);
    } finally {
      this.busy = false;
    }
  }

  /** 등록 해제·세션 끊김: 네이티브가 더는 서버를 부르지 않게 */
  async clear() {
    this.configured = false;
    if (this.bridge.available) await this.bridge.call('widgets.configure', { token: null }).catch(() => undefined);
  }
}

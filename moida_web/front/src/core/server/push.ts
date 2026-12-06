// 푸시 알림 (앱 쪽). 실제 FCM은 네이티브가 하고, 여기서는
//   · 키링 등록(세션)이 있으면 알림 권한 요청 → 토큰 받아 서버에 등록
//   · 토큰이 바뀌면(push.tokenRefresh) 다시 등록
//   · 푸시를 눌러 앱이 열리면(push.opened) 알림 화면으로
//   · 앱이 켜진 채 푸시가 오면(push.received) 알림 목록을 새로 받음 (키링 표시도 거기서)
//   · 등록 해제할 때 서버 토큰을 지움
// 네이티브 브릿지가 없으면(브라우저) 아무것도 하지 않는다.

import type { NativeBridge } from '../bridge/native';
import type { KeyValueStorage } from '../store';
import type { ServerApi } from './api';

const SENT_KEY = 'moida.pushToken';   // 마지막으로 서버에 보낸 토큰 (같으면 다시 안 보냄)

export type PushPermission = 'granted' | 'denied' | 'unavailable';

export interface PushHooks {
  /** 알림을 눌러 열었을 때 */
  onOpened(data: Record<string, string>): void;
  /** 앱이 켜져 있을 때 받은 푸시 */
  onReceived(data: Record<string, string>): void;
}

export class PushService {
  private offs: (() => void)[] = [];
  private running = false;
  permission: PushPermission = 'unavailable';

  constructor(
    private readonly bridge: NativeBridge,
    private readonly api: ServerApi,
    private readonly storage: KeyValueStorage,
    private readonly hooks: PushHooks,
  ) {
    // 푸시를 눌러 앱이 처음 열린 경우도 받도록 리스너는 처음부터 단다
    this.bridge.on('push.opened', (d) => this.hooks.onOpened(asData(d)));
    this.bridge.on('push.received', (d) => this.hooks.onReceived(asData(d)));
  }

  get available() {
    return this.bridge.available;
  }

  /** 앱 화면이 준비됐음을 알려 쌓여 있던 이벤트(push.opened 등)를 받는다 */
  async ready() {
    if (this.available) await this.bridge.call('app.ready').catch(() => undefined);
  }

  /** 세션이 생기면 호출 */
  async start() {
    if (!this.available || this.running) return;
    this.running = true;
    this.offs.push(this.bridge.on('push.tokenRefresh', (d) => void this.register((d as { token?: string })?.token ?? null)));
    // 앱을 켤 때마다 한 번은 서버에 보낸다 (서버가 무효 토큰을 지웠을 수 있으므로)
    this.storage.removeItem(SENT_KEY);
    try {
      const r = await this.bridge.call<{ status: PushPermission }>('push.requestPermission');
      this.permission = r.status;
      const token = r.status === 'granted' ? (await this.bridge.call<{ token: string | null }>('push.getToken')).token : null;
      await this.register(token);
    } catch (err) {
      console.warn('[push] 시작 실패', err);
    }
  }

  /** 세션이 없어지면 호출 (서버 토큰은 unregister에서) */
  stop() {
    this.running = false;
    for (const off of this.offs.splice(0)) off();
  }

  /** 등록 해제 직전에 (세션이 살아 있을 때) 서버 토큰을 지운다 */
  async unregister() {
    if (!this.available) return;
    this.stop();
    await this.api.setPushToken(null, this.bridge.platform ?? 'android').catch(() => undefined);
    this.storage.removeItem(SENT_KEY);
  }

  private async register(token: string | null) {
    const platform = this.bridge.platform;
    if (!platform) return;
    const key = `${platform}:${token ?? ''}`;
    if (this.storage.getItem(SENT_KEY) === key) return;
    await this.api.setPushToken(token, platform);
    this.storage.setItem(SENT_KEY, key);
  }
}

function asData(d: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (d && typeof d === 'object') for (const [k, v] of Object.entries(d)) out[k] = String(v);
  return out;
}

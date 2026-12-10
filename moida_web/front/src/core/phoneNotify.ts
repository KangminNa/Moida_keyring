// 폰 알림 → 키링 (안드로이드 Notification Listener, docs/BRIDGE.md notify.*).
// 알림은 네이티브가 받는다. 앱 화면이 떠 있으면 네이티브가 notify.posted로 넘기고 여기서 키링에 보낸다
// (위젯과 같은 통로를 써서 웹·네이티브가 동시에 키링에 쓰지 않게). 백그라운드면 네이티브가 직접 보낸다.
// 어떤 앱을 보낼지 같은 설정은 백그라운드에서도 읽어야 하므로 네이티브가 저장한다.

import type { Alert } from '@moida/shared';
import type { NativeBridge } from './bridge/native';

export interface NotifyStatus {
  access: boolean;       // 설정 > 알림 접근을 허용했나
  enabled: boolean;
  senderOnly: boolean;   // 내용은 빼고 보낸 사람만
  apps: string[];        // 보낼 앱 패키지
}

export interface PhoneApp {
  package: string;
  label: string;
  icon: string | null;   // PNG data URL
}

export class PhoneNotify {
  constructor(
    private readonly bridge: NativeBridge,
    private readonly send: (a: Alert) => Promise<void>,
  ) {}

  /** 지금은 안드로이드 앱에서만 (iOS는 키링이 ANCS로 직접 받는다: ARCHITECTURE D7) */
  get available(): boolean {
    return this.bridge.platform === 'android';
  }

  start(): () => void {
    return this.bridge.on('notify.posted', (d) => {
      const a = d as Partial<Alert> | undefined;
      if (!a) return;
      void this.send({ dwell: a.dwell ?? 6, label: a.label || undefined, title: a.title || undefined, value: a.value || undefined });
    });
  }

  status(): Promise<NotifyStatus> {
    return this.bridge.call<NotifyStatus>('notify.status');
  }

  configure(patch: Partial<Omit<NotifyStatus, 'access'>>): Promise<NotifyStatus> {
    return this.bridge.call<NotifyStatus>('notify.configure', patch);
  }

  /** 알림 접근 설정 화면을 연다. 돌아오면 status()를 다시 부른다 */
  async openAccess(): Promise<void> {
    await this.bridge.call('notify.openAccess');
  }

  async apps(): Promise<PhoneApp[]> {
    return (await this.bridge.call<{ apps: PhoneApp[] }>('notify.apps', {}, 30_000)).apps;
  }
}

import type { DeviceInfo } from '@moida/shared';

export type LinkKind = 'web-bluetooth' | 'virtual' | 'native';
export type LinkState = 'disconnected' | 'connecting' | 'connected';

/**
 * 키링과 메시지를 주고받는 통로.
 * - web-bluetooth: Chrome 개발용
 * - virtual: 하드웨어 없이 개발할 때
 * - native: 직접 만든 WebView 브릿지로 네이티브 BLE 호출 (예정)
 */
export interface DeviceLink {
  readonly kind: LinkKind;
  readonly state: LinkState;
  readonly deviceName: string | null;
  readonly info: DeviceInfo | null;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** 메시지 하나를 보내고 ACK 상태를 돌려준다 (ACK.TIMEOUT = -1). */
  send(msg: Uint8Array): Promise<number>;
  /** state / info가 바뀔 때 호출 */
  onChange(cb: () => void): () => void;

  // ---- 키링 등록 (docs/APP_DESIGN.md §4). 지원하지 않는 연결은 구현하지 않는다 ----
  /**
   * 등록 준비. 확인 숫자를 키링 화면에 띄우고 그 숫자를 돌려준다 (BLE Numeric Comparison).
   * null = 앱은 숫자를 알 수 없고 폰 OS가 숫자 확인 창을 띄운다 (Web Bluetooth: identify()에서)
   */
  startPairing?(): Promise<string | null>;
  /** 사용자가 숫자가 같다고 확인한 뒤(또는 OS 창에서 확인하는 동안): 키링 정보 + claim secret을 읽는다 */
  identify?(): Promise<DeviceIdentity>;
  /** 확인 숫자 화면을 닫는다 */
  endPairing?(): Promise<void>;
}

/** 키링이 등록 때 알려 주는 정보. claimSecret은 보안 연결에서만 읽을 수 있다 */
export interface DeviceIdentity {
  serial: string;
  claimSecret: string;
  hwModel: string;
  fwVersion: string;
  display: string;
}

/** 등록(보안 연결·IDENTITY)을 지원하지 않는 키링·연결 */
export const PAIRING_UNSUPPORTED = '이 키링은 아직 앱 등록을 지원하지 않습니다 (펌웨어 업데이트 필요). 지금은 가상 키링으로 등록할 수 있습니다.';

/** 연결 공통: 상태·이름·키링 정보와 변경 알림. 연결 방식마다 connect·disconnect·send만 구현한다 */
export abstract class BaseLink implements DeviceLink {
  abstract readonly kind: LinkKind;
  state: LinkState = 'disconnected';
  deviceName: string | null = null;
  info: DeviceInfo | null = null;
  private readonly listeners = new Set<() => void>();

  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract send(msg: Uint8Array): Promise<number>;

  onChange(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  protected emit() {
    this.listeners.forEach((l) => l());
  }

  /** 상태 바꾸기. 끊기면 키링 정보도 지운다 */
  protected setState(state: LinkState, name?: string | null) {
    this.state = state;
    if (name) this.deviceName = name;
    if (state !== 'connected') this.info = null;
    this.emit();
  }

  protected setInfo(info: DeviceInfo | null) {
    this.info = info;
    this.emit();
  }
}

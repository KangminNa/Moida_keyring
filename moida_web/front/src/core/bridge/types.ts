import type { DeviceInfo } from '../protocol';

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
  /** 보안 연결 확인 숫자를 키링 화면에 띄우고 그 숫자를 돌려준다 (BLE Numeric Comparison) */
  startPairing?(): Promise<string>;
  /** 사용자가 숫자가 같다고 확인한 뒤: 키링 정보 + claim secret을 읽는다 */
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

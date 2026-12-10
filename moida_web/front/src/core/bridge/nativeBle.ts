// 앱(WebView) 안에서 실제 키링 연결: 네이티브 BLE를 브릿지로 쓴다 (docs/BRIDGE.md §3 ble.*).
// 메시지(프로토콜 바이트)는 지금처럼 웹이 만들고, 네이티브는 블루투스로 실어 나르기만 한다.
// 연결은 네이티브 foreground service가 붙잡고 있어서 앱이 백그라운드에 가도 끊기지 않는다.
// 화면을 다시 불러와도 ble.connect는 이미 연결된 키링을 그대로 돌려준다.

import { fromBase64, toBase64 } from '@moida/shared';
import { BridgeError, type NativeBridge } from './native';
import { FrameChannel } from './frames';
import { parseIdentity } from './webBluetooth';
import { BaseLink, type DeviceIdentity, type LinkState } from './types';

const FRAME_HEADER = 3;
const ATT_HEADER = 3;
const MAX_CHUNK = 180;

export type BlePermission = 'granted' | 'denied' | 'off' | 'unavailable';

const PERMISSION_TEXT: Record<Exclude<BlePermission, 'granted'>, string> = {
  denied: '근처 기기(블루투스) 권한이 필요해요. 설정 > 앱 > MOIDA KEY > 권한에서 허용해 주세요.',
  off: '휴대폰 블루투스를 켜 주세요.',
  unavailable: '이 휴대폰은 블루투스를 쓸 수 없어요.',
};

const CONNECT_TEXT: Record<string, string> = {
  NOT_FOUND: '주변에서 키링을 찾지 못했어요. 키링이 켜져 있는지, 가까이 있는지 확인해 주세요.',
  CONNECT_FAILED: '키링에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.',
  BOND_FAILED: '보안 연결을 하지 못했어요. 숫자가 같으면 연결을 허용해 주세요. 이미 다른 폰을 등록한 키링이면 키링 버튼을 짧게 눌러 등록 대기로 바꾼 뒤 다시 시도하세요.',
  NOT_SUPPORTED: '이 키링은 아직 앱 등록을 지원하지 않아요 (펌웨어 업데이트 필요).',
};

/** 주변에서 찾은 키링 (ble.scan, 가까운 순) */
export interface FoundKeyring {
  address: string;
  name: string;
  serial: string | null;   // 광고에 실린 serial 뒷자리 6글자
  rssi: number;            // 0 = 지금 연결된 키링 (광고를 멈춰서 세기를 모름)
  last: boolean;           // 전에 연결했던 키링
}

/** 권한을 확인한 뒤 주변 키링을 찾는다 */
export async function scanKeyrings(bridge: NativeBridge, ms = 4000): Promise<FoundKeyring[]> {
  try {
    await requirePermission(bridge);
    const r = await bridge.call<{ devices: FoundKeyring[] }>('ble.scan', { ms }, ms + 15_000);
    return r.devices ?? [];
  } catch (e) {
    throw nativeError(e);
  }
}

async function requirePermission(bridge: NativeBridge) {
  const perm = await bridge.call<{ status: BlePermission }>('ble.requestPermission', {}, 120_000);
  if (perm.status !== 'granted') throw new Error(PERMISSION_TEXT[perm.status]);
}

/** 네이티브 오류 코드 → 사용자 문구 */
function nativeError(e: unknown): Error {
  if (e instanceof BridgeError && CONNECT_TEXT[e.code]) return new Error(CONNECT_TEXT[e.code]);
  return e instanceof Error ? e : new Error(String(e));
}

export class NativeBleLink extends BaseLink {
  readonly kind = 'native' as const;
  private offs: (() => void)[] = [];
  private readonly channel = new FrameChannel(
    async (f) => {
      await this.bridge.call('ble.write', { data: toBase64(f) }, 10_000);
    },
    MAX_CHUNK,
    (info) => this.setInfo(info),
  );

  /** address: 키링 고르기에서 고른 키링. 없으면 전에 연결한 키링 또는 가장 가까운 키링 */
  constructor(private readonly bridge: NativeBridge, private readonly address?: string) {
    super();
    this.offs.push(
      bridge.on('ble.notify', (d) => {
        const data = (d as { data?: string })?.data;
        if (data) this.channel.onNotify(fromBase64(data));
      }),
      bridge.on('ble.state', (d) => {
        const st = (d as { state?: LinkState; name?: string })?.state;
        if (!st) return;
        if (st !== 'connected') this.channel.failAll();
        this.setState(st, (d as { name?: string }).name);
      }),
    );
  }

  async connect() {
    this.setState('connecting');
    try {
      await requirePermission(this.bridge);
      // 고른 키링, 없으면 전에 연결한 키링, 그것도 없으면 가장 가까운 MOIDA-KEY
      const r = await this.bridge.call<{ name: string; mtu: number }>('ble.connect', this.address ? { address: this.address } : {}, 45_000);
      this.channel.chunk = Math.max(20, Math.min(MAX_CHUNK, r.mtu - ATT_HEADER - FRAME_HEADER));
      this.setState('connected', r.name);
    } catch (e) {
      this.setState('disconnected');
      throw nativeError(e);
    }
  }

  /** 사용자가 연결을 끊음: 네이티브도 연결을 놓고 foreground service를 멈춘다 */
  async disconnect() {
    for (const off of this.offs.splice(0)) off();
    this.channel.failAll();
    await this.bridge.call('ble.disconnect').catch(() => undefined);
    this.setState('disconnected');
  }

  send(msg: Uint8Array): Promise<number> {
    return this.channel.send(msg);
  }

  // ---- 키링 등록: 앱은 숫자를 모르고, 안드로이드가 숫자 확인(페어링) 창을 띄운다 ----

  async startPairing(): Promise<string | null> {
    return null;
  }

  async identify(): Promise<DeviceIdentity> {
    try {
      const r = await this.bridge.call<{ value: string }>('ble.readIdentity', {}, 120_000);
      return parseIdentity(r.value);
    } catch (e) {
      throw nativeError(e);
    }
  }

  async endPairing(): Promise<void> {}
}

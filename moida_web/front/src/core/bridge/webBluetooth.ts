import { DEVICE_NAME, IDENTITY_UUID, RX_UUID, SERVICE_UUID, TX_UUID } from '@moida/shared';
import { FrameChannel } from './frames';
import { BaseLink, PAIRING_UNSUPPORTED, type DeviceIdentity } from './types';

const CHUNK = 180;          // 응답 있는 쓰기라 MTU보다 커도 브라우저가 나눠 보낸다

export const webBluetoothAvailable = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

/** Chrome(PC·Android)의 Web Bluetooth로 실제 키링에 연결한다. */
export class WebBluetoothLink extends BaseLink {
  readonly kind = 'web-bluetooth' as const;

  private device: BluetoothDevice | null = null;
  private rx: BluetoothRemoteGATTCharacteristic | null = null;
  private svc: BluetoothRemoteGATTService | null = null;
  private readonly channel = new FrameChannel(
    async (f) => {
      if (!this.rx) throw new Error('not connected');
      await this.rx.writeValueWithResponse(f);
    },
    CHUNK,
    (info) => this.setInfo(info),
  );

  async connect() {
    this.setState('connecting');
    try {
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ name: DEVICE_NAME }],
        optionalServices: [SERVICE_UUID],
      });
      this.device.addEventListener('gattserverdisconnected', () => {
        this.rx = null;
        this.svc = null;
        this.channel.failAll();
        this.setState('disconnected');
      });
      const server = await this.device.gatt!.connect();
      const svc = await server.getPrimaryService(SERVICE_UUID);
      this.svc = svc;
      this.rx = await svc.getCharacteristic(RX_UUID);
      const tx = await svc.getCharacteristic(TX_UUID);
      tx.addEventListener('characteristicvaluechanged', (e) => {
        const v = (e.target as BluetoothRemoteGATTCharacteristic).value!;
        this.channel.onNotify(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
      });
      await tx.startNotifications();
      this.setState('connected', this.device.name ?? DEVICE_NAME);
    } catch (err) {
      this.device?.gatt?.disconnect();
      this.setState('disconnected');
      throw err;
    }
  }

  async disconnect() {
    this.device?.gatt?.disconnect();
  }

  // ---- 키링 등록 (docs/APP_DESIGN.md §4) ----
  // 웹은 확인 숫자를 알 수 없다. IDENTITY를 읽으려 하면 폰 OS가 보안 연결(숫자 확인) 창을 띄우고,
  // 사용자가 그 창의 숫자와 키링 화면의 숫자를 비교해 확인하면 읽기가 끝난다.

  async startPairing(): Promise<string | null> {
    if (!this.svc) throw new Error('키링이 연결되어 있지 않습니다.');
    // 등록을 지원하는 펌웨어인지 먼저 확인 (IDENTITY 특성이 있어야 함)
    await this.svc.getCharacteristic(IDENTITY_UUID).catch(() => {
      throw new Error(PAIRING_UNSUPPORTED);
    });
    return null;
  }

  async identify(): Promise<DeviceIdentity> {
    if (!this.svc) throw new Error('키링이 연결되어 있지 않습니다.');
    const ch = await this.svc.getCharacteristic(IDENTITY_UUID).catch(() => {
      throw new Error(PAIRING_UNSUPPORTED);
    });
    let v: DataView;
    try {
      v = await ch.readValue();
    } catch {
      // 숫자 확인을 거절했거나, 창을 닫았거나, 키링이 등록 대기가 아님
      throw new Error('보안 연결을 하지 못했어요. 숫자가 같으면 연결을 허용해 주세요. 이미 다른 폰을 등록한 키링이면 키링 버튼을 짧게 눌러 등록 대기로 바꾼 뒤 다시 시도하세요.');
    }
    return parseIdentity(new TextDecoder().decode(v));
  }

  async endPairing(): Promise<void> {}

  send(msg: Uint8Array): Promise<number> {
    return this.channel.send(msg);
  }
}

/** IDENTITY 값(JSON) → DeviceIdentity. 형식이 틀리면 오류 */
export function parseIdentity(text: string): DeviceIdentity {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('키링 정보를 읽지 못했어요 (형식 오류).');
  }
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  const id: DeviceIdentity = { serial: str('serial'), claimSecret: str('claimSecret'), hwModel: str('hwModel'), fwVersion: str('fwVersion'), display: str('display') };
  if (!id.serial || id.claimSecret.length < 16) throw new Error('키링 정보를 읽지 못했어요 (값 없음).');
  return id;
}

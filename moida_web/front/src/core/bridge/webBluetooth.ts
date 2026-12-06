import { ACK, DEVICE_NAME, RX_UUID, SERVICE_UUID, TX_UUID, decodeNotify, toFrames, type DeviceInfo } from '../protocol';
import type { DeviceLink, LinkState } from './types';

const CHUNK = 180;          // 응답 있는 쓰기라 MTU보다 커도 브라우저가 나눠 보낸다
const ACK_TIMEOUT_MS = 3000;

export const webBluetoothAvailable = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

/** Chrome(PC·Android)의 Web Bluetooth로 실제 키링에 연결한다. */
export class WebBluetoothLink implements DeviceLink {
  readonly kind = 'web-bluetooth' as const;
  state: LinkState = 'disconnected';
  deviceName: string | null = null;
  info: DeviceInfo | null = null;

  private device: BluetoothDevice | null = null;
  private rx: BluetoothRemoteGATTCharacteristic | null = null;
  private seq = 0;
  private pending = new Map<number, (status: number) => void>();
  private listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();   // 메시지는 한 번에 하나씩

  onChange(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(state: LinkState) {
    this.state = state;
    this.listeners.forEach((l) => l());
  }

  async connect() {
    this.set('connecting');
    try {
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ name: DEVICE_NAME }],
        optionalServices: [SERVICE_UUID],
      });
      this.device.addEventListener('gattserverdisconnected', () => {
        this.rx = null;
        this.info = null;
        this.pending.forEach((resolve) => resolve(ACK.TIMEOUT));
        this.pending.clear();
        this.set('disconnected');
      });
      const server = await this.device.gatt!.connect();
      const svc = await server.getPrimaryService(SERVICE_UUID);
      this.rx = await svc.getCharacteristic(RX_UUID);
      const tx = await svc.getCharacteristic(TX_UUID);
      tx.addEventListener('characteristicvaluechanged', (e) => {
        const v = (e.target as BluetoothRemoteGATTCharacteristic).value!;
        this.onNotify(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
      });
      await tx.startNotifications();
      this.deviceName = this.device.name ?? DEVICE_NAME;
      this.set('connected');
    } catch (err) {
      this.device?.gatt?.disconnect();
      this.set('disconnected');
      throw err;
    }
  }

  async disconnect() {
    this.device?.gatt?.disconnect();
  }

  private onNotify(b: Uint8Array) {
    const n = decodeNotify(b);
    if (n.type === 'ack') {
      this.pending.get(n.seq)?.(n.status);
      this.pending.delete(n.seq);
    } else if (n.type === 'hello') {
      this.info = n.info;
      this.listeners.forEach((l) => l());
    }
  }

  send(msg: Uint8Array): Promise<number> {
    const run = async () => {
      if (!this.rx) return ACK.TIMEOUT;
      const seq = this.seq;
      this.seq = (this.seq + 1) & 255;
      const ack = new Promise<number>((resolve) => {
        this.pending.set(seq, resolve);
        setTimeout(() => {
          if (this.pending.delete(seq)) resolve(ACK.TIMEOUT);
        }, ACK_TIMEOUT_MS);
      });
      for (const f of toFrames(msg, seq, CHUNK)) {
        await this.rx.writeValueWithResponse(f);
      }
      return ack;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}

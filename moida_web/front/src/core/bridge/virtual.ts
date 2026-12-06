import type { KeyringEmulator } from '../emulator';
import type { DeviceInfo } from '../protocol';
import type { DeviceIdentity, DeviceLink, LinkState } from './types';
import type { VirtualIdentity } from './virtualIdentity';

/** 하드웨어 없이 개발할 때 쓰는 가상 키링 연결. 메시지는 에뮬레이터가 처리한다. */
export class VirtualLink implements DeviceLink {
  readonly kind = 'virtual' as const;
  state: LinkState = 'disconnected';
  deviceName: string | null = null;
  info: DeviceInfo | null = null;
  private listeners = new Set<() => void>();

  constructor(
    private readonly emulator: KeyringEmulator,
    private readonly identity: VirtualIdentity,
  ) {}

  onChange(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(state: LinkState) {
    this.state = state;
    this.emulator.connected = state === 'connected';
    this.info = state === 'connected' ? this.emulator.info() : null;
    this.listeners.forEach((l) => l());
  }

  async connect() {
    this.deviceName = `가상 키링 ${this.identity.get().serial.slice(-4)}`;
    this.set('connected');
  }

  async disconnect() {
    this.emulator.setPairingCode(null);
    this.set('disconnected');
  }

  async send(msg: Uint8Array): Promise<number> {
    return this.emulator.handle(msg);
  }

  /** 실제 키링처럼 화면에 6자리 확인 숫자를 띄운다 */
  async startPairing(): Promise<string> {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
    this.emulator.setPairingCode(code);
    return code;
  }

  async identify(): Promise<DeviceIdentity> {
    return this.identity.get();
  }

  async endPairing(): Promise<void> {
    this.emulator.setPairingCode(null);
  }
}

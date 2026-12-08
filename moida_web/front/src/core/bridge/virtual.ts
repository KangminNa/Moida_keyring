import type { KeyringEmulator } from '../emulator';
import { BaseLink, type DeviceIdentity, type LinkState } from './types';
import type { VirtualIdentity } from './virtualIdentity';

/** 하드웨어 없이 개발할 때 쓰는 가상 키링 연결. 메시지는 에뮬레이터가 처리한다. */
export class VirtualLink extends BaseLink {
  readonly kind = 'virtual' as const;

  constructor(
    private readonly emulator: KeyringEmulator,
    private readonly identity: VirtualIdentity,
  ) {
    super();
  }

  private set(state: LinkState) {
    this.emulator.connected = state === 'connected';
    if (state === 'connected') this.info = this.emulator.info();
    this.setState(state);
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

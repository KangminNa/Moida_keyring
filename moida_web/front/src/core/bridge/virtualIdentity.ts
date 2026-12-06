// 가상 키링의 고유 번호·비밀값. 실제 키링이 칩에 가지고 있는 값을 흉내 낸다.
// 브라우저(저장소)마다 고정. "공장 초기화"하면 비밀값만 새로 만든다 (serial은 그대로).

import type { KeyValueStorage } from '../store';
import type { DeviceIdentity } from './types';

const KEY = 'moida.virtual.identity';

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

const randomSecret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);

export class VirtualIdentity {
  constructor(private readonly storage: KeyValueStorage) {}

  get(): DeviceIdentity {
    const raw = this.storage.getItem(KEY);
    if (raw) {
      try {
        return JSON.parse(raw) as DeviceIdentity;
      } catch {
        // 깨졌으면 새로
      }
    }
    const id: DeviceIdentity = {
      serial: `MKV-${randomHex(4)}`,
      claimSecret: randomSecret(),
      hwModel: 'virtual',
      fwVersion: '0.0.0-virtual',
      display: 'oled128x64',
    };
    this.storage.setItem(KEY, JSON.stringify(id));
    return id;
  }

  /** 공장 초기화: 비밀값이 바뀌므로 다음 등록은 "새 주인"으로 처리된다 */
  factoryReset(): DeviceIdentity {
    const id = { ...this.get(), claimSecret: randomSecret() };
    this.storage.setItem(KEY, JSON.stringify(id));
    return id;
  }
}

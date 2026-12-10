import { describe, expect, it } from 'vitest';
import { NativeBridge } from './native';
import { NativeBleLink } from './nativeBle';
import { ACK, encodeTimeSync } from '@moida/shared';

/** 가짜 네이티브 BLE: ble.write로 받은 프레임을 모으고, 키링처럼 ACK를 ble.notify로 돌려준다 */
function fakeNative(opts: { permission?: string; connectError?: string } = {}) {
  const w: Record<string, unknown> = {};
  const frames: Uint8Array[] = [];
  const receive = (m: unknown) => (w.__moidaBridge as { receive(m: unknown): void }).receive(m);
  w.MoidaAndroid = {
    postMessage(json: string) {
      const { id, method, params } = JSON.parse(json);
      queueMicrotask(() => {
        const ok = (result: unknown) => receive({ id, ok: true, result });
        if (method === 'ble.requestPermission') return ok({ status: opts.permission ?? 'granted' });
        if (method === 'ble.connect') {
          if (opts.connectError) return receive({ id, ok: false, error: { code: opts.connectError } });
          return ok({ name: 'MOIDA-KEY', mtu: 100 });
        }
        if (method === 'ble.write') {
          const f = Uint8Array.from(atob(params.data), (c) => c.charCodeAt(0));
          frames.push(f);
          ok({});
          // 마지막 프레임이면 ACK (seq = f[0])
          if (f[1] === f[2] - 1) receive({ event: 'ble.notify', data: { data: btoa(String.fromCharCode(0x81, f[0], 0)) } });
          return;
        }
        if (method === 'ble.readIdentity') return ok({ value: '{"serial":"MK1-ABCDEF","claimSecret":"0123456789abcdef0123","hwModel":"esp32-oled12864","fwVersion":"0.3.0","display":"oled128x64"}' });
        ok({});
      });
    },
  };
  return { frames, receive, link: new NativeBleLink(new NativeBridge(w)) };
}

describe('NativeBleLink (앱 안 실제 키링 연결)', () => {
  it('연결하면 MTU에 맞춰 프레임 크기를 정하고, 보낸 메시지의 ACK를 받는다', async () => {
    const { link, frames } = fakeNative();
    await link.connect();
    expect(link.state).toBe('connected');
    expect(link.deviceName).toBe('MOIDA-KEY');
    const msg = new Uint8Array(200).fill(7);
    expect(await link.send(msg)).toBe(ACK.OK);
    // MTU 100 → 프레임 하나에 94바이트 → 200바이트는 3프레임
    expect(frames.length).toBe(3);
    expect(await link.send(encodeTimeSync(1, 540))).toBe(ACK.OK);
  });

  it('권한이 없거나 키링을 못 찾으면 이유를 알려 준다', async () => {
    await expect(fakeNative({ permission: 'off' }).link.connect()).rejects.toThrow(/블루투스를 켜/);
    await expect(fakeNative({ connectError: 'NOT_FOUND' }).link.connect()).rejects.toThrow(/찾지 못했/);
  });

  it('네이티브가 끊김을 알리면 상태가 바뀐다', async () => {
    const { link, receive } = fakeNative();
    await link.connect();
    receive({ event: 'ble.state', data: { state: 'disconnected' } });
    expect(link.state).toBe('disconnected');
  });

  it('등록: 숫자는 OS가 띄우고(null), IDENTITY를 읽는다', async () => {
    const { link } = fakeNative();
    await link.connect();
    expect(await link.startPairing()).toBeNull();
    expect((await link.identify()).serial).toBe('MK1-ABCDEF');
  });
});

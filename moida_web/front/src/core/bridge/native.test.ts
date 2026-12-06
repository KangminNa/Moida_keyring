import { describe, expect, it } from 'vitest';
import { NativeBridge } from './native';
import { PushService } from '../server/push';
import type { ServerApi } from '../server/api';

/** 가짜 Android: postMessage로 받은 요청에 handler 결과로 응답 */
function fakeAndroid(handler: (method: string, params: unknown) => unknown) {
  const w: Record<string, unknown> = {};
  const sent: { method: string; params: unknown }[] = [];
  w.MoidaAndroid = {
    postMessage(json: string) {
      const { id, method, params } = JSON.parse(json);
      sent.push({ method, params });
      queueMicrotask(() => {
        try {
          (w.__moidaBridge as { receive(m: unknown): void }).receive(JSON.stringify({ id, ok: true, result: handler(method, params) }));
        } catch (e) {
          (w.__moidaBridge as { receive(m: unknown): void }).receive({ id, ok: false, error: { code: String(e) } });
        }
      });
    },
  };
  return { w, sent, bridge: new NativeBridge(w) };
}

const memStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('NativeBridge', () => {
  it('브라우저에서는 쓸 수 없다', async () => {
    const b = new NativeBridge({});
    expect(b.available).toBe(false);
    await expect(b.call('x')).rejects.toMatchObject({ code: 'BRIDGE_UNAVAILABLE' });
  });
  it('요청-응답과 오류', async () => {
    const { bridge } = fakeAndroid((m) => {
      if (m === 'boom') throw 'NOPE';
      return { echo: m };
    });
    expect(bridge.platform).toBe('android');
    expect(await bridge.call('hi')).toEqual({ echo: 'hi' });
    await expect(bridge.call('boom')).rejects.toMatchObject({ code: 'NOPE' });
  });
  it('이벤트', () => {
    const { w, bridge } = fakeAndroid(() => null);
    const got: unknown[] = [];
    const off = bridge.on('push.opened', (d) => got.push(d));
    (w.__moidaBridge as { receive(m: unknown): void }).receive('{"event":"push.opened","data":{"noticeId":"3"}}');
    off();
    (w.__moidaBridge as { receive(m: unknown): void }).receive({ event: 'push.opened', data: {} });
    expect(got).toEqual([{ noticeId: '3' }]);
  });
});

describe('PushService', () => {
  it('권한 허용 → 토큰 등록, 바뀌면 다시, 해제하면 지움', async () => {
    let token = 'tok-1';
    const { w, bridge } = fakeAndroid((m) => (m === 'push.requestPermission' ? { status: 'granted' } : m === 'push.getToken' ? { token } : null));
    const calls: (string | null)[] = [];
    const api = { setPushToken: async (t: string | null) => { calls.push(t); return { ok: true as const }; } } as unknown as ServerApi;
    const opened: unknown[] = [];
    const push = new PushService(bridge, api, memStorage(), { onOpened: (d) => opened.push(d), onReceived: () => undefined });

    await push.start();
    expect(calls).toEqual(['tok-1']);

    token = 'tok-2';
    (w.__moidaBridge as { receive(m: unknown): void }).receive({ event: 'push.tokenRefresh', data: { token: 'tok-2' } });
    await new Promise((r) => setTimeout(r, 0));
    (w.__moidaBridge as { receive(m: unknown): void }).receive({ event: 'push.tokenRefresh', data: { token: 'tok-2' } });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(['tok-1', 'tok-2']);   // 같은 토큰은 한 번만

    (w.__moidaBridge as { receive(m: unknown): void }).receive({ event: 'push.opened', data: { type: 'notice', noticeId: 5 } });
    expect(opened).toEqual([{ type: 'notice', noticeId: '5' }]);

    await push.unregister();
    expect(calls).toEqual(['tok-1', 'tok-2', null]);
  });

  it('권한 거부면 null로 등록', async () => {
    const { bridge } = fakeAndroid((m) => (m === 'push.requestPermission' ? { status: 'denied' } : null));
    const calls: (string | null)[] = [];
    const api = { setPushToken: async (t: string | null) => { calls.push(t); return { ok: true as const }; } } as unknown as ServerApi;
    const push = new PushService(bridge, api, memStorage(), { onOpened: () => undefined, onReceived: () => undefined });
    await push.start();
    expect(push.permission).toBe('denied');
    expect(calls).toEqual([null]);
  });
});

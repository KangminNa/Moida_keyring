import { describe, expect, it } from 'vitest';
import frameVectors from '../../../shared/test-vectors/frames.json';
import alertVectors from '../../../shared/test-vectors/alert.json';
import {
  ACK,
  FLAG,
  decodeMessage,
  decodeNotify,
  decodeRow,
  encodeAlert,
  encodeHello,
  encodeRow,
  encodeTimeSync,
  encodeWidgetDel,
  encodeWidgetPut,
  toFrames,
  type Widget,
} from '@moida/shared';
import { KeyringEmulator } from './emulator';
import { nullRasterizer } from './display/bitmap';
import { arrivalState, daysUntil, ddayLabel, formatDuration, staleText, stopsText, trackFront } from './display/format';
import { renderWidget, type RenderContext } from './display/render';
import { buildWidget, interpolate, resolveRaw } from '@moida/shared';
import { CATALOG, findDefinition } from '@moida/shared';
import { WebRuntime } from './runtime';
import { MemoryStorage } from './store';
import type { AdapterClient } from './adapters/types';

const NOW = 1_764_900_000;
const KST = 540;
const BUS_TRACK = { endX: 116, minX: 26, spacing: 24, slots: 4 };

describe('frames (공용 테스트 벡터: shared/test-vectors/frames.json, 안드로이드 FramesTest와 같은 값)', () => {
  const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const bytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
  it('matches the shared vectors', () => {
    for (const c of frameVectors.cases) expect(toFrames(bytes(c.msg), c.seq, c.chunk).map(hex)).toEqual(c.frames);
  });
});

describe('ALERT (공용 테스트 벡터: shared/test-vectors/alert.json, 안드로이드 AlertMessageTest와 같은 값)', () => {
  const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  it('matches the shared vectors', () => {
    for (const c of alertVectors.cases) expect(hex(encodeAlert({ dwell: c.dwell, label: c.label, title: c.title, value: c.value }))).toBe(c.msg);
  });
});

describe('protocol v1', () => {
  it('encodes WIDGET_PUT in the documented byte layout', () => {
    const b = encodeWidgetPut({ id: 3, template: 'countdown', dwell: 5, expiresAt: 0x01020304, title: 'AB', target: 0x0a0b0c0d });
    expect(Array.from(b)).toEqual([
      0x10, 3, 3, 5, 0, 0x04, 0x03, 0x02, 0x01, // header (flags 0)
      1, 2, 0x41, 0x42,                           // TITLE "AB"
      4, 4, 0x0d, 0x0c, 0x0b, 0x0a,               // TARGET u32 LE
    ]);
  });

  it('round-trips every field', () => {
    const w: Widget = {
      id: 1, template: 'track', dwell: 6, flags: FLAG.ERROR, expiresAt: NOW,
      label: '버스 3412', sub: '우리집앞', target: NOW + 180, nextTarget: NOW + 900, stopsLeft: 1,
      kind: 'subway', line: '2', nowAt: '구의', icon: 3, updatedAt: NOW, refreshSec: 30,
    };
    expect(decodeMessage(encodeWidgetPut(w))).toEqual({ type: 'widget_put', widget: w });
    const list: Widget = { id: 2, template: 'list', dwell: 6, flags: 0, expiresAt: 0, rows: [encodeRow({ name: '3412', value: '3분', pos: 0.8 })] };
    expect(decodeMessage(encodeWidgetPut(list))).toEqual({ type: 'widget_put', widget: list });
    expect(decodeMessage(encodeWidgetDel(0xff))).toEqual({ type: 'widget_del', id: 0xff });
    expect(decodeMessage(encodeTimeSync(NOW, KST))).toEqual({ type: 'time_sync', epoch: NOW, tzOffsetMin: KST });
    expect(decodeMessage(encodeTimeSync(NOW, -300))).toMatchObject({ tzOffsetMin: -300 });
    expect(decodeMessage(encodeAlert({ dwell: 4, label: '카카오톡', title: '엄마', value: 'hi' }))).toEqual({
      type: 'alert', alert: { dwell: 4, label: '카카오톡', title: '엄마', value: 'hi' },
    });
  });

  it('encodes LIST rows as name\\tvalue\\tpos', () => {
    expect(encodeRow({ name: '3412', value: '3분', pos: 0.5 })).toBe('3412\t3분\t50');
    expect(decodeRow('320\t7분\t')).toEqual({ name: '320', value: '7분', pos: undefined });
    expect(decodeRow('2016\t12분\t20')).toEqual({ name: '2016', value: '12분', pos: 0.2 });
  });

  it('rejects malformed messages like the firmware', () => {
    expect(decodeMessage(new Uint8Array([0x10, 1, 9, 5, 0, 0, 0, 0, 0]))).toBeNull();          // bad template
    expect(decodeMessage(new Uint8Array([0x10, 1, 1, 5, 0, 0, 0, 0, 0, 1, 9, 65]))).toBeNull(); // field overruns
    expect(decodeMessage(new Uint8Array([0x10, 1, 5, 5, 0, 0, 0, 0, 0, 9, 2, 1, 1]))).toBeNull(); // u8 field with 2 bytes
    expect(decodeMessage(new Uint8Array([0x99]))).toBe('unknown');
  });

  it('splits into frames with [seq][index][count] header', () => {
    const frames = toFrames(new Uint8Array(400).fill(7), 42, 180);
    expect(frames.map((f) => [f[0], f[1], f[2], f.length])).toEqual([[42, 0, 3, 183], [42, 1, 3, 183], [42, 2, 3, 43]]);
  });

  it('decodes device notifications', () => {
    expect(decodeNotify(new Uint8Array([0x81, 7, 0]))).toEqual({ type: 'ack', seq: 7, status: 0 });
    const info = { protocol: 1, display: 'oled128x64' as const, maxWidgets: 8, timeSynced: true };
    expect(decodeNotify(encodeHello(info))).toEqual({ type: 'hello', info });
  });
});

describe('display math (docs/SCREENS.md)', () => {
  it('formats durations', () => {
    expect(formatDuration(45)).toBe('45초');
    expect(formatDuration(185)).toBe('3분');
    expect(formatDuration(3 * 3600 + 5 * 60)).toBe('3시간 5분');
    expect(formatDuration(7200)).toBe('2시간');
  });

  it('decides arrival phase and rolls over to the next bus 30s after arrival', () => {
    expect(arrivalState({ target: NOW + 300 }, NOW).phase).toBe('normal');
    expect(arrivalState({ target: NOW + 30 }, NOW).phase).toBe('imminent');
    expect(arrivalState({ target: NOW - 10 }, NOW).phase).toBe('arrived');
    expect(arrivalState({ target: NOW - 40 }, NOW).phase).toBe('unknown');
    const rolled = arrivalState({ target: NOW - 40, nextTarget: NOW + 600 }, NOW);
    expect(rolled).toMatchObject({ phase: 'normal', target: NOW + 600, rolledOver: true, remaining: 600 });
    expect(arrivalState({ target: NOW + 30 }, 0).phase).toBe('unknown');
  });

  it('places the vehicle inside the slot of its remaining stops', () => {
    expect(trackFront(1200, 4, BUS_TRACK)).toBe(26);   // 멀리: 맨 왼쪽
    expect(trackFront(30, 0, BUS_TRACK)).toBe(112);    // 마지막 칸, 시간으로 거의 도착
    expect(trackFront(600, 1, BUS_TRACK)).toBe(68);    // 시간상 멀어도 1정거장 칸 안
    expect(trackFront(60, 3, BUS_TRACK)).toBe(44);     // 시간상 가까워도 3정거장 칸 안
    expect(trackFront(0, undefined, BUS_TRACK)).toBe(116);
  });

  it('labels stops and stale data', () => {
    expect(stopsText('bus', 4)).toBe('4정거장 전');
    expect(stopsText('subway', 1)).toBe('전역 출발');
    expect(stopsText('subway', 0)).toBe('진입 중');
    expect(staleText({ updatedAt: NOW - 700, refreshSec: 30 }, NOW)).toBe('11분 전');
    expect(staleText({ updatedAt: NOW - 60, refreshSec: 30 }, NOW)).toBeNull();
    expect(staleText({ updatedAt: NOW - 700 }, NOW)).toBeNull();
  });

  it('counts D-day in local time', () => {
    const target = Date.UTC(2025, 11, 14, 15, 0, 0) / 1000;    // 2025-12-15 00:00 KST
    const now = Date.UTC(2025, 11, 5, 5, 32, 0) / 1000;        // 2025-12-05 14:32 KST
    expect(daysUntil(target, now, KST)).toBe(10);
    expect(daysUntil(target, target + 3600, KST)).toBe(0);
    expect(ddayLabel(10)).toBe('D-10');
    expect(ddayLabel(0)).toBe('D-DAY');
    expect(ddayLabel(-2)).toBe('D+2');
  });
});

describe('render', () => {
  const ctx: RenderContext = { now: NOW, nowMs: NOW * 1000, tzOffsetMin: KST, page: 0, pages: 1, connected: true };

  it('draws the bus track: road, stop sign and the bus at its slot', () => {
    const w: Widget = { id: 1, template: 'track', kind: 'bus', dwell: 6, expiresAt: 0, label: '버스', target: NOW + 1200, stopsLeft: 4 };
    const b = renderWidget(nullRasterizer, w, ctx);
    expect(b.get(0, 11)).toBe(1);     // 상태줄 구분선
    expect(b.get(10, 49)).toBe(1);    // 도로
    expect(b.get(117, 30)).toBe(1);   // 정류장 표지판
    expect(b.get(5, 40)).toBe(1);     // 버스 몸통 (앞머리 x=26 → 왼쪽 x=4)
    expect(b.get(100, 40)).toBe(0);   // 정류장 앞은 비어 있음
  });

  it('draws the subway track with the current station block', () => {
    const w: Widget = { id: 1, template: 'track', kind: 'subway', line: '2', dwell: 6, expiresAt: 0, target: NOW + 600, stopsLeft: 3 };
    const b = renderWidget(nullRasterizer, w, ctx);
    expect(b.get(0, 47)).toBe(1);     // 선로
    expect(b.get(115, 47)).toBe(1);   // 내 역
    expect(b.get(2, 4)).toBe(1);      // 호선 동그라미
  });

  it('inverts the box for an imminent countdown on the blink-on half second', () => {
    const w: Widget = { id: 1, template: 'countdown', dwell: 5, expiresAt: 0, target: NOW + 40 };
    expect(renderWidget(nullRasterizer, w, { ...ctx, nowMs: NOW * 1000 }).get(5, 16)).toBe(1);
    expect(renderWidget(nullRasterizer, w, { ...ctx, nowMs: NOW * 1000 + 500 }).get(5, 16)).toBe(0);
  });

  it('shows page dots, error mark', () => {
    const w: Widget = { id: 1, template: 'text', dwell: 5, expiresAt: 0, label: 'A' };
    const dots = renderWidget(nullRasterizer, w, { ...ctx, page: 1, pages: 3 });
    expect(dots.get(114, 4)).toBe(1);
    const err = renderWidget(nullRasterizer, { ...w, flags: FLAG.ERROR }, ctx);
    expect(err.get(118, 1)).toBe(1);
  });
});

describe('emulator', () => {
  const put = (e: KeyringEmulator, w: Partial<Widget> & { id: number }, t: number) =>
    e.handle(encodeWidgetPut({ template: 'text', dwell: 2, expiresAt: 0, ...w }), t);
  const title = (e: KeyringEmulator, t: number) => {
    const s = e.current(t);
    return s.type === 'widget' ? s.widget.title : s.type;
  };

  it('rotates widgets by dwell and skips expired ones', () => {
    const e = new KeyringEmulator();
    const t0 = NOW * 1000;
    e.handle(encodeTimeSync(NOW, KST), t0);
    put(e, { id: 1, title: 'ONE' }, t0);
    put(e, { id: 2, title: 'TWO', expiresAt: NOW + 3 }, t0);
    expect(title(e, t0)).toBe('ONE');
    expect(title(e, t0 + 2000)).toBe('TWO');
    expect(title(e, t0 + 4000)).toBe('ONE');   // TWO 만료
    expect(title(e, t0 + 6000)).toBe('ONE');
  });

  it('pins a transit widget arriving within a minute', () => {
    const e = new KeyringEmulator();
    const t0 = NOW * 1000;
    e.handle(encodeTimeSync(NOW, KST), t0);
    put(e, { id: 1, title: 'ONE' }, t0);
    put(e, { id: 2, title: 'BUS', template: 'track', kind: 'bus', target: NOW + 30 }, t0);
    for (const dt of [0, 2000, 4000, 20000]) expect(title(e, t0 + dt)).toBe('BUS');
    expect(title(e, t0 + 70000)).toBe('ONE');   // 도착 30초가 지나면 고정을 풀고 순환으로 돌아감
  });

  it('queues alerts and shows n/total', () => {
    const e = new KeyringEmulator();
    const t0 = NOW * 1000;
    e.handle(encodeTimeSync(NOW, KST), t0);
    put(e, { id: 1, title: 'ONE' }, t0);
    e.handle(encodeAlert({ dwell: 3, label: '카카오톡', title: 'A' }), t0);
    e.handle(encodeAlert({ dwell: 3, label: '카카오톡', title: 'B' }), t0);
    expect(e.current(t0 + 1000)).toMatchObject({ type: 'alert', index: 0, total: 2, alert: { title: 'A' } });
    expect(e.current(t0 + 4000)).toMatchObject({ type: 'alert', index: 1, total: 2, alert: { title: 'B' } });
    expect(e.current(t0 + 7000)).toMatchObject({ type: 'widget' });
  });

  it('shows the boot screen before sync and the clock when empty after sync', () => {
    const e = new KeyringEmulator();
    expect(e.current(NOW * 1000).type).toBe('boot');
    e.handle(encodeTimeSync(NOW, KST), NOW * 1000);
    expect(e.current(NOW * 1000).type).toBe('clock');
  });

  it('reports store full after 8 widgets', () => {
    const e = new KeyringEmulator();
    for (let i = 0; i < 8; i++) expect(put(e, { id: i }, 0)).toBe(ACK.OK);
    expect(put(e, { id: 9 }, 0)).toBe(ACK.STORE_FULL);
    expect(put(e, { id: 3, title: 'X' }, 0)).toBe(ACK.OK); // overwrite
  });

  it('truncates text to 39 bytes without splitting characters', () => {
    const e = new KeyringEmulator();
    put(e, { id: 1, title: '가'.repeat(20) }, 0);
    expect(e.widgets()[0].title).toBe('가'.repeat(13));
  });
});

describe('templates', () => {
  const ctx = { settings: { route: '3412', v: '{{data.temp}}℃' }, data: { temp: 12, rows: ['a', 'b'], nested: { x: 1 } } };

  it('substitutes settings then data', () => {
    expect(interpolate('BUS {{settings.route}}', ctx)).toBe('BUS 3412');
    expect(interpolate('{{settings.v}}', ctx)).toBe('12℃');
    expect(interpolate('{{data.nested.x}}/{{data.missing}}', ctx)).toBe('1/');
  });

  it('keeps raw values for single placeholders', () => {
    expect(resolveRaw('{{data.rows}}', ctx)).toEqual(['a', 'b']);
    expect(resolveRaw('{{data.temp}}', ctx)).toBe(12);
  });

  it('builds a bus TRACK widget with freshness info', () => {
    const def = findDefinition('bus-arrival')!;
    const data = { route: '3412', arrival_at: NOW + 180, next_arrival_at: NOW + 900, stops_left: 1, station_name: '우리집앞' };
    const w = buildWidget(def, 2, { settings: { station: '우리집앞', route: '3412' }, data }, NOW, 30);
    expect(w).toMatchObject({
      id: 2, template: 'track', kind: 'bus', label: '버스 3412', target: NOW + 180, nextTarget: NOW + 900,
      stopsLeft: 1, sub: '우리집앞', expiresAt: NOW + 900, updatedAt: NOW, refreshSec: 30,
    });
  });

  it('turns row objects into LIST rows and sets the center flag', () => {
    const rows = buildWidget(findDefinition('bus-list')!, 0, { settings: {}, data: { rows: [{ name: '3412', value: '3분', pos: 0.8 }] } }, NOW);
    expect(rows.rows).toEqual(['3412\t3분\t80']);
    const text = buildWidget(findDefinition('custom-text')!, 0, { settings: { title: 'HI' }, data: {} }, NOW);
    expect(text.flags).toBe(FLAG.CENTER);
    expect(text.updatedAt).toBeUndefined();
  });

  it('catalog ids are unique', () => {
    expect(new Set(CATALOG.map((d) => d.id)).size).toBe(CATALOG.length);
  });

  it('catalog items that open an app screen are not widgets', () => {
    for (const d of CATALOG.filter((x) => x.opens)) {
      expect(d.opens).toMatch(/^\/settings\//);
      expect(d.fetch).toBeUndefined();
    }
    expect(findDefinition('notification')?.opens).toBe('/settings/notify');
  });
});

describe('runtime', () => {
  let weatherOk = true;
  const adapters: AdapterClient = {
    async call(name) {
      if (name === 'lunch-mock') return { ok: true, fetched_at: NOW, ttl: 3600, data: { place: 'CAFE', menu: 'Curry', sides: 'Soup', hours: '11:30' } };
      if (name === 'weather' && weatherOk) return { ok: true, fetched_at: NOW, ttl: 600, data: { place: '서울', temp: 3, hi: 5, lo: -1, condition: '맑음', icon: 1 } };
      return { ok: false, fetched_at: NOW, ttl: 60, error: 'DOWN' };
    },
  };

  it('does not install a catalog item that only opens an app screen', async () => {
    const rt = new WebRuntime(adapters, new MemoryStorage());
    await expect(rt.install('notification', {})).rejects.toThrow('설치할 수 없는 기능');
  });

  it('installs, sends to the virtual keyring, and frees widget ids on remove', async () => {
    const rt = new WebRuntime(adapters, new MemoryStorage());
    await rt.connect('virtual');
    const a = await rt.install('lunch', {});
    const b = await rt.install('custom-text', { title: 'HI' });
    expect([a.widgetId, b.widgetId]).toEqual([0, 1]);
    expect(rt.mirror.widgets().map((w) => w.title)).toEqual(['Curry', 'HI']);

    await rt.setEnabled(a.instanceId, false);
    expect(rt.mirror.widgets().map((w) => w.title)).toEqual(['HI']);

    await rt.remove(b.instanceId);
    const c = await rt.install('custom-text', { title: 'AGAIN' });
    expect(c.widgetId).toBe(1);
    rt.stop();
  });

  it('keeps the last value and marks it failed when a refresh fails', async () => {
    weatherOk = true;
    const rt = new WebRuntime(adapters, new MemoryStorage());
    const w = await rt.install('weather', {});
    expect(rt.mirror.widgets()[0]).toMatchObject({ value: '3°', label: '날씨 · 서울', icon: 1 });
    weatherOk = false;
    await rt.refresh(w.instanceId);
    expect(rt.getSnapshot().status[w.instanceId].error).toBe('DOWN');
    expect(rt.mirror.widgets()[0]).toMatchObject({ value: '3°', flags: FLAG.ERROR });
    rt.stop();
  });

  it('validates required settings', async () => {
    const rt = new WebRuntime(adapters, new MemoryStorage());
    await expect(rt.install('custom-text', {})).rejects.toThrow('첫 줄');
    await expect(rt.install('notification', {})).rejects.toThrow();
    rt.stop();
  });

  it('uses server-made widgets after login (D2)', async () => {
    const storage = new MemoryStorage();
    const rt = new WebRuntime(adapters, storage);
    const a = await rt.install('custom-text', { title: 'LOCAL' });
    const base = rt.getSnapshot().status[a.instanceId].widget!;
    rt.stop();

    // 다른 세션(로그인 후): 위젯은 서버가 만든다
    const rt2 = new WebRuntime({ call: async () => { throw new Error('앱 안에서 만들면 안 됨'); } }, storage);
    const calls: string[] = [];
    rt2.setWidgetSource({
      async all() {
        calls.push('all');
        return {
          serverTime: NOW,
          nextRefreshSec: 300,
          items: [{ instanceId: a.instanceId, functionId: 'custom-text', slot: a.widgetId, widget: { ...base, title: 'SERVER' }, message: null, ttl: null }],
        };
      },
      async one(functionId, settings) {
        calls.push(`one:${functionId}`);
        return { widget: { ...base, id: 0, title: settings.title }, message: null, ttl: null };
      },
    });
    rt2.start();
    await new Promise((r) => setTimeout(r, 10));
    expect(rt2.mirror.widgets().map((w) => w.title)).toEqual(['SERVER']);

    const b = await rt2.install('custom-text', { title: 'NEW' });
    expect(b.widgetId).toBe(1);
    expect(rt2.mirror.widgets().find((w) => w.id === 1)?.title).toBe('NEW');   // 서버 미리보기를 칸 1로
    expect(calls).toEqual(['all', 'one:custom-text']);
    rt2.stop();
  });

  it('persists installed functions', async () => {
    const storage = new MemoryStorage();
    const rt = new WebRuntime(adapters, storage);
    await rt.install('custom-text', { title: 'SAVED' });
    rt.stop();
    const rt2 = new WebRuntime(adapters, storage);
    expect(rt2.getSnapshot().installed.map((i) => i.settings.title)).toEqual(['SAVED']);
  });
});

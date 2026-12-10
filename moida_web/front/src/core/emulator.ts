// 가상 키링. 펌웨어와 같은 규칙으로 메시지를 해석하고 128×64 화면을 만든다.
// - 하드웨어 없이 앱을 개발할 때 키링 대신 쓴다.
// - 실제 키링에 연결했을 때도 같은 메시지를 넣어 미리보기 화면으로 쓴다.
// 화면 규칙: docs/SCREENS.md (펌웨어 OLED 화면 hardware/main/display_oled.c가 같은 규칙으로 그린다)

import { ACK, DELETE_ALL, DEVICE_WIDGET_MAX, PROTO_VERSION, decodeMessage, type Alert, type DeviceInfo, type Widget } from '@moida/shared';
import { nullRasterizer, type Bitmap, type TextRasterizer } from './display/bitmap';
import { arrivalState } from './display/format';
import { renderAlert, renderBoot, renderClock, renderPairing, renderWidget, type RenderContext } from './display/render';

const TEXT_MAX_BYTES = 39;   // 펌웨어 WIDGET_TEXT_LEN(40) - NUL
const ROWS_MAX = 4;
const DEFAULT_DWELL = 5;
const ALERT_DWELL = 6;
const ALERT_QUEUE_MAX = 5;
const EPOCH_VALID_MIN = 1_700_000_000;

const enc = new TextEncoder();

/** 펌웨어와 같이 글자 중간에서 끊지 않고 바이트 수로 자른다. */
function truncateUtf8(s: string | undefined): string | undefined {
  if (s === undefined) return undefined;
  if (enc.encode(s).length <= TEXT_MAX_BYTES) return s;
  let out = '';
  let bytes = 0;
  for (const ch of s) {
    const n = enc.encode(ch).length;
    if (bytes + n > TEXT_MAX_BYTES) break;
    out += ch;
    bytes += n;
  }
  return out;
}

/** 지금 화면에 무엇을 보여 주는지 */
export type Screen =
  | { type: 'alert'; alert: Alert; index: number; total: number }
  | { type: 'widget'; widget: Widget; page: number; pages: number; pinned: boolean }
  | { type: 'clock' }
  | { type: 'boot' }
  | { type: 'pairing'; code: string };

export class KeyringEmulator {
  private slots: (Widget | null)[] = Array(DEVICE_WIDGET_MAX).fill(null);
  private alerts: Alert[] = [];
  private alertStartMs = 0;
  private alertsShown = 0;               // 이번 묶음에서 이미 보여 준 알림 수 ("2/3"의 2)
  private clockOffsetSec: number | null = null;
  private tzOffsetMin = 0;
  private slot = -1;
  private shownSinceMs = 0;
  connected = false;
  raster: TextRasterizer = nullRasterizer;
  private pairingCode: string | null = null;

  /** 등록 중 확인 숫자 표시 (null이면 닫기). 다른 모든 화면보다 우선 */
  setPairingCode(code: string | null) {
    this.pairingCode = code;
  }

  /** 키링 시계 (epoch 초). 동기화 전이면 0 */
  now(nowMs = Date.now()): number {
    if (this.clockOffsetSec === null) return 0;
    const t = Math.floor(nowMs / 1000) + this.clockOffsetSec;
    return t >= EPOCH_VALID_MIN ? t : 0;
  }

  info(): DeviceInfo {
    return { protocol: PROTO_VERSION, display: 'oled128x64', maxWidgets: DEVICE_WIDGET_MAX, timeSynced: this.now() !== 0 };
  }

  widgets(): Widget[] {
    return this.slots.filter((w): w is Widget => w !== null);
  }

  /** 조립이 끝난 메시지 하나를 처리하고 ACK 상태를 돌려준다. */
  handle(msg: Uint8Array, nowMs = Date.now()): number {
    const m = decodeMessage(msg);
    if (m === 'unknown') return ACK.UNKNOWN;
    if (m === null) return ACK.BAD_FORMAT;
    switch (m.type) {
      case 'time_sync':
        this.clockOffsetSec = m.epoch - Math.floor(nowMs / 1000);
        this.tzOffsetMin = m.tzOffsetMin;
        return ACK.OK;
      case 'widget_put': {
        const src = m.widget;
        const w: Widget = {
          ...src,
          label: truncateUtf8(src.label),
          title: truncateUtf8(src.title),
          value: truncateUtf8(src.value),
          sub: truncateUtf8(src.sub),
          nowAt: truncateUtf8(src.nowAt),
          rows: src.rows?.slice(0, ROWS_MAX).map((r) => truncateUtf8(r)!),
        };
        let idx = this.slots.findIndex((s) => s?.id === w.id);
        if (idx < 0) idx = this.slots.findIndex((s) => s === null);
        if (idx < 0) return ACK.STORE_FULL;
        this.slots[idx] = w;
        return ACK.OK;
      }
      case 'widget_del':
        this.slots = this.slots.map((s) => (m.id === DELETE_ALL || s?.id === m.id ? null : s));
        return ACK.OK;
      case 'alert': {
        if (this.alerts.length === 0) {
          this.alertStartMs = nowMs;
          this.alertsShown = 0;
        }
        this.alerts.push({
          dwell: m.alert.dwell,
          label: truncateUtf8(m.alert.label),
          title: truncateUtf8(m.alert.title),
          value: truncateUtf8(m.alert.value),
        });
        while (this.alerts.length > ALERT_QUEUE_MAX) {
          this.alerts.shift();   // 오래된 것부터 버림 (지금 보이는 것 포함)
          this.alertStartMs = nowMs;
        }
        return ACK.OK;
      }
    }
  }

  private visible(i: number, now: number): Widget | null {
    const w = this.slots[i];
    if (!w) return null;
    if (w.expiresAt !== 0 && now !== 0 && now >= w.expiresAt) return null;
    return w;
  }

  /** 1분 이내 도착·도착 직후인 교통 위젯이 있으면 순환을 멈추고 그 위젯에 고정 */
  private pinnedSlot(now: number): number {
    let best = -1;
    let bestRemaining = Infinity;
    for (let i = 0; i < DEVICE_WIDGET_MAX; i++) {
      const w = this.visible(i, now);
      if (!w || (w.template !== 'countdown' && w.template !== 'track')) continue;
      const a = arrivalState(w, now);
      if ((a.phase === 'imminent' || a.phase === 'arrived') && a.remaining < bestRemaining) {
        best = i;
        bestRemaining = a.remaining;
      }
    }
    return best;
  }

  /** 펌웨어 메인 루프 한 번: 지금 보여 줄 화면을 정한다. */
  current(nowMs = Date.now()): Screen {
    if (this.pairingCode) return { type: 'pairing', code: this.pairingCode };
    const now = this.now(nowMs);

    // 알림 대기열: 하나씩 dwell초 동안
    while (this.alerts.length > 0) {
      const head = this.alerts[0];
      const dwellMs = (head.dwell || ALERT_DWELL) * 1000;
      if (nowMs - this.alertStartMs < dwellMs) {
        return { type: 'alert', alert: head, index: this.alertsShown, total: this.alertsShown + this.alerts.length };
      }
      this.alerts.shift();
      this.alertsShown++;
      this.alertStartMs += dwellMs;
    }

    const visibleSlots = [...Array(DEVICE_WIDGET_MAX).keys()].filter((i) => this.visible(i, now));
    const pages = visibleSlots.length;

    const pinned = this.pinnedSlot(now);
    if (pinned >= 0) {
      this.slot = pinned;
      this.shownSinceMs = nowMs;
      return { type: 'widget', widget: this.slots[pinned]!, page: visibleSlots.indexOf(pinned), pages, pinned: true };
    }

    let w = this.slot >= 0 ? this.visible(this.slot, now) : null;
    const dwell = w?.dwell || DEFAULT_DWELL;
    if (!w || nowMs - this.shownSinceMs >= dwell * 1000) {
      w = null;
      for (let n = 1; n <= DEVICE_WIDGET_MAX; n++) {
        const i = (this.slot + n + DEVICE_WIDGET_MAX) % DEVICE_WIDGET_MAX;
        const cand = this.visible(i, now);
        if (cand) {
          this.slot = i;
          w = cand;
          break;
        }
      }
      if (!w) this.slot = -1;
      this.shownSinceMs = nowMs;
    }
    if (w) return { type: 'widget', widget: w, page: visibleSlots.indexOf(this.slot), pages, pinned: false };
    return now ? { type: 'clock' } : { type: 'boot' };
  }

  render(screen: Screen, nowMs = Date.now()): Bitmap {
    const ctx: RenderContext = {
      now: this.now(nowMs),
      nowMs,
      tzOffsetMin: this.tzOffsetMin,
      page: screen.type === 'widget' ? screen.page : 0,
      pages: screen.type === 'widget' ? screen.pages : 0,
      connected: this.connected,
    };
    switch (screen.type) {
      case 'alert': return renderAlert(this.raster, screen.alert, ctx, screen.index, screen.total);
      case 'widget': return renderWidget(this.raster, screen.widget, ctx);
      case 'clock': return renderClock(this.raster, ctx);
      case 'boot': return renderBoot(this.raster, ctx);
      case 'pairing': return renderPairing(this.raster, screen.code);
    }
  }

  /** 펌웨어 메인 루프 한 번: 지금 화면 */
  tick(nowMs = Date.now()): Bitmap {
    return this.render(this.current(nowMs), nowMs);
  }
}

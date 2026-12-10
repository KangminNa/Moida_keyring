// 위젯·알림·시스템 화면을 128×64 비트맵으로 그린다.
// 배치는 docs/SCREENS.md와 시안(https://claude.ai/artifact/37LY3QdmgCj7r38us6TMPH)을 따른다.
// 펌웨어 OLED 화면(hardware/main/display_oled.c)이 이 파일을 C로 옮긴 것이다: 한쪽을 고치면 다른 쪽도 고친다.

import { FLAG, decodeRow, type Alert, type Widget } from '@moida/shared';
import { Bitmap, SCREEN_W, type TextRasterizer } from './bitmap';
import {
  WEEKDAY,
  arrivalState,
  daysUntil,
  ddayLabel,
  formatDuration,
  localParts,
  minutesUntil,
  pad2,
  staleText,
  stopsText,
  trackFront,
} from './format';
import { BUS_H, BUS_W, TRAIN_W, drawBle, drawBus, drawMotion, drawStopSign, drawTrain, drawWeatherIcon } from './sprites';

export interface RenderContext {
  now: number;            // 키링 시계 (epoch 초), 0 = 미동기화
  nowMs: number;          // 깜빡임·애니메이션용
  tzOffsetMin: number;
  page: number;           // 몇 번째 위젯인지 (0부터)
  pages: number;
  connected: boolean;
}

const BODY_TOP = 13;
const BODY_H = 38;        // y 13–50
const FOOT_Y = 53;
const LEFT = 4;
const RIGHT = 124;
const INNER_W = RIGHT - LEFT;

/** 1Hz 깜빡임: 0.5초 켜짐, 0.5초 꺼짐 */
const blinkOn = (nowMs: number) => Math.floor(nowMs / 500) % 2 === 0;

// ---- 상태줄 ----

function drawStatus(b: Bitmap, w: Widget, ctx: RenderContext) {
  let leftX = 2;
  // 지하철: 왼쪽에 반전 동그라미 + 호선 번호
  if (w.template === 'track' && w.kind === 'subway' && w.line) {
    b.fill(3, 1, 7, 9);
    b.fill(2, 2, 9, 7);
    b.text(w.line, 6, 0, 'S', { align: 'center', color: 0 });
    leftX = 14;
  }

  let rightEdge = 126;
  const stale = staleText(w, ctx.now);
  if ((w.flags ?? 0) & FLAG.ERROR) {
    b.fill(117, 0, 10, 11);
    b.text('!', 122, 0, 'S', { align: 'center', color: 0 });
    rightEdge = 114;
  } else if (stale) {
    const tw = b.textWidth(stale, 'S') + 4;
    b.fill(127 - tw, 0, tw, 11);
    b.text(stale, 125, 0, 'S', { align: 'right', color: 0 });
    rightEdge = 124 - tw;
  } else if (ctx.pages > 1) {
    const n = Math.min(ctx.pages, 8);
    const x0 = 127 - n * 5 + 2 - 1;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * 5;
      b.fill(x, 4, 3, 3);
      if (i !== ctx.page) b.set(x + 1, 5, 0);
    }
    rightEdge = x0 - 3;
  }

  b.text(w.label ?? '', leftX, 0, 'S', { maxWidth: rightEdge - leftX });
  b.hline(0, 11, SCREEN_W);
}

const foot = (b: Bitmap, text: string | undefined, center = false) =>
  text && b.text(text, center ? 64 : LEFT, FOOT_Y, 'S', { align: center ? 'center' : 'left', maxWidth: INNER_W });

// ---- 템플릿 ----

function drawText(b: Bitmap, w: Widget) {
  const center = ((w.flags ?? 0) & FLAG.CENTER) !== 0;
  if (center) {
    const lines = b.wrap([w.title, w.value].filter(Boolean).join('\n'), 'M', INNER_W, 3);
    const y0 = BODY_TOP + Math.floor((BODY_H - lines.length * 13) / 2) + 1;
    lines.forEach((l, i) => b.text(l, 64, y0 + i * 13, 'M', { align: 'center' }));
    foot(b, w.sub, true);
    return;
  }
  if (w.title) {
    if (b.textWidth(w.title, 'L') <= INNER_W) b.text(w.title, LEFT, 15, 'L');
    else b.text(w.title, LEFT, 17, 'M', { maxWidth: INNER_W });
  }
  if (w.value) {
    const lines = b.wrap(w.value, 'S', INNER_W, 2);
    lines.forEach((l, i) => b.text(l, LEFT, 33 + i * 10, 'S'));
  }
  foot(b, w.sub);
}

function drawBig(b: Bitmap, w: Widget) {
  const center = ((w.flags ?? 0) & FLAG.CENTER) !== 0;
  const hasIcon = !!w.icon;
  const room = hasIcon ? 88 : INNER_W;
  const value = w.value ?? '';
  if (b.textWidth(value, 'XL') <= room) {
    b.text(value, center ? 64 : LEFT, BODY_TOP, 'XL', { align: center ? 'center' : 'left' });
  } else {
    b.text(value, center ? 64 : LEFT, 22, 'L', { align: center ? 'center' : 'left', maxWidth: room });
  }
  if (hasIcon) drawWeatherIcon(b, 98, 16, w.icon!);
  if (w.title) b.text(w.title, center ? 64 : LEFT, 42, 'S', { align: center ? 'center' : 'left', maxWidth: room });
  foot(b, w.sub, center);
}

function drawCountdown(b: Bitmap, w: Widget, ctx: RenderContext) {
  const a = arrivalState(w, ctx.now);
  if (a.phase === 'unknown') {
    b.text('--', LEFT, BODY_TOP, 'XL');
  } else if (a.phase === 'arrived') {
    b.fill(LEFT, 15, INNER_W, 32);
    b.text('도착', 64, 25, 'M', { align: 'center', color: 0 });
  } else if (a.phase === 'imminent') {
    const on = blinkOn(ctx.nowMs);
    if (on) b.fill(LEFT, 15, INNER_W, 32);
    b.text('곧 도착', 10, 25, 'M', { color: on ? 0 : 1 });
    b.text(`${a.remaining}초`, 118, 23, 'L', { align: 'right', color: on ? 0 : 1 });
  } else if (a.remaining >= 3600) {
    b.text(formatDuration(a.remaining), LEFT, 22, 'L');
  } else {
    const min = Math.floor(a.remaining / 60);
    const wNum = b.text(String(min), LEFT, BODY_TOP, 'XL');
    b.text('분', LEFT + wNum + 2, 33, 'M');
  }
  if (a.next && a.phase !== 'arrived') {
    b.text('다음', 80, 14, 'S');
    b.text(`${minutesUntil(a.next, ctx.now)}분`, 80, 26, 'M');
  }
  foot(b, w.sub);
}

function drawList(b: Bitmap, w: Widget) {
  const rows = (w.rows ?? []).slice(0, 3).map(decodeRow);
  rows.forEach((r, i) => {
    const y = 14 + i * 13;
    const hasPos = r.pos !== undefined && !Number.isNaN(r.pos);
    b.text(r.name, LEFT, y, 'M', { maxWidth: hasPos ? 38 : 80 });
    b.text(r.value, RIGHT, y, 'M', { align: 'right', maxWidth: 30 });
    if (hasPos) {
      b.hline(44, y + 8, 50);
      b.fill(44 + Math.round(r.pos! * (50 - 5)), y + 5, 5, 3);
    }
  });
}

function drawTrack(b: Bitmap, w: Widget, ctx: RenderContext) {
  const kind = w.kind ?? 'bus';
  const a = arrivalState(w, ctx.now);
  const stops = a.rolledOver ? undefined : w.stopsLeft;

  // 윗줄: 남은 시간 · 남은 정거장
  if (a.phase === 'arrived') {
    b.fill(LEFT, 14, INNER_W, 14);
    b.text(kind === 'bus' ? '도착 · 탑승하세요' : '도착', 64, 15, 'M', { align: 'center', color: 0 });
  } else if (a.phase === 'imminent') {
    const on = blinkOn(ctx.nowMs);
    if (on) b.fill(LEFT, 14, 52, 14);
    b.text('곧 도착', LEFT + 3, 15, 'M', { color: on ? 0 : 1 });
    b.text(`${a.remaining}초`, RIGHT, 12, 'L', { align: 'right' });
  } else if (a.phase === 'normal') {
    b.text(formatDuration(a.remaining), LEFT, 12, 'L', { maxWidth: 70 });
    b.text(stopsText(kind, stops), RIGHT, 16, 'S', { align: 'right' });
  } else {
    b.text('--', LEFT, 12, 'L');
  }

  const remaining = a.phase === 'unknown' ? 99999 : a.remaining;
  const moving = a.phase === 'imminent';
  const frame = Math.floor(ctx.nowMs / 250) % 2;

  if (kind === 'bus') {
    b.hline(LEFT, 49, INNER_W);
    for (const tx of [22, 46, 70, 94]) b.fill(tx, 50, 1, 2);
    drawStopSign(b, 117, 30);
    const front = a.phase === 'arrived' ? 116 : trackFront(remaining, stops, { endX: 116, minX: 26, spacing: 24, slots: 4 });
    const x = front - BUS_W;
    drawBus(b, x, 49 - BUS_H, moving ? frame : 0, a.phase === 'arrived');
    if (moving) drawMotion(b, x - 2, 36);
  } else {
    b.fill(0, 47, SCREEN_W, 2);
    const front = a.phase === 'arrived' ? 112 : trackFront(remaining, stops, { endX: 111, minX: 16, spacing: 32, slots: 3 });
    // 앞쪽 역: 열차가 지나가면 사라짐
    for (const sx of [12, 44, 76]) {
      if (sx > front) {
        b.fill(sx, 45, 5, 5);
        b.fill(sx + 1, 46, 3, 3, 0);
      }
    }
    b.fill(112, 44, 7, 7);
    const x = front - TRAIN_W;
    drawTrain(b, x, 37);
    if (moving) drawMotion(b, x - 2, 36);
  }

  // 하단줄
  const parts: string[] = [];
  if (kind === 'subway' && w.nowAt && a.phase === 'normal' && !a.rolledOver) parts.push(`현재 ${w.nowAt}`);
  else if (w.sub) parts.push(w.sub);
  if (a.next && a.phase !== 'unknown') parts.push(`다음 ${minutesUntil(a.next, ctx.now)}분`);
  foot(b, parts.join(' · '));
}

function drawDday(b: Bitmap, w: Widget, ctx: RenderContext) {
  if (!ctx.now || !w.target) {
    b.text('--', 64, BODY_TOP, 'XL', { align: 'center' });
  } else {
    const days = daysUntil(w.target, ctx.now, ctx.tzOffsetMin);
    const label = ddayLabel(days);
    if (days === 0) {
      const tw = b.textWidth(label, 'XL') + 8;
      b.fill(64 - Math.ceil(tw / 2), BODY_TOP, tw, 34);
      b.text(label, 64, BODY_TOP + 1, 'XL', { align: 'center', color: 0 });
    } else {
      b.text(label, 64, BODY_TOP, 'XL', { align: 'center', maxWidth: INNER_W });
    }
  }
  foot(b, [w.title, w.sub].filter(Boolean).join(' · '), true);
}

// ---- 공개 함수 ----

export function renderWidget(raster: TextRasterizer, w: Widget, ctx: RenderContext): Bitmap {
  const b = new Bitmap(raster);
  drawStatus(b, w, ctx);
  switch (w.template) {
    case 'text': drawText(b, w); break;
    case 'big': drawBig(b, w); break;
    case 'countdown': drawCountdown(b, w, ctx); break;
    case 'list': drawList(b, w); break;
    case 'track': drawTrack(b, w, ctx); break;
    case 'dday': drawDday(b, w, ctx); break;
  }
  return b;
}

/** 알림: 상단 반전 띠(앱 이름 · 시각 또는 순번) + 발신자 + 내용 3줄 */
export function renderAlert(raster: TextRasterizer, a: Alert, ctx: RenderContext, index: number, total: number): Bitmap {
  const b = new Bitmap(raster);
  b.fill(0, 0, SCREEN_W, 12);
  let right = '';
  if (total > 1) right = `${index + 1}/${total}`;
  else if (ctx.now) {
    const t = localParts(ctx.now, ctx.tzOffsetMin);
    right = `${pad2(t.hour)}:${pad2(t.minute)}`;
  }
  const rw = right ? b.text(right, 126, 1, 'S', { align: 'right', color: 0 }) + 4 : 0;
  b.text(a.label ?? '알림', 2, 1, 'S', { color: 0, maxWidth: 124 - rw });
  if (a.title) b.text(a.title, LEFT, 14, 'M', { maxWidth: INNER_W });
  const lines = b.wrap(a.value ?? '', 'S', INNER_W, 3);
  lines.forEach((l, i) => b.text(l, LEFT, 28 + i * 10, 'S'));
  return b;
}

/** 위젯이 없을 때: 시계 */
export function renderClock(raster: TextRasterizer, ctx: RenderContext): Bitmap {
  const b = new Bitmap(raster);
  const t = localParts(ctx.now, ctx.tzOffsetMin);
  b.text(`${pad2(t.hour)}:${pad2(t.minute)}`, 64, BODY_TOP, 'XL', { align: 'center' });
  b.text(`${t.month}월 ${t.day}일 ${WEEKDAY[t.weekday]}요일`, 64, FOOT_Y, 'S', { align: 'center' });
  if (ctx.connected) drawBle(b, 121, 1);
  return b;
}

/** 등록 중: 앱과 같은 숫자인지 확인 (BLE 보안 연결 Numeric Comparison) */
export function renderPairing(raster: TextRasterizer, code: string): Bitmap {
  const b = new Bitmap(raster);
  b.fill(0, 0, SCREEN_W, 12);
  b.text('키링 등록', 64, 1, 'S', { align: 'center', color: 0 });
  b.text(`${code.slice(0, 3)} ${code.slice(3)}`, 64, 15, 'XL', { align: 'center' });
  b.text('앱의 숫자와 같나요?', 64, FOOT_Y, 'S', { align: 'center' });
  return b;
}

/** 처음 켰을 때: 저장된 위젯도 없고 시계도 맞춰지지 않음 */
export function renderBoot(raster: TextRasterizer, ctx: RenderContext): Bitmap {
  const b = new Bitmap(raster);
  b.text('MOIDA KEY', 64, 15, 'M', { align: 'center' });
  b.text(ctx.connected ? '연결됨' : '앱에서 키링을', 64, 33, 'S', { align: 'center' });
  if (!ctx.connected) b.text('연결해 주세요', 64, 43, 'S', { align: 'center' });
  return b;
}

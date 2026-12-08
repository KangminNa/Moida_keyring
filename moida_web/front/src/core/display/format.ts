// 화면에 쓰는 시간 계산. 모두 기기가 스스로 하는 계산이다 (폰 연결이 끊겨도 동작).

import type { TrackKind, Widget } from '@moida/shared';

export const IMMINENT_SEC = 60;   // 이보다 적게 남으면 "곧 도착"
export const ARRIVED_SEC = 30;    // 도착 후 이만큼 "도착" 표시

/** 남은 시간 글자: 45초 / 3분 / 1시간 5분 */
export function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.max(0, sec)}초`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

/** 다음 차까지 분 (올림) */
export const minutesUntil = (target: number, now: number) => Math.max(0, Math.ceil((target - now) / 60));

export type ArrivalPhase = 'unknown' | 'normal' | 'imminent' | 'arrived';

export interface Arrival {
  phase: ArrivalPhase;
  remaining: number;     // 초
  target: number;        // 지금 보여 주는 차의 도착 시각 (도착 후 30초가 지나면 다음 차)
  next?: number;         // 그다음 차
  rolledOver: boolean;   // 다음 차로 넘어갔는지 (넘어가면 남은 정거장 수를 모름)
}

/** 도착 시각으로 지금 상태를 정한다. 도착 후 30초가 지나면 다음 차로 넘어간다. */
export function arrivalState(w: Pick<Widget, 'target' | 'nextTarget'>, now: number): Arrival {
  let target = w.target ?? 0;
  let next = w.nextTarget;
  let rolledOver = false;
  if (!now || !target) return { phase: 'unknown', remaining: 0, target, next, rolledOver };
  if (now - target >= ARRIVED_SEC && next && next > target) {
    target = next;
    next = undefined;
    rolledOver = true;
  }
  const remaining = target - now;
  let phase: ArrivalPhase = 'normal';
  if (remaining <= 0) phase = remaining > -ARRIVED_SEC ? 'arrived' : 'unknown';
  else if (remaining < IMMINENT_SEC) phase = 'imminent';
  return { phase, remaining, target, next, rolledOver };
}

/** 남은 정거장 글자 */
export function stopsText(kind: TrackKind, stops: number | undefined): string {
  if (stops === undefined) return '';
  if (kind === 'subway') return stops >= 2 ? `${stops}역 전` : stops === 1 ? '전역 출발' : '진입 중';
  return stops >= 1 ? `${stops}정거장 전` : '곧 도착';
}

/**
 * 탈것 앞머리의 x 좌표.
 * 1) 남은 시간으로 위치를 잡고(windowSec 이상 남으면 맨 왼쪽),
 * 2) 남은 정거장 수가 있으면 그 칸 안으로 제한한다.
 *    칸 k(남은 정거장 k개) = [endX - spacing*(k+1), endX - spacing*k]
 */
export function trackFront(
  remaining: number,
  stops: number | undefined,
  o: { endX: number; minX: number; spacing: number; slots: number; windowSec?: number },
): number {
  const windowSec = o.windowSec ?? 600;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const byTime = clamp(o.endX - (Math.max(0, remaining) / windowSec) * (o.endX - o.minX), o.minX, o.endX);
  if (stops === undefined) return Math.round(byTime);
  const k = Math.min(stops, o.slots);
  const hi = Math.max(o.minX, o.endX - o.spacing * k);
  const lo = Math.max(o.minX, o.endX - o.spacing * (k + 1));
  return Math.round(clamp(byTime, lo, hi));
}

/** 오래된 정보 표시: 갱신 주기의 3배(최소 2분)가 지나면 "N분 전" */
export function staleText(w: Pick<Widget, 'updatedAt' | 'refreshSec'>, now: number): string | null {
  if (!now || !w.updatedAt || !w.refreshSec) return null;
  const age = now - w.updatedAt;
  if (age < Math.max(120, w.refreshSec * 3)) return null;
  if (age < 3600) return `${Math.floor(age / 60)}분 전`;
  if (age < 86400) return `${Math.floor(age / 3600)}시간 전`;
  return `${Math.floor(age / 86400)}일 전`;
}

/** 현지 시각 (tzOffsetMin: UTC 대비 분, 한국 = 540) */
export function localParts(now: number, tzOffsetMin: number) {
  const d = new Date((now + tzOffsetMin * 60) * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

export const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
export const pad2 = (n: number) => String(n).padStart(2, '0');

/** 디데이: target = 그날 현지 0시(epoch). 0 = 당일 */
export function daysUntil(target: number, now: number, tzOffsetMin: number): number {
  const local = now + tzOffsetMin * 60;
  const todayStart = local - (((local % 86400) + 86400) % 86400) - tzOffsetMin * 60;
  return Math.round((target - todayStart) / 86400);
}

export function ddayLabel(days: number): string {
  return days > 0 ? `D-${days}` : days === 0 ? 'D-DAY' : `D+${-days}`;
}

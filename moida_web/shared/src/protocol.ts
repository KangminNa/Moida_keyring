// MOIDA KEY BLE 프로토콜 v1
// 규격: docs/ARCHITECTURE.md §5, 화면: docs/SCREENS.md
// v0 → v1: 필드 6~14, 템플릿 5(TRACK)·6(DDAY), 위젯 flags 추가.
// 펌웨어(hardware/main/protocol.h)는 0.3.0부터 v1. 그 전 펌웨어(v0)는 템플릿 5·6을 형식 오류로 거절한다.

const uuid = (n: number) => `4d4f4944-4100-4b45-5900-00000000000${n}`;
export const SERVICE_UUID = uuid(0);
export const RX_UUID = uuid(1);
export const TX_UUID = uuid(2);
/** 등록 정보(serial·claim secret JSON). 보안 연결(숫자 확인)이 된 뒤에만 읽힌다 */
export const IDENTITY_UUID = uuid(3);
export const DEVICE_NAME = 'MOIDA-KEY';
export const PROTO_VERSION = 1;

export const MSG = {
  TIME_SYNC: 0x01,
  WIDGET_PUT: 0x10,
  WIDGET_DEL: 0x11,
  ALERT: 0x20,
  ACK: 0x81,
  HELLO: 0x82,
} as const;

export const FIELD = {
  TITLE: 1,        // str  본문 제목 / 알림 발신자
  VALUE: 2,        // str  본문 값 / 알림 내용
  SUB: 3,          // str  하단줄
  TARGET: 4,       // u32  목표 시각 (COUNTDOWN·TRACK: 도착, DDAY: 그날 0시)
  ROW: 5,          // str  LIST 행 "이름\t값\t위치(0~100, 생략 가능)"
  LABEL: 6,        // str  상태줄 / 알림 앱 이름
  ICON: 7,         // u8   아이콘 코드 (ICON)
  NEXT_TARGET: 8,  // u32  다음 차 도착 시각
  STOPS_LEFT: 9,   // u8   남은 정거장·역 수
  KIND: 10,        // u8   TRACK 종류 (KIND)
  LINE: 11,        // str  지하철 호선 표시 ("2")
  NOW_AT: 12,      // str  열차 현재 위치 역 이름
  UPDATED_AT: 13,  // u32  데이터 갱신 시각
  REFRESH: 14,     // u32  갱신 주기(초) — "N분 전" 판단용
} as const;

type FieldType = 'str' | 'u8' | 'u32';
const FIELD_TYPE: Record<number, FieldType> = {
  1: 'str', 2: 'str', 3: 'str', 4: 'u32', 5: 'str', 6: 'str', 7: 'u8',
  8: 'u32', 9: 'u8', 10: 'u8', 11: 'str', 12: 'str', 13: 'u32', 14: 'u32',
};

export type TemplateName = 'text' | 'big' | 'countdown' | 'list' | 'track' | 'dday';
export const TEMPLATE_CODE: Record<TemplateName, number> = { text: 1, big: 2, countdown: 3, list: 4, track: 5, dday: 6 };
export const TEMPLATE_BY_CODE: Record<number, TemplateName> = { 1: 'text', 2: 'big', 3: 'countdown', 4: 'list', 5: 'track', 6: 'dday' };

/** 위젯 flags (WIDGET_PUT 헤더 4번째 바이트) */
export const FLAG = {
  ERROR: 1,    // 마지막 갱신 실패 — 값은 유지하고 상태줄에 "!"
  CENTER: 2,   // TEXT·BIG 가운데 정렬
} as const;

export const ICON = { NONE: 0, CLEAR: 1, CLOUDY: 2, RAIN: 3, SNOW: 4, FOG: 5, STORM: 6 } as const;
export type TrackKind = 'bus' | 'subway';
const KIND_CODE: Record<TrackKind, number> = { bus: 1, subway: 2 };
const KIND_BY_CODE: Record<number, TrackKind> = { 1: 'bus', 2: 'subway' };

export const ACK = { OK: 0, BAD_FORMAT: 1, STORE_FULL: 2, TOO_LARGE: 3, UNKNOWN: 4, TIMEOUT: -1 } as const;
export const ACK_TEXT: Record<number, string> = {
  0: '성공', 1: '형식 오류', 2: '저장 공간 부족', 3: '크기 초과', 4: '알 수 없는 메시지', [-1]: '응답 시간 초과',
};

export const DEVICE_WIDGET_MAX = 8;
export const DELETE_ALL = 0xff;

/** 키링 한 화면 분량의 데이터 */
export interface Widget {
  id: number;
  template: TemplateName;
  dwell: number;          // 표시 시간(초)
  flags?: number;         // FLAG 비트
  expiresAt: number;      // epoch 초, 0 = 만료 없음
  label?: string;
  title?: string;
  value?: string;
  sub?: string;
  target?: number;
  nextTarget?: number;
  rows?: string[];
  icon?: number;
  stopsLeft?: number;
  kind?: TrackKind;
  line?: string;
  nowAt?: string;
  updatedAt?: number;
  refreshSec?: number;
}

export interface Alert {
  dwell: number;
  label?: string;   // 앱 이름 (카카오톡)
  title?: string;   // 발신자
  value?: string;   // 내용
}

/** LIST 행 */
export interface ListRow {
  name: string;
  value: string;
  pos?: number;     // 0~1, 1 = 정류장 도착
}

export const encodeRow = (r: ListRow) =>
  [r.name, r.value, r.pos === undefined ? '' : String(Math.round(Math.max(0, Math.min(1, r.pos)) * 100))].join('\t');

export function decodeRow(s: string): ListRow {
  const [name = '', value = '', pos = ''] = s.split('\t');
  return { name, value, pos: pos === '' ? undefined : Number(pos) / 100 };
}

const utf8 = new TextEncoder();
const utf8d = new TextDecoder();

const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const i16 = (v: number) => [v & 255, (v >> 8) & 255];
const rdU32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

type FieldEntry = [number, string | number | undefined];

function encodeFields(list: FieldEntry[]): number[] {
  const out: number[] = [];
  for (const [key, val] of list) {
    if (val === undefined || val === '') continue;
    const type = FIELD_TYPE[key];
    let bytes: number[];
    if (type === 'u8') bytes = [Number(val) & 255];
    else if (type === 'u32') bytes = u32(Number(val));
    else bytes = Array.from(utf8.encode(String(val)));
    if (bytes.length > 255) bytes = bytes.slice(0, 255);
    out.push(key, bytes.length, ...bytes);
  }
  return out;
}

export function encodeTimeSync(epochSec: number, tzOffsetMin: number): Uint8Array {
  return new Uint8Array([MSG.TIME_SYNC, ...u32(epochSec), ...i16(tzOffsetMin)]);
}

export function encodeWidgetPut(w: Widget): Uint8Array {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return new Uint8Array([
    MSG.WIDGET_PUT, w.id, TEMPLATE_CODE[w.template], clamp(w.dwell), (w.flags ?? 0) & 255, ...u32(w.expiresAt),
    ...encodeFields([
      [FIELD.LABEL, w.label],
      [FIELD.TITLE, w.title],
      [FIELD.VALUE, w.value],
      [FIELD.SUB, w.sub],
      [FIELD.TARGET, w.target],
      [FIELD.NEXT_TARGET, w.nextTarget],
      [FIELD.ICON, w.icon || undefined],
      [FIELD.STOPS_LEFT, w.stopsLeft],
      [FIELD.KIND, w.kind ? KIND_CODE[w.kind] : undefined],
      [FIELD.LINE, w.line],
      [FIELD.NOW_AT, w.nowAt],
      [FIELD.UPDATED_AT, w.updatedAt],
      [FIELD.REFRESH, w.refreshSec],
      ...(w.rows ?? []).map((r): FieldEntry => [FIELD.ROW, r]),
    ]),
  ]);
}

export function encodeWidgetDel(id: number): Uint8Array {
  return new Uint8Array([MSG.WIDGET_DEL, id]);
}

export function encodeAlert(a: Alert): Uint8Array {
  return new Uint8Array([
    MSG.ALERT, a.dwell,
    ...encodeFields([[FIELD.LABEL, a.label], [FIELD.TITLE, a.title], [FIELD.VALUE, a.value]]),
  ]);
}

/** 메시지를 [seq][index][count][chunk] 프레임으로 나눈다. */
export function toFrames(msg: Uint8Array, seq: number, chunkSize: number): Uint8Array<ArrayBuffer>[] {
  const count = Math.max(1, Math.ceil(msg.length / chunkSize));
  if (count > 255) throw new Error('message too large');
  const frames: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < count; i++) {
    const chunk = msg.subarray(i * chunkSize, (i + 1) * chunkSize);
    const f = new Uint8Array(3 + chunk.length);
    f.set([seq, i, count]);
    f.set(chunk, 3);
    frames.push(f);
  }
  return frames;
}

// ---- 기기 → 앱 ----

/** HELLO의 display_type: 2 = 128x64 OLED. (1은 예전 1602 LCD가 쓰던 값이라 다시 쓰지 않는다) */
const DISPLAY_OLED = 2;

export interface DeviceInfo {
  protocol: number;
  display: 'oled128x64' | 'unknown';
  maxWidgets: number;
  timeSynced: boolean;
}

export type Notify =
  | { type: 'ack'; seq: number; status: number }
  | { type: 'hello'; info: DeviceInfo }
  | { type: 'unknown'; bytes: Uint8Array };

export function decodeNotify(b: Uint8Array): Notify {
  if (b[0] === MSG.ACK && b.length >= 3) return { type: 'ack', seq: b[1], status: b[2] };
  if (b[0] === MSG.HELLO && b.length >= 5) {
    return {
      type: 'hello',
      info: {
        protocol: b[1],
        display: b[2] === DISPLAY_OLED ? 'oled128x64' : 'unknown',
        maxWidgets: b[3],
        timeSynced: b[4] === 1,
      },
    };
  }
  return { type: 'unknown', bytes: b };
}

export function encodeHello(info: DeviceInfo): Uint8Array {
  const d = info.display === 'oled128x64' ? DISPLAY_OLED : 0;
  return new Uint8Array([MSG.HELLO, info.protocol, d, info.maxWidgets, info.timeSynced ? 1 : 0]);
}

// ---- 앱 → 기기 메시지 해석 (가상 키링과 테스트에서 사용) ----

export type Decoded =
  | { type: 'time_sync'; epoch: number; tzOffsetMin: number }
  | { type: 'widget_put'; widget: Widget }
  | { type: 'widget_del'; id: number }
  | { type: 'alert'; alert: Alert };

type DecodedFields = Omit<Widget, 'id' | 'template' | 'dwell' | 'expiresAt' | 'flags'>;

function decodeFields(b: Uint8Array, start: number): DecodedFields | null {
  const out: DecodedFields = {};
  let i = start;
  while (i < b.length) {
    if (i + 2 > b.length) return null;
    const key = b[i], len = b[i + 1];
    if (i + 2 + len > b.length) return null;
    const v = b.subarray(i + 2, i + 2 + len);
    const type = FIELD_TYPE[key];
    if (type === 'u32' && len !== 4) return null;
    if (type === 'u8' && len !== 1) return null;
    const str = () => utf8d.decode(v);
    switch (key) {
      case FIELD.TITLE: out.title = str(); break;
      case FIELD.VALUE: out.value = str(); break;
      case FIELD.SUB: out.sub = str(); break;
      case FIELD.TARGET: out.target = rdU32(v, 0); break;
      case FIELD.ROW: (out.rows ??= []).push(str()); break;
      case FIELD.LABEL: out.label = str(); break;
      case FIELD.ICON: out.icon = v[0]; break;
      case FIELD.NEXT_TARGET: out.nextTarget = rdU32(v, 0); break;
      case FIELD.STOPS_LEFT: out.stopsLeft = v[0]; break;
      case FIELD.KIND: out.kind = KIND_BY_CODE[v[0]]; break;
      case FIELD.LINE: out.line = str(); break;
      case FIELD.NOW_AT: out.nowAt = str(); break;
      case FIELD.UPDATED_AT: out.updatedAt = rdU32(v, 0); break;
      case FIELD.REFRESH: out.refreshSec = rdU32(v, 0); break;
      default: break;   // 모르는 필드는 무시 (앞으로 추가될 필드와 호환)
    }
    i += 2 + len;
  }
  return out;
}

/** 형식이 틀리면 null, 모르는 메시지면 'unknown' */
export function decodeMessage(b: Uint8Array): Decoded | null | 'unknown' {
  if (b.length < 1) return null;
  switch (b[0]) {
    case MSG.TIME_SYNC:
      if (b.length < 5) return null;
      return { type: 'time_sync', epoch: rdU32(b, 1), tzOffsetMin: b.length >= 7 ? ((b[5] | (b[6] << 8)) << 16) >> 16 : 0 };
    case MSG.WIDGET_PUT: {
      if (b.length < 9) return null;
      const template = TEMPLATE_BY_CODE[b[2]];
      if (!template || b[1] === DELETE_ALL) return null;
      const f = decodeFields(b, 9);
      if (!f) return null;
      return { type: 'widget_put', widget: { ...f, id: b[1], template, dwell: b[3], flags: b[4], expiresAt: rdU32(b, 5) } };
    }
    case MSG.WIDGET_DEL:
      if (b.length < 2) return null;
      return { type: 'widget_del', id: b[1] };
    case MSG.ALERT: {
      if (b.length < 2) return null;
      const f = decodeFields(b, 2);
      if (!f) return null;
      return { type: 'alert', alert: { dwell: b[1], label: f.label, title: f.title, value: f.value } };
    }
    default:
      return 'unknown';
  }
}

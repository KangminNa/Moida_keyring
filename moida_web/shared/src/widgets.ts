// 위젯 만들기 (docs/ARCHITECTURE.md D2).
// 서버(GET /widgets)가 이 코드로 키링의 위젯을 만들고, 앱 화면과 네이티브 백그라운드 갱신이 같은 응답을 쓴다.
// 앱은 등록 전 둘러보기(가짜 데이터)에서만 같은 코드를 직접 돌린다 (front/src/core/widgets.ts).

import { DELETE_ALL, encodeTimeSync, encodeWidgetDel, encodeWidgetPut, FLAG, type Widget } from './protocol';
import { findDefinition } from './functions/catalog';
import { runFunction, type AdapterCall } from './functions/template';
import { toBase64 } from './bytes';

/** 다음 갱신까지 최소·최대 (interval 기능이 없으면 최대) */
export const MIN_REFRESH_SEC = 30;
export const MAX_REFRESH_SEC = 30 * 60;

export interface RenderedWidget {
  instanceId: string;
  functionId: string;
  /** 키링 위젯 칸 = Widget.id */
  slot: number;
  /** 화면(미리보기)용 위젯. 만들지 못했고 이전 값도 없으면 null */
  widget: Widget | null;
  /** 키링에 그대로 보낼 WIDGET_PUT 메시지 (base64). widget이 null이면 null */
  message: string | null;
  /** 이번에 갱신하지 못한 이유 (이전 값에 "갱신 실패" 표시를 켜서 준다) */
  error?: string;
  /** 이 위젯을 다시 만들 때까지 초 (null = 다시 만들 필요 없음) */
  ttl: number | null;
}

export interface RenderedWidgets {
  items: RenderedWidget[];
  /** 서버 시각(초). 키링 TIME_SYNC·"N분 전" 계산에 쓴다 */
  serverTime: number;
  /** 이 뒤에 다시 물어보면 된다 (초) */
  nextRefreshSec: number;
  /**
   * 키링을 처음부터 맞출 때 items보다 먼저 보낼 메시지 (base64): 시계(TIME_SYNC) → 전체 삭제.
   * GET /widgets?tz=<분> 일 때만. 네이티브가 메시지 형식을 몰라도 되게 서버가 만든다
   */
  sync?: string[];
}

/** POST /widgets/preview 응답 */
export interface PreviewedWidget {
  widget: Widget | null;
  message: string | null;
  error?: string;
  ttl: number | null;
}

/** 키링에 보낼 WIDGET_PUT 메시지 (base64) */
export const widgetMessage = (w: Widget) => toBase64(encodeWidgetPut(w));

/** 키링을 처음부터 맞추는 메시지: 시계 → 전체 삭제 (그다음 위젯 전체를 보낸다) */
export const resetMessages = (nowSec: number, tzOffsetMin: number) => [
  toBase64(encodeTimeSync(nowSec, tzOffsetMin)),
  toBase64(encodeWidgetDel(DELETE_ALL)),
];

/** 갱신하지 못했을 때: 이전 값은 지우지 않고 "갱신 실패" 표시만 켠다 (docs/SCREENS.md §5) */
export const markFailed = (w: Widget): Widget => ({ ...w, flags: (w.flags ?? 0) | FLAG.ERROR });

/** 위젯을 만들 설치 기능 하나 */
export interface WidgetJob {
  instanceId: string;
  functionId: string;
  slot: number;
  settings: Record<string, string>;
  enabled: boolean;
}

/** 마지막으로 만든 위젯 (서버: KV, 앱: 메모리). 실패했을 때 이 값에 "갱신 실패" 표시를 켜서 준다 */
export interface LastWidgets {
  get(instanceId: string): Promise<Widget | null>;
  set(instanceId: string, w: Widget): Promise<void>;
}

/** 설치 기능 전체 → 위젯 전체 (꺼진 것·모르는 기능은 건너뜀) */
export async function renderAll(jobs: WidgetJob[], call: AdapterCall, last: LastWidgets, nowSec = Math.floor(Date.now() / 1000)): Promise<RenderedWidgets> {
  const items: RenderedWidget[] = [];
  for (const job of jobs) {
    if (!job.enabled) continue;
    const def = findDefinition(job.functionId);
    if (!def) continue;
    const r = await runFunction(def, job.slot, job.settings, call, nowSec);
    let widget: Widget | null = r.widget ?? null;
    if (widget) await last.set(job.instanceId, widget);
    else {
      const prev = await last.get(job.instanceId);
      widget = prev ? markFailed(prev) : null;
    }
    items.push({
      instanceId: job.instanceId,
      functionId: job.functionId,
      slot: job.slot,
      widget,
      message: widget ? widgetMessage(widget) : null,
      ...(r.error ? { error: r.error } : {}),
      ttl: def.trigger.type === 'interval' ? r.ttl : null,
    });
  }
  const ttls = items.map((i) => i.ttl).filter((t): t is number => t !== null);
  const next = ttls.length ? Math.min(...ttls) : MAX_REFRESH_SEC;
  return { items, serverTime: nowSec, nextRefreshSec: Math.min(MAX_REFRESH_SEC, Math.max(MIN_REFRESH_SEC, next)) };
}

/** 기능 하나 미리보기 (설치 전·설정 바꿀 때). 위젯 칸은 0 */
export async function previewOne(functionId: string, settings: Record<string, string>, call: AdapterCall): Promise<PreviewedWidget> {
  const def = findDefinition(functionId);
  if (!def) return { widget: null, message: null, error: 'UNKNOWN_FUNCTION', ttl: null };
  const r = await runFunction(def, 0, settings, call);
  return r.widget
    ? { widget: r.widget, message: widgetMessage(r.widget), ttl: r.ttl }
    : { widget: null, message: null, error: r.error, ttl: r.ttl };
}

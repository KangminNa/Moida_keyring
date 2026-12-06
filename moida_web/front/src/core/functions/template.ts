import { FLAG, encodeRow, type Widget } from '../protocol';
import type { DisplayFields, FunctionDefinition } from './types';

const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g;
const SINGLE = /^\{\{\s*([\w.]+)\s*\}\}$/;

function lookup(path: string, root: Record<string, unknown>): unknown {
  let cur: unknown = root;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

const asText = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export interface TemplateContext {
  settings: Record<string, string>;
  data: Record<string, unknown>;
}

const applySettings = (tpl: string, settings: Record<string, string>) =>
  tpl.replace(PLACEHOLDER, (m, path: string) => (path.startsWith('settings.') ? asText(lookup(path.slice(9), settings)) : m));

const applyData = (tpl: string, data: Record<string, unknown>) =>
  tpl.replace(PLACEHOLDER, (m, path: string) => (path.startsWith('data.') ? asText(lookup(path.slice(5), data)) : m));

/** 1단계: {{settings.*}}, 2단계: {{data.*}} */
export function interpolate(tpl: string, ctx: TemplateContext): string {
  return applyData(applySettings(tpl, ctx.settings), ctx.data);
}

/** 설정값 치환 후 "{{data.x}}" 하나만 남으면 원래 값(숫자·배열)을 그대로 돌려준다. */
export function resolveRaw(tpl: string, ctx: TemplateContext): unknown {
  const s = applySettings(tpl, ctx.settings).trim();
  const m = SINGLE.exec(s);
  if (m && m[1].startsWith('data.')) return lookup(m[1].slice(5), ctx.data);
  return applyData(s, ctx.data);
}

function asRow(v: unknown): string {
  if (v && typeof v === 'object' && !Array.isArray(v) && 'name' in v) {
    const r = v as { name: unknown; value?: unknown; pos?: unknown };
    return encodeRow({ name: asText(r.name), value: asText(r.value), pos: typeof r.pos === 'number' ? r.pos : undefined });
  }
  return asText(v);
}

function resolveRows(rows: DisplayFields['rows'], ctx: TemplateContext): string[] | undefined {
  if (rows === undefined) return undefined;
  if (typeof rows === 'string') {
    const v = resolveRaw(rows, ctx);
    if (Array.isArray(v)) return v.map(asRow);
    return asText(v).split('\n').filter(Boolean);
  }
  return rows.map((r) => interpolate(r, ctx)).filter(Boolean);
}

/** 숫자 필드: 정수가 아니면 undefined */
function resolveInt(t: string | undefined, ctx: TemplateContext): number | undefined {
  if (t === undefined) return undefined;
  const raw = resolveRaw(t, ctx);
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
}

/**
 * 정의서 + 설정 + 어댑터 데이터 → 키링 위젯
 * fetchedAt/ttl: 어댑터 응답의 fetched_at·ttl. 키링은 이걸로 "N분 전"(오래된 정보)을 판단한다.
 */
export function buildWidget(
  def: FunctionDefinition,
  widgetId: number,
  ctx: TemplateContext,
  fetchedAt: number,
  ttl?: number,
): Widget {
  const f = def.display.fields;
  const text = (t?: string) => (t === undefined ? undefined : interpolate(t, ctx) || undefined);
  const expireAfter = def.display.expireAfter ?? 0;
  const fetched = def.fetch !== undefined;
  return {
    id: widgetId,
    template: def.display.template,
    dwell: def.display.dwell ?? 5,
    flags: def.display.align === 'center' ? FLAG.CENTER : 0,
    expiresAt: expireAfter > 0 ? fetchedAt + expireAfter : 0,
    label: text(f.label),
    title: text(f.title),
    value: text(f.value),
    sub: text(f.sub),
    target: resolveInt(f.target, ctx),
    nextTarget: resolveInt(f.nextTarget, ctx),
    stopsLeft: resolveInt(f.stopsLeft, ctx),
    icon: resolveInt(f.icon, ctx),
    kind: def.display.kind,
    line: text(f.line),
    nowAt: text(f.nowAt),
    rows: resolveRows(f.rows, ctx),
    updatedAt: fetched ? fetchedAt : undefined,
    refreshSec: fetched && ttl ? ttl : undefined,
  };
}

/** 정의서의 fetch.params에 설정값을 넣는다. */
export function resolveParams(params: Record<string, string>, settings: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) out[k] = interpolate(v, { settings, data: {} });
  return out;
}

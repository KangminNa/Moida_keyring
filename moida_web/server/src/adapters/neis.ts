// NEIS 교육정보 개방 포털 (교육부 공식) — 학교 검색(schoolInfo)과 급식 식단(mealServiceDietInfo).
// 인증키(NEIS_KEY)가 없어도 되지만 그때는 한 번에 5건까지만 준다.
//   응답: { "<서비스>": [ { head: [ {list_total_count}, {RESULT: {CODE, MESSAGE}} ] }, { row: [...] } ] }
//   결과 없음: { RESULT: { CODE: "INFO-200", ... } }

import { cleanDishes, type MealDay, type MealPlace } from '@moida/shared';
import { UPSTREAM_TIMEOUT_MS } from './seoulApi';

export const NEIS_BASE = 'https://open.neis.go.kr/hub';

type Row = Record<string, unknown>;
export type NeisResult = { ok: true; rows: Row[] } | { ok: false; error: string };

/** 응답 본문 → 행 목록 (테스트용으로 분리) */
export function parseNeis(service: string, body: unknown): NeisResult {
  const b = body as Record<string, unknown> | null;
  const top = b?.RESULT as { CODE?: string } | undefined;
  if (top?.CODE === 'INFO-200') return { ok: true, rows: [] };
  if (top?.CODE) return { ok: false, error: `NEIS_${top.CODE}` };
  const parts = b?.[service];
  if (!Array.isArray(parts)) return { ok: false, error: 'NEIS_BAD_RESPONSE' };
  const head = (parts[0] as { head?: Row[] })?.head ?? [];
  const code = (head.find((h) => h.RESULT) as { RESULT?: { CODE?: string } } | undefined)?.RESULT?.CODE;
  if (code && code !== 'INFO-000') return code === 'INFO-200' ? { ok: true, rows: [] } : { ok: false, error: `NEIS_${code}` };
  return { ok: true, rows: ((parts[1] as { row?: Row[] })?.row ?? []) as Row[] };
}

export async function neisCall(service: string, params: Record<string, string>, key: string | undefined): Promise<NeisResult> {
  const q = new URLSearchParams({ Type: 'json', pIndex: '1', pSize: key ? '20' : '5', ...params });
  if (key) q.set('KEY', key.trim());
  try {
    const res = await fetch(`${NEIS_BASE}/${service}?${q}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    if (!res.ok) return { ok: false, error: `UPSTREAM_HTTP_${res.status}` };
    return parseNeis(service, await res.json().catch(() => null));
  } catch {
    return { ok: false, error: 'UPSTREAM_TIMEOUT' };
  }
}

const str = (v: unknown) => String(v ?? '').trim();

/** schoolInfo 행 → 검색 결과 (테스트용으로 분리) */
export function placesFromSchools(rows: Row[]): MealPlace[] {
  return rows.flatMap((r) => {
    const office = str(r.ATPT_OFCDC_SC_CODE);
    const school = str(r.SD_SCHUL_CODE);
    if (!/^[A-Z]\d{2}$/.test(office) || !/^\d{7}$/.test(school)) return [];
    const area = str(r.ORG_RDNMA).split(/\s+/).slice(0, 2).join(' ');
    return [{ id: `neis:${office}:${school}`, name: str(r.SCHUL_NM), sub: [area, str(r.SCHUL_KND_SC_NM)].filter(Boolean).join(' · ') }];
  });
}

/** mealServiceDietInfo 행 → 날짜별 점심 (테스트용으로 분리) */
export function daysFromMeals(rows: Row[]): MealDay[] {
  return rows
    .filter((r) => str(r.MMEAL_SC_CODE) === '2' || str(r.MMEAL_SC_NM) === '중식')
    .map((r) => {
      const kcal = parseFloat(str(r.CAL_INFO));
      return { date: str(r.MLSV_YMD), dishes: cleanDishes(str(r.DDISH_NM)), ...(Number.isFinite(kcal) ? { kcal } : {}) };
    })
    .filter((d) => /^\d{8}$/.test(d.date));
}

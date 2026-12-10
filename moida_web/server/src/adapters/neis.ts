// NEIS 교육정보 개방 포털 (교육부 공식) — 학교 검색(schoolInfo)과 급식 식단(mealServiceDietInfo).
// 인증키(NEIS_KEY)가 없어도 되지만 그때는 한 번에 5건까지만 준다.
//   응답: { "<서비스>": [ { head: [ {list_total_count}, {RESULT: {CODE, MESSAGE}} ] }, { row: [...] } ] }
//   결과 없음: { RESULT: { CODE: "INFO-200", ... } }

import { cleanDishes, fail, kstYmd, lunchMockData, mealWidgetData, nowSec, parseMealId, secondsToMealSwitch, type AdapterResponse, type MealDay, type MealPlace } from '@moida/shared';
import type { ServerAdapter } from './types';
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

const SAMPLE_DAYS = (now: number): MealDay[] => [
  { date: kstYmd(now), dishes: ['기장밥', '돈육김치찌개', '제육볶음', '계란말이', '배추김치'], kcal: 812 },
  { date: kstYmd(now, 1), dishes: ['카레라이스', '유부장국', '치킨까스', '깍두기'], kcal: 760 },
];

/**
 * 점심 메뉴. id가 없으면(검색해서 고르지 않음) 예시 메뉴.
 * load는 오늘부터 7일 식단을 받아 두고(하루 단위 캐시), select가 지금 시각에 맞는 날을 고른다 (점심 지나면 다음 날).
 */
export const meal: ServerAdapter = {
  name: 'meal',
  uses: ['NEIS_KEY'],
  cacheKey: (p) => `${p.id ?? ''}|${p.place ?? ''}|${kstYmd(nowSec())}`,
  async load(p, { secrets }) {
    const id = parseMealId(p.id);
    if (!id) return lunchMockData(p);
    const now = nowSec();
    const r = await neisCall(
      'mealServiceDietInfo',
      { ATPT_OFCDC_SC_CODE: id.office, SD_SCHUL_CODE: id.school, MMEAL_SC_CODE: '2', MLSV_FROM_YMD: kstYmd(now), MLSV_TO_YMD: kstYmd(now, 7) },
      secrets.NEIS_KEY,
    );
    if (!r.ok) return fail(r.error, r.error === 'UPSTREAM_TIMEOUT' ? 60 : 600);
    return { ok: true, fetched_at: now, ttl: 3 * 3600, data: { place: p.place || '급식', days: daysFromMeals(r.rows) } };
  },
  select(res): AdapterResponse {
    const days = res.data?.days;
    if (!res.ok || !Array.isArray(days)) return res;   // 예시 메뉴·오류는 그대로
    const now = nowSec();
    // 점심이 지나면(14시) 다음 날 메뉴로 바뀌도록 그때 다시 받게 한다
    return { ...res, ttl: Math.min(res.ttl, secondsToMealSwitch(now)), data: mealWidgetData(String(res.data?.place ?? ''), days as MealDay[], now) };
  },
  async mock(p) {
    return { ok: true, fetched_at: nowSec(), ttl: 600, data: { place: p.place || '가락고등학교', days: SAMPLE_DAYS(nowSec()) } };
  },
};

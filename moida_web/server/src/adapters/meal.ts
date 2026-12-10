// 점심 메뉴 어댑터. 고른 식당(settings.placeId)의 출처에 따라 부른다 (shared/meal.ts의 id).
//   neis:…     학교 급식 (neis.ts)
//   planeat:…  삼성전자 사내식당 (planeat.ts)
//   없음       예시 메뉴 (검색해서 고르지 않은 옛 위젯)
// load는 오늘부터 며칠치 식단을 받아 두고(하루 단위 캐시), select가 지금 시각에 맞는 날을 고른다 (14시가 지나면 다음 날).

import { fail, kstYmd, lunchMockData, mealWidgetData, nowSec, parseMealId, secondsToMealSwitch, type AdapterResponse, type MealDay } from '@moida/shared';
import type { ServerAdapter } from './types';
import { daysFromMeals, neisCall } from './neis';
import { dayFromMenu, lunchHours, planeatGet, saleDt, storeCodes } from './planeat';

/** 사내식당은 하루씩 부른다: 오늘부터 3일 뒤까지 (금요일 오후에도 월요일 메뉴가 보이게) */
const PLANEAT_DAYS = 4;

const SAMPLE_DAYS = (now: number): MealDay[] => [
  { date: kstYmd(now), dishes: ['기장밥', '돈육김치찌개', '제육볶음', '계란말이', '배추김치'], kcal: 812 },
  { date: kstYmd(now, 1), dishes: ['카레라이스', '유부장국', '치킨까스', '깍두기'], kcal: 760 },
];

export const meal: ServerAdapter = {
  name: 'meal',
  uses: ['NEIS_KEY'],
  cacheKey: (p) => `${p.id ?? ''}|${p.place ?? ''}|${kstYmd(nowSec())}`,
  async load(p, { secrets }) {
    const id = parseMealId(p.id);
    if (!id) return lunchMockData(p);
    const now = nowSec();
    const place = p.place || (id.source === 'neis' ? '급식' : '사내식당');

    if (id.source === 'neis') {
      const r = await neisCall(
        'mealServiceDietInfo',
        { ATPT_OFCDC_SC_CODE: id.office, SD_SCHUL_CODE: id.school, MMEAL_SC_CODE: '2', MLSV_FROM_YMD: kstYmd(now), MLSV_TO_YMD: kstYmd(now, 7) },
        secrets.NEIS_KEY,
      );
      if (!r.ok) return fail(r.error, r.error === 'UPSTREAM_TIMEOUT' ? 60 : 600);
      return { ok: true, fetched_at: now, ttl: 3 * 3600, data: { place, days: daysFromMeals(r.rows) } };
    }

    const store = { busiCd: id.busi, compCd: id.comp, storCd: storeCodes(id.stor) };
    const dates = Array.from({ length: PLANEAT_DAYS }, (_, i) => kstYmd(now, i));
    const [time, ...menus] = await Promise.all([
      planeatGet('/storTime', store),
      ...dates.map((d) => planeatGet('/portal/dailyMenu', { saleDt: saleDt(d), ...store, mealCd: '2' })),
    ]);
    const firstError = menus.find((m) => !m.ok);
    if (firstError && !firstError.ok && menus.every((m) => !m.ok)) return fail(firstError.error, firstError.error === 'UPSTREAM_TIMEOUT' ? 60 : 600);
    const days = menus.flatMap((m, i) => (m.ok ? [dayFromMenu(dates[i], m.value)] : []));
    return { ok: true, fetched_at: now, ttl: 3 * 3600, data: { place, days, hours: time.ok ? lunchHours(time.value) : '' } };
  },
  select(res): AdapterResponse {
    const days = res.data?.days;
    if (!res.ok || !Array.isArray(days)) return res;   // 예시 메뉴·오류는 그대로
    const now = nowSec();
    // 점심이 지나면(14시) 다음 날 메뉴로 바뀌도록 그때 다시 받게 한다
    return {
      ...res,
      ttl: Math.min(res.ttl, secondsToMealSwitch(now)),
      data: mealWidgetData(String(res.data?.place ?? ''), days as MealDay[], now, String(res.data?.hours ?? '')),
    };
  },
  async mock(p) {
    return { ok: true, fetched_at: nowSec(), ttl: 600, data: { place: p.place || '가락고등학교', days: SAMPLE_DAYS(nowSec()) } };
  },
};

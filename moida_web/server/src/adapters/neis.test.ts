import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanDishes, mealWidgetData, pickMealDay, secondsToMealSwitch, splitMain, type MealDay } from '@moida/shared';
import { daysFromMeals, parseNeis, placesFromSchools } from './neis';
import { meal } from './meal';

/** 한국 시간 → epoch 초 */
const kst = (s: string) => Date.parse(`${s}+09:00`) / 1000;

describe('점심 메뉴 (NEIS)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('응답 봉투: 정상 · 결과 없음 · 오류', () => {
    const ok = { schoolInfo: [{ head: [{ list_total_count: 1 }, { RESULT: { CODE: 'INFO-000' } }] }, { row: [{ SCHUL_NM: 'A' }] }] };
    expect(parseNeis('schoolInfo', ok)).toEqual({ ok: true, rows: [{ SCHUL_NM: 'A' }] });
    expect(parseNeis('schoolInfo', { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } })).toEqual({ ok: true, rows: [] });
    expect(parseNeis('schoolInfo', { RESULT: { CODE: 'ERROR-290', MESSAGE: '인증키가 유효하지 않습니다.' } })).toEqual({ ok: false, error: 'NEIS_ERROR-290' });
    expect(parseNeis('schoolInfo', null)).toEqual({ ok: false, error: 'NEIS_BAD_RESPONSE' });
  });

  it('학교 검색 결과 → 식당 (id = neis:교육청:학교)', () => {
    expect(
      placesFromSchools([
        { ATPT_OFCDC_SC_CODE: 'B10', SD_SCHUL_CODE: '7010057', SCHUL_NM: '가락고등학교', SCHUL_KND_SC_NM: '고등학교', ORG_RDNMA: '서울특별시 송파구 송이로 45' },
        { ATPT_OFCDC_SC_CODE: '', SD_SCHUL_CODE: 'x', SCHUL_NM: '이상한 행' },
      ]),
    ).toEqual([{ id: 'neis:B10:7010057', name: '가락고등학교', sub: '서울특별시 송파구 · 고등학교' }]);
  });

  it('식단 정리: 알레르기 번호·표시를 빼고 메인을 고른다', () => {
    const dishes = cleanDishes('칼슘강화찹쌀밥 <br/>된장찌개 (5.6)<br/>탕평채 (5.6.13)<br/>*콘치즈닭갈비 (2.5.6.13.15)<br/>배추김치 (9)<br/>사과 ');
    expect(dishes).toEqual(['칼슘강화찹쌀밥', '된장찌개', '탕평채', '콘치즈닭갈비', '배추김치', '사과']);
    expect(splitMain(dishes)).toEqual({ main: '콘치즈닭갈비', sides: ['된장찌개', '탕평채', '사과'] });
    expect(splitMain(['현미밥', '미역국', '탕평채', '배추김치']).main).toBe('탕평채');   // 고기가 없으면 밥·국·김치가 아닌 첫 음식
    expect(splitMain(['불고기야채비빔밥', '유부장국', '깍두기']).main).toBe('불고기야채비빔밥');
    // 실제 식단 (2026-12-10 가락고): 면 요리 반찬보다 고기 요리를 메인으로
    expect(splitMain(['칼슘강화찹쌀밥', '막국수야채무침', '건새우시금치된장국', '마늘보쌈', '상추파채무침', '보쌈김치', '귤'])).toEqual({
      main: '마늘보쌈',
      sides: ['막국수야채무침', '건새우시금치된장국', '상추파채무침', '귤'],
    });
    expect(splitMain(['쌀밥', '미역국']).main).toBe('쌀밥');   // 고를 게 없으면 첫 음식
  });

  it('점심 행만 날짜별로 (칼로리 숫자)', () => {
    const days = daysFromMeals([
      { MMEAL_SC_CODE: '2', MLSV_YMD: '20261210', DDISH_NM: '쌀밥<br/>제육볶음 (5.10)', CAL_INFO: '790.5 Kcal' },
      { MMEAL_SC_CODE: '3', MLSV_YMD: '20261210', DDISH_NM: '저녁', CAL_INFO: '700 Kcal' },
    ]);
    expect(days).toEqual([{ date: '20261210', dishes: ['쌀밥', '제육볶음'], kcal: 790.5 }]);
  });

  it('점심 전에는 오늘, 14시가 지나면 다음 급식 날', () => {
    const days: MealDay[] = [
      { date: '20261211', dishes: ['쌀밥', '돈까스'] },   // 금
      { date: '20261214', dishes: ['쌀밥', '카레'] },     // 월
    ];
    expect(pickMealDay(days, kst('2026-12-11T09:00:00'))?.date).toBe('20261211');
    expect(pickMealDay(days, kst('2026-12-11T15:00:00'))?.date).toBe('20261214');
    expect(mealWidgetData('가락고', days, kst('2026-12-11T09:00:00'))).toEqual({ place: '가락고', menu: '돈까스', sides: '', when: '오늘' });
    expect(mealWidgetData('가락고', days, kst('2026-12-11T15:00:00')).when).toBe('12/14 (월)');
    expect(mealWidgetData('가락고', [], kst('2026-12-11T09:00:00')).menu).toBe('메뉴 없음');
  });

  it('다음 갱신은 14시 또는 0시에 맞춘다', () => {
    expect(secondsToMealSwitch(kst('2026-12-11T13:00:00'))).toBe(3600);
    expect(secondsToMealSwitch(kst('2026-12-11T23:00:00'))).toBe(3600);
  });

  it('어댑터: 고른 식당이 없으면 예시 메뉴, 있으면 NEIS 식단 → 오늘 메뉴', async () => {
    expect((await meal.load({ place: '구내식당' }, { secrets: {} })).data).toMatchObject({ place: '구내식당', when: '예시 메뉴' });

    vi.useFakeTimers();
    vi.setSystemTime(kst('2026-12-10T12:00:00') * 1000);
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          mealServiceDietInfo: [
            { head: [{ list_total_count: 1 }, { RESULT: { CODE: 'INFO-000' } }] },
            { row: [{ MMEAL_SC_CODE: '2', MLSV_YMD: '20261210', DDISH_NM: '기장밥<br/>김치찌개 (9)<br/>제육볶음 (10)', CAL_INFO: '812.4 Kcal' }] },
          ],
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const raw = await meal.load({ id: 'neis:B10:7010057', place: '가락고등학교' }, { secrets: {} });
    const url = String((fetchSpy.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('SD_SCHUL_CODE=7010057');
    expect(url).toContain('MLSV_FROM_YMD=20261210');
    expect(url).not.toContain('KEY=');
    const res = meal.select!(raw, {});
    expect(res.data).toEqual({ place: '가락고등학교', menu: '제육볶음', sides: '김치찌개', when: '오늘 · 812kcal' });
    expect(res.ttl).toBe(2 * 3600);   // 받아 둔 식단은 3시간이지만, 14시에 다음 날로 바뀌어야 하므로 2시간 뒤
  });
});

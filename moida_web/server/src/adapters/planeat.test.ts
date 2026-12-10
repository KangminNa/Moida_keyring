import { afterEach, describe, expect, it, vi } from 'vitest';
import { mealWidgetData, parseMealId } from '@moida/shared';
import { dayFromMenu, lunchHours, searchStores, storesFromTree } from './planeat';
import { meal } from './meal';

const kst = (s: string) => Date.parse(`${s}+09:00`) / 1000;

// 2026-12-11 실제 응답을 줄인 것
const TREE = {
  ds: [
    {
      type: 'BUSI', title: { ko: 'DX 부문' }, data: { busiCd: 'RH3_K_001' },
      children: [
        {
          type: 'COMP', title: { ko: '수원' }, data: { busiCd: 'RH3_K_001', compCd: 'K_KR_017' },
          children: [
            { type: 'STOR', code: 'CAF04', title: { ko: '패밀리홀' }, data: { busiCd: 'RH3_K_001', compCd: 'K_KR_017', storCd: 'CAF04', storNm: '패밀리홀', commCompNm: '신세계' } },
            { type: 'STOR', code: 'CAF30', title: { ko: 'R3 하모니(B1F)' }, data: { busiCd: 'RH3_K_001', compCd: 'K_KR_017', storCd: 'CAF30', commCompNm: '웰스토리' } },
            { type: 'STOR', code: 'BAD', title: { ko: '코드 없음' }, data: { busiCd: 'RH3_K_001' } },
            { type: 'STOR', code: 'CAF10, CAF44', title: { ko: '상생협력아카데미' }, data: { busiCd: 'RH3_K_001', compCd: 'K_KR_017', storCd: 'CAF10, CAF44', commCompNm: '현송' } },
          ],
        },
      ],
    },
  ],
};
const TIME = {
  mealData: [
    { mealCd: '1', mealCdNm: '조식', mealInfo: [{ packFg: '1', mealTime: [{ time: '07:00~08:20', useYn: 'Y' }] }] },
    { mealCd: '2', mealCdNm: '중식', mealInfo: [{ packFg: '2', mealTime: [{ time: '11:00~15:30', useYn: 'Y' }] }, { packFg: '1', mealTime: [{ time: '11:10~13:30', useYn: 'Y' }] }] },
  ],
};
const MENU = {
  ds: [
    { packFg: '1', itemNmDp: '해물 순두부찌개', displayYn: 'Y', useYn: 'Y' },
    { packFg: '1', itemNmDp: '가리비살 비빔밥', displayYn: 'Y', useYn: 'Y' },
    { packFg: '1', itemNmDp: 'NEW 갓김치 크림소스 페투치네', displayYn: 'Y', useYn: 'Y' },
    { packFg: '1', itemNmDp: '가리비살 비빔밥', displayYn: 'Y', useYn: 'Y' },   // 같은 메뉴 두 코너
    { packFg: '1', itemNmDp: '숨긴 메뉴', displayYn: 'N', useYn: 'Y' },
    { packFg: '2', itemNmDp: '떡갈비구이 도시락', displayYn: 'Y', useYn: 'Y' },   // Take-Out
  ],
};

describe('점심 메뉴 (삼성전자 사내식당, PlanEAT)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('식당 나무 → 식당 (id·지역·운영사), 코드가 없는 곳은 뺀다', () => {
    const stores = storesFromTree(TREE);
    expect(stores.map(({ id, name, sub }) => ({ id, name, sub }))).toEqual([
      { id: 'planeat:RH3_K_001:K_KR_017:CAF04', name: '패밀리홀', sub: '삼성전자 수원 · 신세계' },
      { id: 'planeat:RH3_K_001:K_KR_017:CAF30', name: 'R3 하모니(B1F)', sub: '삼성전자 수원 · 웰스토리' },
      { id: 'planeat:RH3_K_001:K_KR_017:CAF10+CAF44', name: '상생협력아카데미', sub: '삼성전자 수원 · 현송' },
    ]);
    expect(parseMealId(stores[2].id)).toMatchObject({ stor: 'CAF10+CAF44' });
    expect(parseMealId(stores[0].id)).toEqual({ source: 'planeat', busi: 'RH3_K_001', comp: 'K_KR_017', stor: 'CAF04' });
  });

  it('검색: 낱말이 모두 들어 있는 식당 (지역·운영사·띄어쓰기 무시)', () => {
    const stores = storesFromTree(TREE);
    expect(searchStores(stores, '수원 패밀리홀').map((s) => s.name)).toEqual(['패밀리홀']);
    expect(searchStores(stores, '신세계').map((s) => s.name)).toEqual(['패밀리홀']);
    expect(searchStores(stores, 'r3하모니').map((s) => s.name)).toEqual(['R3 하모니(B1F)']);
    expect(searchStores(stores, '삼성전자')).toHaveLength(3);
    expect(searchStores(stores, '가락고')).toEqual([]);
  });

  it('점심 운영 시간은 일반식 것', () => {
    expect(lunchHours(TIME)).toBe('11:10~13:30');
    expect(lunchHours({})).toBe('');
  });

  it('하루 메뉴: 일반식만, 숨김·중복·NEW 표시 빼고 코너 순서대로', () => {
    expect(dayFromMenu('20261211', MENU)).toEqual({ date: '20261211', dishes: ['해물 순두부찌개', '가리비살 비빔밥', '갓김치 크림소스 페투치네'], choices: true });
  });

  it('사내식당 위젯: 첫 코너를 크게, 나머지 코너를 작게, 아래에 운영 시간', () => {
    const day = dayFromMenu('20261211', MENU);
    expect(mealWidgetData('패밀리홀', [day], kst('2026-12-11T10:00:00'), '11:10~13:30')).toEqual({
      place: '패밀리홀',
      menu: '해물 순두부찌개',
      sides: '가리비살 비빔밥 · 갓김치 크림소스 페투치네',
      when: '오늘 · 11:10~13:30',
    });
    expect(mealWidgetData('패밀리홀', [], kst('2026-12-11T10:00:00')).menu).toBe('메뉴 없음');
  });

  it('어댑터: 오늘부터 4일치를 하루씩 부르고, 금요일 오후에는 월요일 메뉴', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(kst('2026-12-11T15:00:00') * 1000);   // 금요일 오후
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes('/storTime')) return new Response(JSON.stringify(TIME));
      const date = /saleDt=(\d{4}-\d{2}-\d{2})/.exec(url)?.[1];
      // 토·일은 메뉴 없음
      return new Response(JSON.stringify(date === '2026-12-12' || date === '2026-12-13' ? { ds: [] } : MENU));
    });
    vi.stubGlobal('fetch', fetchSpy);
    const raw = await meal.load({ id: 'planeat:RH3_K_001:K_KR_017:CAF04', place: '패밀리홀' }, { secrets: {} });
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    expect(String(fetchSpy.mock.calls[1][0])).toContain('storCd=CAF04');
    expect(String(fetchSpy.mock.calls[1][0])).toContain('mealCd=2');
    const res = meal.select!(raw, {});
    expect(res.data).toMatchObject({ place: '패밀리홀', menu: '해물 순두부찌개', when: '12/14 (월) · 11:10~13:30' });
  });

  it('어댑터: 식당 코드가 여럿이면 쉼표로 이어서 부른다', async () => {
    const fetchSpy = vi.fn(async (_url: string) => new Response(JSON.stringify(MENU)));
    vi.stubGlobal('fetch', fetchSpy);
    await meal.load({ id: 'planeat:RH3_K_001:K_KR_017:CAF10+CAF44' }, { secrets: {} });
    expect(String(fetchSpy.mock.calls[1][0])).toContain('storCd=CAF10%2C+CAF44');
  });

  it('어댑터: 모두 실패하면 오류 (응답 모양이 바뀐 경우 포함)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 200 })));
    const raw = await meal.load({ id: 'planeat:RH3_K_001:K_KR_017:CAF04' }, { secrets: {} });
    expect(raw).toMatchObject({ ok: false, error: 'PLANEAT_BAD_RESPONSE' });
  });
});

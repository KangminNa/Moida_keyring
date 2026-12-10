// 외부 호출 없이 계산만 하는 어댑터. 서버 어댑터(server/src/adapters/basic.ts)와 앱 둘러보기가 같이 쓴다.

import { fail, nowSec, type AdapterParams, type AdapterResponse } from '../adapter';

/** 디데이 목표일. 남은 날 수는 키링이 자정마다 스스로 계산하므로 목표일 0시(한국 시간)만 넘긴다 */
export function ddayData(p: AdapterParams): AdapterResponse {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.date ?? '');
  if (!m) return fail('BAD_PARAMS', 3600);
  const target = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00+09:00`);
  if (!Number.isFinite(target)) return fail('BAD_PARAMS', 3600);
  return {
    ok: true,
    fetched_at: nowSec(),
    ttl: 86400,
    data: { target_at: Math.floor(target / 1000), date_label: `${Number(m[2])}.${Number(m[3])}` },
  };
}

// 가짜 점심 메뉴. 실제로는 회사 식단 페이지나 학교 급식 API를 가공하는 어댑터로 바꾼다.
const MENU: Record<number, { main: string; sides: string[] }> = {
  1: { main: '돈까스', sides: ['우동', '양배추샐러드', '단무지'] },
  2: { main: '제육볶음', sides: ['된장국', '김치', '계란말이'] },
  3: { main: '김치찌개', sides: ['계란후라이', '멸치볶음', '김'] },
  4: { main: '비빔밥', sides: ['미역국', '깍두기', '두부조림'] },
  5: { main: '카레라이스', sides: ['유부장국', '단무지', '요구르트'] },
};

export function lunchMockData(p: AdapterParams): AdapterResponse {
  const kstDay = new Date(Date.now() + 9 * 3600_000).getUTCDay();
  const m = MENU[kstDay] ?? { main: '식단 없음', sides: [] };
  return {
    ok: true,
    fetched_at: nowSec(),
    ttl: 3600,
    data: { place: p.place || '구내식당', menu: m.main, sides: m.sides.join(' · '), hours: '11:30 – 13:30', when: '예시 메뉴' },
  };
}

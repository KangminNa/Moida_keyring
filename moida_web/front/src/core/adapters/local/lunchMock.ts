import { nowSec, type AdapterParams, type AdapterResponse } from '../types';

// 가짜 점심 메뉴. 실제로는 회사 식단 페이지나 학교 급식 API를 서버 어댑터가 가공한다.
const MENU: Record<number, { main: string; sides: string[] }> = {
  1: { main: '돈까스', sides: ['우동', '양배추샐러드', '단무지'] },
  2: { main: '제육볶음', sides: ['된장국', '김치', '계란말이'] },
  3: { main: '김치찌개', sides: ['계란후라이', '멸치볶음', '김'] },
  4: { main: '비빔밥', sides: ['미역국', '깍두기', '두부조림'] },
  5: { main: '카레라이스', sides: ['유부장국', '단무지', '요구르트'] },
};

export async function lunchMock(p: AdapterParams): Promise<AdapterResponse> {
  const m = MENU[new Date().getDay()] ?? { main: '식단 없음', sides: [] };
  return {
    ok: true,
    fetched_at: nowSec(),
    ttl: 3600,
    data: {
      place: p.place || '구내식당',
      menu: m.main,
      sides: m.sides.join(' · '),
      hours: '11:30 – 13:30',
    },
  };
}

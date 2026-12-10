// 점심 메뉴 — 식당 검색 결과와 식단 정리. 서버(검색·어댑터)와 앱(고르기 화면)이 같이 쓴다.
//
// 식당 id = "<출처>:<출처 안의 번호>". 지금 출처는 NEIS(전국 초·중·고 급식, 교육부 공식 API) 하나.
//   neis:B10:7010057 = 시도교육청 코드 B10, 학교 코드 7010057
// 사내식당(웰스토리·신세계푸드 등)은 공식 API가 없어 아직 넣지 않았다.

export type MealSource = 'neis';

/** 검색으로 찾은 식당 하나 */
export interface MealPlace {
  id: string;     // "neis:B10:7010057"
  name: string;   // "가락고등학교"
  sub: string;    // "서울특별시 송파구 · 고등학교"
}

/** 하루 점심 */
export interface MealDay {
  date: string;       // YYYYMMDD (한국 날짜)
  dishes: string[];   // 정리한 음식 이름
  kcal?: number;
}

export function parseMealId(id: string | undefined): { source: MealSource; office: string; school: string } | null {
  const m = /^neis:([A-Z]\d{2}):(\d{7})$/.exec((id ?? '').trim());
  return m ? { source: 'neis', office: m[1], school: m[2] } : null;
}

/** NEIS 식단 "칼슘강화찹쌀밥 <br/>된장찌개 (5.6)<br/>…" → ["칼슘강화찹쌀밥", "된장찌개", …] (알레르기 번호·표시 기호 뺌) */
export function cleanDishes(raw: string): string[] {
  return raw
    .split(/<br\s*\/?>/i)
    .map((s) =>
      s
        .replace(/\(\s*[\d.,\s]*\)/g, '')   // 알레르기 번호 (5.6.13)
        .replace(/[*#@&]+/g, '')            // 학교마다 붙이는 표시 (*수제, #유기농 …)
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

const STAPLE = /(^|쌀|현미|잡곡|흑미|보리|귀리|기장|수수|차조|콩|팥|흰|백미|친환경|발아)밥$/;
const SOUP = /(국|찌개|탕|스프|수프|장국)$/;
const BASIC = /(김치|깍두기|석박지|섞박지|단무지|피클|우유|요구르트|요거트|주스)$/;
/** 메인 요리일 가능성이 큰 말: 고기·생선 요리를 먼저, 그다음 한 그릇 요리 */
const MEAT = /(닭|치킨|돈육|돼지|제육|불고기|소고기|쇠고기|갈비|까스|카츠|커틀릿|스테이크|함박|미트볼|소시지|오리|보쌈|수육|족발|생선|고등어|삼치|갈치|연어|동태|명태|오징어|낙지|주꾸미|쭈꾸미|탕수|강정|너겟)/;
const ONE_BOWL = /(비빔밥|볶음밥|덮밥|카레|짜장|짬뽕|국수|우동|라면|파스타|스파게티|피자|버거|떡볶이|만두)/;

/**
 * 키링에 크게 띄울 메인 한 가지와 나머지.
 * 메인: 밥·국·김치·우유가 아닌 것 중 고기·생선 요리, 없으면 한 그릇 요리, 없으면 그 첫 음식.
 * 나머지에서는 밥·김치·우유처럼 매일 나오는 것은 뺀다 (작은 화면에 알찬 것만).
 */
export function splitMain(dishes: string[]): { main: string; sides: string[] } {
  const candidate = (d: string) => !STAPLE.test(d) && !SOUP.test(d) && !BASIC.test(d);
  let at = dishes.findIndex((d) => candidate(d) && MEAT.test(d));
  if (at < 0) at = dishes.findIndex((d) => candidate(d) && ONE_BOWL.test(d));
  if (at < 0) at = dishes.findIndex(candidate);
  if (at < 0) at = 0;
  return { main: dishes[at] ?? '', sides: dishes.filter((d, j) => j !== at && !STAPLE.test(d) && !BASIC.test(d)) };
}

/** 점심이 끝났다고 보는 시각 (한국 시간). 이 뒤에는 다음 급식을 보여 준다 */
export const LUNCH_OVER_HOUR = 14;

/** 한국 날짜 YYYYMMDD (offsetDays: 며칠 뒤) */
export function kstYmd(nowSec: number, offsetDays = 0): string {
  const d = new Date((nowSec + 9 * 3600 + offsetDays * 86400) * 1000);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** 지금 보여 줄 날: 점심 전이면 오늘부터, 지나면 내일부터 식단이 있는 첫날 */
export function pickMealDay(days: MealDay[], nowSec: number): MealDay | null {
  const hour = new Date((nowSec + 9 * 3600) * 1000).getUTCHours();
  const from = kstYmd(nowSec, hour >= LUNCH_OVER_HOUR ? 1 : 0);
  return [...days].sort((a, b) => a.date.localeCompare(b.date)).find((d) => d.date >= from && d.dishes.length > 0) ?? null;
}

/** 보여 줄 날이 바뀌는 다음 순간(한국 시간 0시·LUNCH_OVER_HOUR시)까지 남은 초 — 위젯 갱신 주기 */
export function secondsToMealSwitch(nowSec: number): number {
  const kst = (nowSec + 9 * 3600) % 86400;
  const over = LUNCH_OVER_HOUR * 3600;
  return Math.max(60, (kst < over ? over : 86400) - kst);
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

/** "오늘" · "내일" · "12/14 (월)" */
export function mealDayLabel(date: string, nowSec: number): string {
  if (date === kstYmd(nowSec)) return '오늘';
  if (date === kstYmd(nowSec, 1)) return '내일';
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(4, 6));
  const d = Number(date.slice(6, 8));
  return `${m}/${d} (${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
}

/** 위젯 데이터: label "점심 · {place}", 큰 글씨 menu, 작은 글씨 sides, 아래 when */
export function mealWidgetData(place: string, days: MealDay[], nowSec: number): Record<string, string> {
  const day = pickMealDay(days, nowSec);
  if (!day) return { place, menu: '급식 없음', sides: '', when: '다음 식단이 아직 없어요' };
  const { main, sides } = splitMain(day.dishes);
  const when = [mealDayLabel(day.date, nowSec), day.kcal ? `${Math.round(day.kcal)}kcal` : ''].filter(Boolean).join(' · ');
  return { place, menu: main, sides: sides.join(' · '), when };
}

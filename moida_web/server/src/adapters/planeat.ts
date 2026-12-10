// PlanEAT Choice — 삼성전자 사내식당 메뉴 (신세계 계열 시스템, 운영사는 웰스토리·CJ·신세계 등 여러 곳).
// ⚠ 공개 문서가 없는 앱용 API다. 로그인 없이 부를 수 있지만 언제든 바뀌거나 막힐 수 있다:
//    응답 모양이 다르면 PLANEAT_BAD_RESPONSE로 실패하고, 위젯은 마지막 캐시를 보여 준다.
//
//   GET /storTree                                         사업장 > 지역 > 식당(STOR) 나무
//   GET /storTime?busiCd&compCd&storCd                    끼니별 운영 시간 (mealCd 2 = 중식)
//   GET /portal/dailyMenu?saleDt&busiCd&compCd&storCd&mealCd   그날 메뉴 (packFg 1 = 일반식, 2 = Take-Out)

import type { MealDay, MealPlace } from '@moida/shared';
import { UPSTREAM_TIMEOUT_MS } from './seoulApi';

export const PLANEAT_BASE = 'https://m.planeatchoice.net/v2';

type Obj = Record<string, unknown>;
export type PlaneatResult<T> = { ok: true; value: T } | { ok: false; error: string };

export async function planeatGet(path: string, params: Record<string, string> = {}): Promise<PlaneatResult<Obj>> {
  const qs = new URLSearchParams(params).toString();
  try {
    const res = await fetch(`${PLANEAT_BASE}${path}${qs ? `?${qs}` : ''}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    if (!res.ok) return { ok: false, error: `UPSTREAM_HTTP_${res.status}` };
    const body = (await res.json().catch(() => null)) as Obj | null;
    return body && typeof body === 'object' ? { ok: true, value: body } : { ok: false, error: 'PLANEAT_BAD_RESPONSE' };
  } catch {
    return { ok: false, error: 'UPSTREAM_TIMEOUT' };
  }
}

const str = (v: unknown) => String(v ?? '').trim();
const CODE = /^[A-Z0-9_]{1,20}$/;

interface TreeNode {
  type?: string;
  title?: { ko?: string };
  data?: Obj;
  children?: TreeNode[];
}

/** 식당 하나: 검색할 때 이름·지역·운영사를 함께 본다 */
export interface PlaneatStore extends MealPlace {
  keywords: string;
}

/** /storTree 응답 → 식당 목록 (테스트용으로 분리). sub = "삼성전자 수원 · 신세계" */
export function storesFromTree(body: Obj): PlaneatStore[] {
  const out: PlaneatStore[] = [];
  const walk = (nodes: unknown, path: string[]) => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes as TreeNode[]) {
      const name = str(n.title?.ko ?? n.data?.storNm);
      const d = n.data ?? {};
      // 식당 코드가 여럿인 곳이 있다 ("CAF10, CAF44"): id에는 +로 잇고, 부를 때 다시 ", "로 (storeCodes)
      const stor = str(d.storCd).split(/\s*,\s*/);
      if (n.type === 'STOR' && CODE.test(str(d.busiCd)) && CODE.test(str(d.compCd)) && stor.length <= 4 && stor.every((s) => CODE.test(s))) {
        const site = path[path.length - 1] ?? '';
        const operator = str(d.commCompNm);
        out.push({
          id: `planeat:${str(d.busiCd)}:${str(d.compCd)}:${stor.join('+')}`,
          name,
          sub: [`삼성전자 ${site}`.trim(), operator].filter(Boolean).join(' · '),
          keywords: [...path, name, operator, '삼성전자', '사내식당'].join(' '),
        });
      }
      walk(n.children, name ? [...path, name] : path);
    }
  };
  walk(body.ds, []);
  return out;
}

/** 검색어의 낱말이 모두 들어 있는 식당 (띄어쓰기·대소문자 무시) */
export function searchStores(stores: PlaneatStore[], q: string, max = 15): MealPlace[] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const words = q.split(/\s+/).map(norm).filter(Boolean);
  if (!words.length) return [];
  return stores
    .filter((s) => {
      const k = norm(s.keywords);
      return words.every((w) => k.includes(w));
    })
    .slice(0, max)
    .map(({ id, name, sub }) => ({ id, name, sub }));
}

/** /storTime 응답 → 점심(일반식) 운영 시간 "11:10~13:30" */
export function lunchHours(body: Obj): string {
  const meals = Array.isArray(body.mealData) ? (body.mealData as Obj[]) : [];
  const lunch = meals.find((m) => str(m.mealCd) === '2');
  const infos = Array.isArray(lunch?.mealInfo) ? (lunch.mealInfo as Obj[]) : [];
  const general = infos.find((i) => str(i.packFg) === '1') ?? infos[0];
  const times = Array.isArray(general?.mealTime) ? (general.mealTime as Obj[]) : [];
  return str(times.find((t) => str(t.useYn) !== 'N')?.time);
}

/** /portal/dailyMenu 응답 → 그날 점심. 일반식만, 숨김·중복 빼고 코너 순서대로 */
export function dayFromMenu(date: string, body: Obj): MealDay {
  const items = Array.isArray(body.ds) ? (body.ds as Obj[]) : [];
  const seen = new Set<string>();
  const dishes = items
    .filter((it) => str(it.packFg) === '1' && str(it.displayYn) !== 'N' && str(it.useYn) !== 'N')
    .map((it) => str(it.itemNmDp ?? it.itemNm).replace(/^NEW\s+/i, ''))
    .filter((n) => n && !seen.has(n) && seen.add(n));
  return { date, dishes, choices: true };
}

/** id의 식당 코드(CAF10+CAF44) → API에 넘기는 값 ("CAF10, CAF44") */
export const storeCodes = (stor: string) => stor.split('+').join(', ');

/** YYYYMMDD → YYYY-MM-DD */
export const saleDt = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

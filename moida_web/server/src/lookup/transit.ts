// 설정 화면용 검색 — 버스 정류장·노선, 지하철 역·호선·방면을 "골라서" 등록할 수 있게.
//
//  GET /lookup/bus/stops?q=강변역      정류장 이름(또는 5자리 번호) 검색 → 정류장마다 다음 정류장(방향)·노선
//  GET /lookup/bus/stops/:arsId        정류장 하나 → 노선과 각 노선의 방면
//  GET /lookup/subway/stations?q=강변  역 이름 → 그 역의 호선과 호선별 방면
//  GET /lookup/meal/places?q=가락고    점심 메뉴 식당 검색: 삼성전자 사내식당(PlanEAT) + 학교 급식(NEIS)
//
// 외부 API는 도착 정보와 같은 키를 쓴다 (DATA_GO_KR_KEY, SEOUL_OPEN_DATA_KEY).
// 정류장·노선은 잘 바뀌지 않으므로 하루 캐시해 API 한도를 아낀다.
// 지하철 방면은 "지금 다니는 열차"에서만 알 수 있어서, 한 번 본 방면은 30일 동안 기억해 밤에도 보여 준다.

import { Hono, type Context } from 'hono';
import { subwayLineLabel, stripStation, type BusStop, type SubwayLine } from '@moida/shared';
import type { Kv } from '../infra/kv';
import { rateLimit, type RateLimiter } from '../http/security';
import { apiError } from '../http/respond';
import { requireApp, type KeyringEnv } from '../http/appAuth';
import type { SecretReader } from '../settings/secrets';
import type { ConfigReader } from '../settings/configs';
import { normalizeServiceKey } from '../adapters/types';
import { LINE_ID, LINE_NAME } from '../adapters/seoulSubway';
import { SEOUL_BUS_BASE, SEOUL_SUBWAY_BASE, UPSTREAM_TIMEOUT_MS, parseBusEnvelope, parseSubwayEnvelope } from '../adapters/seoulApi';
import { DAY_MS, MINUTE_MS } from '../lib/time';
import { neisCall, placesFromSchools } from '../adapters/neis';
import { planeatGet, searchStores, storesFromTree, type PlaneatStore } from '../adapters/planeat';
import type { MealPlace } from '@moida/shared';
import type { AppAuthenticate } from '../http/appAuth';

export type { BusStop, SubwayLine };

const MAX_STOPS = 8;

type Result<T> = { ok: true; value: T } | { ok: false; status: 404 | 502 | 503; error: string };

/** getStationByUid 결과 → 정류장 (테스트용으로 분리) */
export function stopFromItems(arsId: string, items: Record<string, string>[]): BusStop | null {
  if (!items.length) return null;
  const counts = new Map<string, number>();
  for (const it of items) {
    const n = String(it.nxtStn ?? '').trim();
    if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const nextStop = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const seen = new Set<string>();
  const routes = items
    .map((it) => ({ route: String(it.rtNm ?? '').trim(), direction: String(it.adirection ?? '').trim() }))
    .filter((r) => r.route && !seen.has(r.route) && seen.add(r.route))
    .sort((a, b) => a.route.localeCompare(b.route, 'ko', { numeric: true }));
  return { arsId, name: String(items[0].stNm ?? '').trim(), nextStop, routes };
}

/** realtimeStationArrival 결과 → 호선별 방면 (테스트용으로 분리). known: 전에 본 방면 */
/** 실시간 도착 한 건에서 쓰는 값 */
export type SubwayArrival = { subwayId?: string; updnLine?: string; trainLineNm?: string };

export function linesFromArrivals(
  list: SubwayArrival[],
  known: Record<string, { dir: string; label: string }[]> = {},
): SubwayLine[] {
  const byLine = new Map<string, Map<string, string>>();
  for (const [line, dirs] of Object.entries(known)) byLine.set(line, new Map(dirs.map((d) => [d.dir, d.label])));
  for (const a of list) {
    const line = LINE_NAME[String(a.subwayId ?? '')];
    if (!line) continue;
    const m = /^(.*?)행\s*-\s*(.+?)방면/.exec(String(a.trainLineNm ?? ''));
    if (!m) continue;
    const dirs = byLine.get(line) ?? new Map<string, string>();
    const dir = m[2].trim();
    if (!dirs.has(dir)) dirs.set(dir, [String(a.updnLine ?? '').trim(), `${m[1].trim()}행`].filter(Boolean).join(' · '));
    byLine.set(line, dirs);
  }
  const order = Object.keys(LINE_ID);
  return [...byLine.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([line, dirs]) => ({ line, label: subwayLineLabel(line), directions: [...dirs.entries()].map(([dir, label]) => ({ dir, label })) }));
}

export interface LookupDeps {
  kv: Kv;
  secrets: SecretReader;
  configs: ConfigReader;
  limiter: RateLimiter;
  /** 앱 로그인 확인. 키링 등록한 폰만 검색할 수 있다 (외부 API 한도 보호) */
  authenticate: AppAuthenticate;
}

export function lookupRoutes(deps: LookupDeps) {
  const { kv, secrets, configs, limiter, authenticate } = deps;
  const r = new Hono<KeyringEnv>();

  r.use('*', requireApp(authenticate));
  r.use('*', rateLimit(limiter, 'lookup', async () => (await configs.get('limits')).lookupPerMinute, (c) => c.get('keyringId')));

  /** 캐시 → 없으면 불러와 저장 (실패는 저장하지 않는다) */
  async function cached<T>(key: string, ttlMs: number, load: () => Promise<Result<T>>): Promise<Result<T>> {
    const hit = await kv.get(key);
    if (hit) return { ok: true, value: JSON.parse(hit) as T };
    const res = await load();
    if (res.ok) await kv.set(key, JSON.stringify(res.value), { pxMs: ttlMs });
    return res;
  }

  async function busKey(): Promise<string | null> {
    const k = await secrets.get('DATA_GO_KR_KEY');
    return k ? normalizeServiceKey(k) : null;
  }

  async function busCall(path: string, params: Record<string, string>): Promise<Result<Record<string, string>[]>> {
    const key = await busKey();
    if (!key) return { ok: false, status: 503, error: 'MISSING_KEY:DATA_GO_KR_KEY' };
    try {
      const res = await fetch(`${SEOUL_BUS_BASE}/${path}?${new URLSearchParams({ serviceKey: key, ...params })}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      if (!res.ok) return { ok: false, status: 502, error: `UPSTREAM_HTTP_${res.status}` };
      const env = parseBusEnvelope<Record<string, string>>(await res.text());
      return env.ok ? { ok: true, value: env.items } : { ok: false, status: 502, error: env.error };
    } catch {
      return { ok: false, status: 502, error: 'UPSTREAM_TIMEOUT' };
    }
  }

  const stop = (arsId: string) =>
    cached<BusStop | null>(`lookup:bus:stop:${arsId}`, DAY_MS, async () => {
      const items = await busCall('getStationByUid', { arsId });
      return items.ok ? { ok: true, value: stopFromItems(arsId, items.value) } : items;
    });

  const send = <T>(c: Context, res: Result<T>, wrap: (v: T) => unknown) => (res.ok ? c.json(wrap(res.value)) : apiError(c, res.status, undefined, res.error));

  r.get('/bus/stops', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2) return apiError(c, 400, '두 글자 이상 입력하세요.');
    // 5자리 번호면 그 정류장 하나
    if (/^\d{5}$/.test(q)) {
      const one = await stop(q);
      return send(c, one, (s) => ({ items: s ? [s] : [] }));
    }
    const found = await cached<{ arsId: string; name: string }[]>(`lookup:bus:q:${q}`, DAY_MS, async () => {
      const items = await busCall('getStationByName', { stSrch: q });
      if (!items.ok) return items;
      // arsId가 0인 곳은 서울 버스 정류장이 아니다 (경기 등)
      const list = items.value
        .map((it) => ({ arsId: String(it.arsId ?? '').trim(), name: String(it.stNm ?? '').trim() }))
        .filter((s) => /^\d{5}$/.test(s.arsId));
      return { ok: true, value: list };
    });
    if (!found.ok) return send(c, found, () => null);
    const details = await Promise.all(found.value.slice(0, MAX_STOPS).map((s) => stop(s.arsId)));
    const items = details.flatMap((d, i) => (d.ok && d.value ? [d.value] : d.ok ? [] : [{ ...found.value[i], nextStop: '', routes: [] }]));
    return c.json({ items, more: Math.max(0, found.value.length - MAX_STOPS) });
  });

  r.get('/bus/stops/:arsId', async (c) => {
    const arsId = c.req.param('arsId');
    if (!/^\d{5}$/.test(arsId)) return apiError(c, 400, '정류소 번호는 5자리 숫자입니다.');
    const one = await stop(arsId);
    if (one.ok && !one.value) return apiError(c, 404, undefined, 'STOP_NOT_FOUND');
    return send(c, one, (s) => s);
  });

  r.get('/subway/stations', async (c) => {
    const name = stripStation(c.req.query('q') ?? '');
    if (!name) return apiError(c, 400, '역 이름을 입력하세요.');
    const key = (await secrets.get('SEOUL_OPEN_DATA_KEY')).trim();
    if (!key) return apiError(c, 503, undefined, 'MISSING_KEY:SEOUL_OPEN_DATA_KEY');

    const knownKey = `lookup:subway:dirs:${name}`;
    const known = JSON.parse((await kv.get(knownKey)) ?? '{}') as Record<string, { dir: string; label: string }[]>;
    const live = await cached<{ station: string; list: SubwayArrival[] } | null>(
      `lookup:subway:live:${name}`,
      10 * MINUTE_MS,
      async () => {
        try {
          const res = await fetch(`${SEOUL_SUBWAY_BASE}/${encodeURIComponent(key)}/json/realtimeStationArrival/0/60/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
          if (!res.ok) return { ok: false, status: 502, error: `UPSTREAM_HTTP_${res.status}` };
          // 결과 없음 = 그런 역이 없거나, 지금 다니는 열차가 없음(심야)
          const env = parseSubwayEnvelope<SubwayArrival & { statnNm?: string }>(await res.json().catch(() => null));
          if (!env.ok) return { ok: false, status: 502, error: env.error };
          return { ok: true, value: env.empty ? null : { station: String(env.items[0].statnNm ?? name), list: env.items } };
        } catch {
          return { ok: false, status: 502, error: 'UPSTREAM_TIMEOUT' };
        }
      },
    );
    if (!live.ok) return send(c, live, () => null);
    if (!live.value && !Object.keys(known).length) {
      return apiError(c, 404, '역을 찾지 못했어요. 역 이름을 확인하거나, 열차 운행 시간이 아니면 직접 입력하세요.', 'STATION_NOT_FOUND');
    }
    const lines = linesFromArrivals(live.value?.list ?? [], known);
    // 본 방면은 기억해 둔다 (열차가 없는 밤에도 고를 수 있게)
    const remember = Object.fromEntries(lines.map((l) => [l.line, l.directions]));
    await kv.set(knownKey, JSON.stringify(remember), { pxMs: 30 * DAY_MS });
    return c.json({ station: live.value?.station ?? name, lines });
  });

  r.get('/meal/places', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2) return apiError(c, 400, '두 글자 이상 입력하세요.');
    // 사내식당 목록(50곳 안팎)은 통째로 하루 캐시하고 여기서 거른다. 학교는 NEIS에 이름으로 묻는다
    const [stores, schools] = await Promise.all([
      cached<PlaneatStore[]>('lookup:meal:planeat:stores', DAY_MS, async () => {
        const res = await planeatGet('/storTree');
        return res.ok ? { ok: true, value: storesFromTree(res.value) } : { ok: false, status: 502, error: res.error };
      }),
      cached<MealPlace[]>(`lookup:meal:q:${q}`, DAY_MS, async () => {
        const res = await neisCall('schoolInfo', { SCHUL_NM: q }, (await secrets.get('NEIS_KEY')) || undefined);
        return res.ok ? { ok: true, value: placesFromSchools(res.rows) } : { ok: false, status: 502, error: res.error };
      }),
    ]);
    // 한쪽이 안 되어도 다른 쪽 결과는 보여 준다
    if (!stores.ok && !schools.ok) return send(c, schools, () => null);
    const items = [...(stores.ok ? searchStores(stores.value, q) : []), ...(schools.ok ? schools.value : [])];
    return c.json({ items });
  });

  return r;
}

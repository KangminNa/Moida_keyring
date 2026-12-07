// 설정 화면용 검색 — 버스 정류장·노선, 지하철 역·호선·방면을 "골라서" 등록할 수 있게.
//
//  GET /lookup/bus/stops?q=강변역      정류장 이름(또는 5자리 번호) 검색 → 정류장마다 다음 정류장(방향)·노선
//  GET /lookup/bus/stops/:arsId        정류장 하나 → 노선과 각 노선의 방면
//  GET /lookup/subway/stations?q=강변  역 이름 → 그 역의 호선과 호선별 방면
//
// 외부 API는 도착 정보와 같은 키를 쓴다 (DATA_GO_KR_KEY, SEOUL_OPEN_DATA_KEY).
// 정류장·노선은 잘 바뀌지 않으므로 하루 캐시해 API 한도를 아낀다.
// 지하철 방면은 "지금 다니는 열차"에서만 알 수 있어서, 한 번 본 방면은 30일 동안 기억해 밤에도 보여 준다.

import { Hono, type Context } from 'hono';
import { XMLParser } from 'fast-xml-parser';
import type { Kv } from '../infra/kv';
import type { RateLimiter } from '../http/security';
import type { SecretReader } from '../settings/secrets';
import { normalizeServiceKey } from '../adapters/types';
import { LINE_ID } from '../adapters/seoulSubway';

const BUS_BASE = 'http://ws.bus.go.kr/api/rest/stationinfo';
const SUBWAY_BASE = 'http://swopenapi.seoul.go.kr/api/subway';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_STOPS = 8;

export interface BusStop {
  arsId: string;
  name: string;
  /** 이 정류장 다음 정류장 (같은 이름 정류장이 길 양쪽에 있을 때 방향 구분) */
  nextStop: string;
  routes: { route: string; direction: string }[];
}

export interface SubwayLine {
  /** 카탈로그 값 ('2', '수인분당' …) */
  line: string;
  label: string;
  /** 방면 이름 ('구의' …)과 설명 ('외선 · 성수행') */
  directions: { dir: string; label: string }[];
}

const xml = new XMLParser({ parseTagValue: false, ignoreAttributes: true, trimValues: true });
const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

type Result<T> = { ok: true; value: T } | { ok: false; status: 400 | 404 | 502 | 503; error: string };

function busXml(text: string): Result<Record<string, string>[]> {
  let doc: {
    ServiceResult?: { msgHeader?: { headerCd?: string; headerMsg?: string }; msgBody?: { itemList?: Record<string, string> | Record<string, string>[] } };
    OpenAPI_ServiceResponse?: { cmmMsgHeader?: { returnReasonCode?: string; returnAuthMsg?: string } };
  };
  try {
    doc = xml.parse(text);
  } catch {
    return { ok: false, status: 502, error: 'UPSTREAM_BAD_RESPONSE' };
  }
  const gw = doc.OpenAPI_ServiceResponse?.cmmMsgHeader;
  if (gw) return { ok: false, status: 502, error: `AUTH_${gw.returnReasonCode ?? 'ERROR'}:${gw.returnAuthMsg ?? ''}`.slice(0, 120) };
  const code = String(doc.ServiceResult?.msgHeader?.headerCd ?? '');
  if (code === '4') return { ok: true, value: [] };
  if (code !== '0') return { ok: false, status: 502, error: `UPSTREAM_${code || 'ERROR'}:${doc.ServiceResult?.msgHeader?.headerMsg ?? ''}`.slice(0, 120) };
  return { ok: true, value: asArray(doc.ServiceResult?.msgBody?.itemList) };
}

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

const LINE_NAME: Record<string, string> = Object.fromEntries(Object.entries(LINE_ID).map(([k, v]) => [v, k]));
export const lineLabel = (line: string) => (/^\d+$/.test(line) ? `${line}호선` : line.endsWith('선') ? line : `${line}선`);

/** realtimeStationArrival 결과 → 호선별 방면 (테스트용으로 분리). known: 전에 본 방면 */
export function linesFromArrivals(
  list: { subwayId?: string; updnLine?: string; trainLineNm?: string }[],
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
    .map(([line, dirs]) => ({ line, label: lineLabel(line), directions: [...dirs.entries()].map(([dir, label]) => ({ dir, label })) }));
}

const stripStation = (s: string) => s.trim().replace(/역$/, '');

export interface LookupDeps {
  kv: Kv;
  secrets: SecretReader;
  limiter: RateLimiter;
  /** 앱 로그인 확인. 키링 등록한 폰만 검색할 수 있다 (외부 API 한도 보호) */
  authenticate: (c: Context) => Promise<{ ok: true; keyringId: string } | { ok: false; status: 401 | 403; error: string }>;
}

export function lookupRoutes(deps: LookupDeps) {
  const { kv, secrets, limiter, authenticate } = deps;
  const r = new Hono();

  r.use('*', async (c, next) => {
    const who = await authenticate(c);
    if (!who.ok) return c.json({ error: who.error }, who.status);
    const q = await limiter.take(`lookup:${who.keyringId}`, 30, 60_000);   // 1분 30회
    if (!q.ok) return c.json({ error: 'TOO_MANY_REQUESTS', retryAfter: q.retryAfter }, 429);
    await next();
  });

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
      const res = await fetch(`${BUS_BASE}/${path}?${new URLSearchParams({ serviceKey: key, ...params })}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { ok: false, status: 502, error: `UPSTREAM_HTTP_${res.status}` };
      return busXml(await res.text());
    } catch {
      return { ok: false, status: 502, error: 'UPSTREAM_TIMEOUT' };
    }
  }

  const stop = (arsId: string) =>
    cached<BusStop | null>(`lookup:bus:stop:${arsId}`, DAY_MS, async () => {
      const items = await busCall('getStationByUid', { arsId });
      return items.ok ? { ok: true, value: stopFromItems(arsId, items.value) } : items;
    });

  const send = <T>(c: Context, res: Result<T>, wrap: (v: T) => unknown) => (res.ok ? c.json(wrap(res.value)) : c.json({ error: res.error }, res.status));

  r.get('/bus/stops', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2) return c.json({ error: '두 글자 이상 입력하세요.' }, 400);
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
    if (!/^\d{5}$/.test(arsId)) return c.json({ error: '정류소 번호는 5자리 숫자입니다.' }, 400);
    const one = await stop(arsId);
    if (one.ok && !one.value) return c.json({ error: 'STOP_NOT_FOUND' }, 404);
    return send(c, one, (s) => s);
  });

  r.get('/subway/stations', async (c) => {
    const name = stripStation(c.req.query('q') ?? '');
    if (!name) return c.json({ error: '역 이름을 입력하세요.' }, 400);
    const key = (await secrets.get('SEOUL_OPEN_DATA_KEY')).trim();
    if (!key) return c.json({ error: 'MISSING_KEY:SEOUL_OPEN_DATA_KEY' }, 503);

    const knownKey = `lookup:subway:dirs:${name}`;
    const known = JSON.parse((await kv.get(knownKey)) ?? '{}') as Record<string, { dir: string; label: string }[]>;
    const live = await cached<{ station: string; list: { subwayId?: string; updnLine?: string; trainLineNm?: string }[] } | null>(
      `lookup:subway:live:${name}`,
      10 * 60_000,
      async () => {
        try {
          const res = await fetch(`${SUBWAY_BASE}/${encodeURIComponent(key)}/json/realtimeStationArrival/0/60/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(5000) });
          if (!res.ok) return { ok: false, status: 502, error: `UPSTREAM_HTTP_${res.status}` };
          const j = (await res.json()) as { errorMessage?: { code?: string; message?: string }; code?: string; message?: string; realtimeArrivalList?: { statnNm?: string; subwayId?: string; updnLine?: string; trainLineNm?: string }[] };
          const code = j.errorMessage?.code ?? j.code ?? '';
          if (code === 'INFO-200') return { ok: true, value: null };   // 그런 역이 없거나, 지금 다니는 열차가 없음(심야)
          if (code && code !== 'INFO-000') return { ok: false, status: 502, error: `UPSTREAM_${code}:${j.errorMessage?.message ?? j.message ?? ''}`.slice(0, 120) };
          const list = j.realtimeArrivalList ?? [];
          return { ok: true, value: list.length ? { station: String(list[0].statnNm ?? name), list } : null };
        } catch {
          return { ok: false, status: 502, error: 'UPSTREAM_TIMEOUT' };
        }
      },
    );
    if (!live.ok) return send(c, live, () => null);
    if (!live.value && !Object.keys(known).length) {
      return c.json({ error: 'STATION_NOT_FOUND', message: '역을 찾지 못했어요. 역 이름을 확인하거나, 열차 운행 시간이 아니면 직접 입력하세요.' }, 404);
    }
    const lines = linesFromArrivals(live.value?.list ?? [], known);
    // 본 방면은 기억해 둔다 (열차가 없는 밤에도 고를 수 있게)
    const remember = Object.fromEntries(lines.map((l) => [l.line, l.directions]));
    await kv.set(knownKey, JSON.stringify(remember), { pxMs: 30 * DAY_MS });
    return c.json({ station: live.value?.station ?? name, lines });
  });

  return r;
}

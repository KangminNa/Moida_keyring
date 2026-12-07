// 서울 버스 도착 정보 — 공공데이터포털 "서울특별시_정류소정보조회 서비스" getStationByUid
//   GET http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?serviceKey=…&arsId=12345   (XML)
// arsId = 정류장 표지판에 적힌 5자리 정류소 번호. 한 번 호출로 그 정류장의 모든 노선 도착 정보가 온다.
//
// 캐시: 정류소 번호 단위 (노선은 캐시 키에 넣지 않음 → 같은 정류장 사용자 모두 공유)
// select: 사용자가 고른 노선만 골라 앱이 기대하는 형식으로 바꾼다 (front 카탈로그 bus-arrival / bus-list)

import { fail, nowSec, type AdapterParams, type AdapterResponse } from '@moida/shared';
import { normalizeServiceKey, ttlFor, type ServerAdapter } from './types';
import { SEOUL_BUS_BASE, UPSTREAM_TIMEOUT_MS, parseBusEnvelope } from './seoulApi';

const ENDPOINT = `${SEOUL_BUS_BASE}/getStationByUid`;

/** 캐시에 저장하는 원본: 정류장의 모든 노선 */
export interface BusRoute {
  route: string;                 // 노선 번호 (3412)
  arrivalAt: number | null;      // 첫 번째 차 도착 시각 (epoch 초). 운행종료 등은 null
  stops: number | null;          // 첫 번째 차가 몇 정거장 전인지
  nextArrivalAt: number | null;
  status: 'running' | 'soon' | 'waiting' | 'ended' | 'unknown';
  message: string;               // 원문 (3분12초후[2번째 전])
}

export interface ArrMsg {
  sec: number | null;
  stops: number | null;
  status: BusRoute['status'];
}

/**
 * 도착 안내 문구 해석. 예:
 *  "3분12초후[2번째 전]" → 192초, 2정거장  /  "곧 도착" → 30초, 0정거장
 *  "출발대기" "회차대기" → waiting  /  "운행종료" → ended
 */
export function parseArrmsg(raw: string | undefined): ArrMsg {
  const msg = (raw ?? '').trim();
  if (!msg) return { sec: null, stops: null, status: 'unknown' };
  if (msg.includes('곧 도착')) return { sec: 30, stops: 0, status: 'soon' };
  if (msg.includes('운행종료')) return { sec: null, stops: null, status: 'ended' };
  if (msg.includes('출발대기') || msg.includes('회차대기')) return { sec: null, stops: null, status: 'waiting' };
  const t = /(?:(\d+)\s*분)?\s*(?:(\d+)\s*초)?\s*후/.exec(msg);
  const st = /\[(\d+)\s*번째\s*전\]/.exec(msg);
  const sec = t && (t[1] || t[2]) ? Number(t[1] ?? 0) * 60 + Number(t[2] ?? 0) : null;
  return { sec, stops: st ? Number(st[1]) : null, status: sec === null ? 'unknown' : 'running' };
}

interface RawItem {
  rtNm?: string;
  stNm?: string;
  arsId?: string;
  arrmsg1?: string;
  arrmsg2?: string;
}

/** API XML → 원본 (테스트에서도 쓰도록 분리) */
export function parseStationXml(text: string, now: number): AdapterResponse {
  const env = parseBusEnvelope<RawItem>(text);
  if (!env.ok) return fail(env.error, env.ttl);
  if (env.empty) return fail('STOP_NOT_FOUND', 3600);
  const items = env.items;

  const routes: BusRoute[] = items.map((it) => {
    const a = parseArrmsg(it.arrmsg1);
    const b = parseArrmsg(it.arrmsg2);
    return {
      route: String(it.rtNm ?? '').trim(),
      arrivalAt: a.sec === null ? null : now + a.sec,
      stops: a.stops,
      nextArrivalAt: b.sec === null ? null : now + b.sec,
      status: a.status,
      message: String(it.arrmsg1 ?? ''),
    };
  });
  const soonest = routes.map((r) => (r.arrivalAt === null ? null : r.arrivalAt - now)).filter((x): x is number => x !== null);
  return {
    ok: true,
    fetched_at: now,
    ttl: ttlFor(soonest.length ? Math.min(...soonest) : null),
    data: { station_name: String(items[0].stNm ?? ''), ars_id: String(items[0].arsId ?? ''), routes },
  };
}

const STATUS_TEXT: Record<BusRoute['status'], string> = { running: '', soon: '곧 도착', waiting: '출발대기', ended: '운행종료', unknown: '정보 없음' };

const minutesText = (r: BusRoute, now: number) =>
  r.arrivalAt === null ? STATUS_TEXT[r.status] : r.status === 'soon' ? '곧 도착' : `${Math.max(1, Math.ceil((r.arrivalAt - now) / 60))}분`;

const normRoute = (s: string) => s.replace(/\s+/g, '').toUpperCase();

/**
 * 원본 → 앱 형식 (front mock 어댑터 bus-mock과 같은 키):
 *  route, station_name, arrival_at, next_arrival_at, stops_left, status_text, rows[{name,value,pos}]
 * params.route = "3412" 또는 "3412, 320, 2016" (첫 번째가 큰 화면, 전부 목록)
 */
export function selectBus(res: AdapterResponse, params: AdapterParams, now = nowSec()): AdapterResponse {
  if (!res.ok || !res.data) return res;
  const all = res.data.routes as BusRoute[];
  const wanted = (params.route ?? '').split(',').map(normRoute).filter(Boolean);
  const picked = wanted.length ? wanted.map((w) => all.find((r) => normRoute(r.route) === w)).filter((r): r is BusRoute => !!r) : all;
  if (picked.length === 0) return { ...fail('ROUTE_NOT_AT_STOP', 600), data: { available: all.map((r) => r.route) } };
  const first = picked[0];
  return {
    ...res,
    data: {
      station_name: res.data.station_name,
      route: first.route,
      arrival_at: first.arrivalAt,
      next_arrival_at: first.nextArrivalAt,
      stops_left: first.stops,
      status_text: first.arrivalAt === null ? STATUS_TEXT[first.status] : '',
      rows: picked.slice(0, 4).map((r) => ({
        name: r.route,
        value: minutesText(r, now),
        pos: r.arrivalAt === null ? 0 : Math.max(0, 1 - (r.arrivalAt - now) / 900),
      })),
    },
  };
}

// ---- 가짜 데이터 (관리자 > 어댑터 > 출처: 가짜) ----

function mockRoutes(routes: string[], now: number): BusRoute[] {
  const PERIOD = 12 * 60;
  return routes.map((route) => {
    let seed = 0;
    for (const ch of route) seed = (seed * 31 + ch.charCodeAt(0)) % PERIOD;
    const base = now - ((now + seed) % PERIOD);
    const arrivalAt = base + PERIOD;
    return {
      route,
      arrivalAt,
      stops: Math.max(0, Math.ceil((arrivalAt - now) / 150) - 1),
      nextArrivalAt: arrivalAt + PERIOD,
      status: arrivalAt - now < 60 ? 'soon' : 'running',
      message: '(가짜 데이터)',
    };
  });
}

export const seoulBus: ServerAdapter = {
  name: 'bus-seoul',
  requires: ['DATA_GO_KR_KEY'],
  cacheKey: (p) => `ars:${(p.arsId ?? '').replace(/\D/g, '')}`,
  async load(p, ctx) {
    const arsId = (p.arsId ?? '').replace(/\D/g, '');
    if (!/^\d{5}$/.test(arsId)) return fail('BAD_PARAMS:arsId는 정류소 번호 5자리', 3600);
    const url = `${ENDPOINT}?${new URLSearchParams({ serviceKey: normalizeServiceKey(ctx.secrets.DATA_GO_KR_KEY ?? ''), arsId })}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    if (!res.ok) return fail(`UPSTREAM_HTTP_${res.status}`);
    return parseStationXml(await res.text(), nowSec());
  },
  select: (res, p) => selectBus(res, p),
  async mock(p) {
    const now = nowSec();
    const routes = (p.route ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!routes.length) return fail('BAD_PARAMS', 3600);
    return { ok: true, fetched_at: now, ttl: 30, data: { station_name: `정류장 ${p.arsId ?? ''}`.trim(), ars_id: p.arsId ?? '', routes: mockRoutes(routes, now) } };
  },
};

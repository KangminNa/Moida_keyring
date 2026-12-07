// 서울 지하철 실시간 도착 — 서울 열린데이터광장 "실시간 지하철 도착정보" realtimeStationArrival
//   GET http://swopenapi.seoul.go.kr/api/subway/{KEY}/json/realtimeStationArrival/0/30/{역명}
// 인증키는 열린데이터광장의 "실시간 지하철 인증키" (일반 인증키와 다름).
//
// 캐시: 역 이름 단위 (호선·방면은 캐시 키에 넣지 않음 → 같은 역 사용자 모두 공유)
// select: 사용자가 고른 호선·방면의 열차만 골라 앱 형식으로 (front 카탈로그 subway-arrival)

import { SUBWAY_LINES, fail, nowSec, stripStation, type AdapterParams, type AdapterResponse } from '@moida/shared';
import { SEOUL_SUBWAY_BASE, UPSTREAM_TIMEOUT_MS, parseSubwayEnvelope } from './seoulApi';
import { parseKst, ttlFor, type ServerAdapter } from './types';

/** 호선 값(카탈로그) → API subwayId, 그 반대 (목록은 @moida/shared SUBWAY_LINES) */
export const LINE_ID: Record<string, string> = Object.fromEntries(SUBWAY_LINES.map((l) => [l.value, l.id]));
export const LINE_NAME: Record<string, string> = Object.fromEntries(SUBWAY_LINES.map((l) => [l.id, l.value]));

/** 원본: 이 역의 모든 열차 */
export interface Train {
  lineId: string;
  updn: string;              // 상행 / 하행 / 내선 / 외선
  heading: string;           // "성수행 - 구의방면"
  terminal: string;          // 종착역
  arrivalAt: number;         // epoch 초 (barvlDt가 없으면 남은 역 수로 추정)
  estimated: boolean;
  stationsLeft: number | null;
  nowAt: string;             // 열차가 지금 있는 역
  message: string;           // "[2]번째 전역 (건대입구)"
}

interface RawArrival {
  subwayId?: string;
  updnLine?: string;
  trainLineNm?: string;
  statnNm?: string;
  bstatnNm?: string;
  barvlDt?: string;
  arvlMsg2?: string;
  arvlMsg3?: string;
  arvlCd?: string;
  recptnDt?: string;
  ordkey?: string;
}

/** ordkey "11002잠실0": [0]상하행 [1]순번 [2..4]남은 정류장 수 */
export const stationsLeftFromOrdkey = (ordkey: string | undefined): number | null => {
  const m = /^\d\d(\d{3})/.exec(ordkey ?? '');
  return m ? Number(m[1]) : null;
};

/** 도착 예정 초가 없을 때 상태 코드로 추정 (0 진입, 1 도착, 2 출발, 3 전역출발, 4 전역진입, 5 전역도착, 99 운행중) */
function estimateSec(arvlCd: string | undefined, stationsLeft: number | null): number {
  switch (arvlCd) {
    case '0': return 20;
    case '1': case '2': return 0;
    case '3': return 90;
    case '4': return 120;
    case '5': return 110;
    default: return Math.max(1, stationsLeft ?? 3) * 120;
  }
}

/** API JSON → 원본 (테스트에서도 쓰도록 분리) */
export function parseArrivalJson(body: unknown, now: number): AdapterResponse {
  const env = parseSubwayEnvelope<RawArrival>(body);
  if (!env.ok) return fail(env.error, env.ttl);
  if (env.empty) return fail('STATION_NOT_FOUND', 3600);
  const list = env.items;

  const trains: Train[] = list.map((a) => {
    const stationsLeft = stationsLeftFromOrdkey(a.ordkey);
    const recv = parseKst(a.recptnDt);
    // 생성 시각이 너무 오래됐거나 이상하면 지금 기준
    const base = recv !== null && now - recv < 300 && recv <= now + 60 ? recv : now;
    const sec = Number(a.barvlDt);
    const known = Number.isFinite(sec) && sec > 0;
    return {
      lineId: String(a.subwayId ?? ''),
      updn: String(a.updnLine ?? ''),
      heading: String(a.trainLineNm ?? ''),
      terminal: String(a.bstatnNm ?? ''),
      arrivalAt: base + (known ? sec : estimateSec(a.arvlCd, stationsLeft)),
      estimated: !known,
      stationsLeft,
      nowAt: String(a.arvlMsg3 ?? ''),
      message: String(a.arvlMsg2 ?? ''),
    };
  });
  const soonest = Math.min(...trains.map((t) => t.arrivalAt - now));
  return { ok: true, fetched_at: now, ttl: ttlFor(soonest), data: { station: String(list[0].statnNm ?? ''), trains } };
}

/** 방면 일치: "잠실" ↔ "성수행 - 잠실방면" / 종착 "잠실" / "잠실행" */
const matchesDir = (t: Train, dir: string) =>
  !dir || t.heading.includes(`${dir}방면`) || t.heading.startsWith(`${dir}행`) || t.terminal === dir || t.updn === dir;

/**
 * 원본 → 앱 형식 (front mock 어댑터 subway-mock과 같은 키):
 *  line, station, dir, arrival_at, next_arrival_at, stations_left, now_at
 */
export function selectSubway(res: AdapterResponse, params: AdapterParams): AdapterResponse {
  if (!res.ok || !res.data) return res;
  const lineId = LINE_ID[(params.line ?? '').trim()] ?? (params.line ?? '').trim();
  const dir = stripStation(params.dir ?? '');
  const all = (res.data.trains as Train[]).filter((t) => !lineId || t.lineId === lineId);
  const matched = all.filter((t) => matchesDir(t, dir)).sort((a, b) => a.arrivalAt - b.arrivalAt);
  if (!matched.length) {
    return { ...fail(all.length ? 'DIRECTION_NOT_FOUND' : 'LINE_NOT_AT_STATION', 600), data: { available: [...new Set(all.map((t) => t.heading))] } };
  }
  const [first, second] = matched;
  return {
    ...res,
    data: {
      line: LINE_NAME[first.lineId] ?? params.line ?? '',
      station: res.data.station,
      dir,
      arrival_at: first.arrivalAt,
      next_arrival_at: second?.arrivalAt ?? null,
      stations_left: first.stationsLeft,
      now_at: first.nowAt,
      estimated: first.estimated,
    },
  };
}

export const seoulSubway: ServerAdapter = {
  name: 'subway-seoul',
  requires: ['SEOUL_OPEN_DATA_KEY'],
  cacheKey: (p) => `station:${stripStation(p.station ?? '')}`,
  async load(p, ctx) {
    const station = stripStation(p.station ?? '');
    if (!station) return fail('BAD_PARAMS:station', 3600);
    const key = encodeURIComponent((ctx.secrets.SEOUL_OPEN_DATA_KEY ?? '').trim());
    const url = `${SEOUL_SUBWAY_BASE}/${key}/json/realtimeStationArrival/0/30/${encodeURIComponent(station)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    if (!res.ok) return fail(`UPSTREAM_HTTP_${res.status}`);
    const body = await res.json().catch(() => null);
    if (!body) return fail('UPSTREAM_BAD_RESPONSE');
    return parseArrivalJson(body, nowSec());
  },
  select: selectSubway,
  async mock(p) {
    const now = nowSec();
    const station = stripStation(p.station ?? '');
    const lineId = LINE_ID[(p.line ?? '2').trim()] ?? '1002';
    const dir = stripStation(p.dir ?? '');
    const PERIOD = 7 * 60;
    let seed = 0;
    for (const ch of station + dir) seed = (seed * 31 + ch.charCodeAt(0)) % PERIOD;
    const first = now - ((now + seed) % PERIOD) + PERIOD;
    const left = Math.max(0, Math.ceil((first - now) / 120) - 1);
    const train = (at: number, n: number | null): Train => ({
      lineId, updn: '상행', heading: `${dir || '종점'}행 - ${dir || '종점'}방면`, terminal: dir, arrivalAt: at,
      estimated: false, stationsLeft: n, nowAt: '', message: '(가짜 데이터)',
    });
    return { ok: true, fetched_at: now, ttl: 30, data: { station, trains: [train(first, left), train(first + PERIOD, null)] } };
  },
};

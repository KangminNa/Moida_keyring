import { fail, nowSec, type AdapterParams, type AdapterResponse } from '../types';

// 가짜 버스 도착 정보. 실제 버스 API는 XML·인증키·호출 한도 문제로 어댑터 서버에서 처리한다(D3, D4).
// 출력 형식은 서버의 bus 어댑터가 따라야 할 형식이기도 하다.
// 서울 버스 도착 API의 "3분후[2번째 전]"에 해당하는 값을 arrival_at·stops_left로 준다.

const PERIOD = 12 * 60;        // 노선마다 12분 간격으로 온다고 가정
const SEC_PER_STOP = 150;      // 정거장 하나에 2분 30초

function arrivals(route: string, now: number): [number, number] {
  let seed = 0;
  for (const ch of route) seed = (seed * 31 + ch.charCodeAt(0)) % PERIOD;
  const base = now - ((now + seed) % PERIOD);
  return [base + PERIOD, base + PERIOD * 2];
}

const stopsFor = (sec: number) => Math.max(0, Math.ceil(sec / SEC_PER_STOP) - 1);

export async function busMock(p: AdapterParams): Promise<AdapterResponse> {
  const routes = (p.route ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (routes.length === 0) return fail('BAD_PARAMS', 3600);
  const now = nowSec();
  const list = routes.map((route) => {
    const [first, second] = arrivals(route, now);
    return { route, arrival_at: first, next_arrival_at: second };
  });
  const first = list[0];
  // 곧 도착하면 자주, 아니면 드물게 갱신 (ttl은 서버가 정한다)
  const ttl = first.arrival_at - now < 180 ? 15 : 30;
  return {
    ok: true,
    fetched_at: now,
    ttl,
    data: {
      station_name: p.station || '정류장',
      route: first.route,
      arrival_at: first.arrival_at,
      next_arrival_at: first.next_arrival_at,
      stops_left: stopsFor(first.arrival_at - now),
      // LIST 행: 이름 · 값 · 위치(0~1, 1 = 정류장 도착, 15분 이상 남으면 0)
      rows: list.slice(0, 4).map((a) => {
        const sec = a.arrival_at - now;
        return { name: a.route, value: `${Math.max(1, Math.ceil(sec / 60))}분`, pos: Math.max(0, 1 - sec / 900) };
      }),
    },
  };
}

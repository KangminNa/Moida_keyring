import { fail, nowSec, type AdapterParams, type AdapterResponse } from '../types';

// 가짜 지하철 도착 정보. 실제로는 서울 지하철 실시간 도착·위치 API를 어댑터 서버가 가공한다.
// 몇 역 전인지(stations_left)와 열차가 지금 있는 역(now_at)을 준다.

const PERIOD = 7 * 60;         // 7분 간격
const SEC_PER_STATION = 120;   // 역 하나에 2분

/** 데모용 역 순서. 표에 없으면 "이전 역"으로 표시 */
const LINES: Record<string, string[]> = {
  '2': ['시청', '을지로입구', '을지로3가', '을지로4가', '동대문역사문화공원', '신당', '상왕십리', '왕십리', '한양대', '뚝섬', '성수', '건대입구', '구의', '강변', '잠실나루', '잠실', '잠실새내', '종합운동장', '삼성', '선릉', '역삼', '강남'],
};

function previousStation(line: string, station: string, dir: string, back: number): string | undefined {
  const list = LINES[line];
  if (!list) return undefined;
  const i = list.indexOf(station);
  if (i < 0) return undefined;
  const j = list.indexOf(dir);
  // 방면 역이 앞쪽에 있으면 반대 방향으로 진행
  const step = j >= 0 && j < i ? 1 : -1;
  return list[i + step * back];
}

export async function subwayMock(p: AdapterParams): Promise<AdapterResponse> {
  const line = (p.line ?? '').trim();
  const station = (p.station ?? '').trim().replace(/역$/, '');
  const dir = (p.dir ?? '').trim().replace(/역$/, '');
  if (!line || !station) return fail('BAD_PARAMS', 3600);
  const now = nowSec();
  let seed = 0;
  for (const ch of line + station + dir) seed = (seed * 31 + ch.charCodeAt(0)) % PERIOD;
  const base = now - ((now + seed) % PERIOD);
  const arrival = base + PERIOD;
  const stationsLeft = Math.max(0, Math.ceil((arrival - now) / SEC_PER_STATION) - 1);
  const nowAt = stationsLeft > 0 ? previousStation(line, station, dir, stationsLeft) : station;
  return {
    ok: true,
    fetched_at: now,
    ttl: arrival - now < 180 ? 15 : 30,
    data: {
      line,
      station,
      dir: dir || '',
      arrival_at: arrival,
      next_arrival_at: arrival + PERIOD,
      stations_left: stationsLeft,
      now_at: nowAt ?? '',
    },
  };
}

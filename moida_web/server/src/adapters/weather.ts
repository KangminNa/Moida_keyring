import { fail, nowSec } from '@moida/shared';
import type { ServerAdapter } from './types';

// Open-Meteo (키 불필요). 비상업적 용도만 무료 — 제품 출시 전 유료 플랜 또는 기상청으로 교체.
// 출력 형식은 front의 로컬 weather 어댑터와 같다.

const ICON = { NONE: 0, CLEAR: 1, CLOUDY: 2, RAIN: 3, SNOW: 4, FOG: 5, STORM: 6 } as const;   // front protocol.ts ICON과 같은 값

function describe(code: number): { ko: string; icon: number } {
  if (code === 0) return { ko: '맑음', icon: ICON.CLEAR };
  if (code <= 3) return { ko: '구름', icon: ICON.CLOUDY };
  if (code === 45 || code === 48) return { ko: '안개', icon: ICON.FOG };
  if (code >= 51 && code <= 67) return { ko: '비', icon: ICON.RAIN };
  if (code >= 71 && code <= 77) return { ko: '눈', icon: ICON.SNOW };
  if (code >= 80 && code <= 82) return { ko: '소나기', icon: ICON.RAIN };
  if (code >= 85 && code <= 86) return { ko: '눈', icon: ICON.SNOW };
  if (code >= 95) return { ko: '뇌우', icon: ICON.STORM };
  return { ko: '-', icon: ICON.NONE };
}

/** Open-Meteo 응답 중 쓰는 부분 */
interface OpenMeteo {
  current: { temperature_2m: number; weather_code: number };
  daily: { temperature_2m_max: number[]; temperature_2m_min: number[] };
}

/** loc = "지역 이름|위도,경도" */
function parseLoc(loc = '') {
  const [place, coords = ''] = loc.includes('|') ? loc.split('|') : ['', loc];
  const [lat, lon] = coords.split(',').map(Number);
  return { place, lat, lon };
}

export const weather: ServerAdapter = {
  name: 'weather',
  // 소수 둘째 자리(약 1km)로 반올림해 가까운 사용자끼리 캐시 공유
  cacheKey(p) {
    const { lat, lon } = parseLoc(p.loc);
    return `weather:${lat.toFixed(2)},${lon.toFixed(2)}`;
  },
  async load(p) {
    const { place, lat, lon } = parseLoc(p.loc);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return fail('BAD_PARAMS', 3600);
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto';
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return fail(`UPSTREAM_${res.status}`);
    const j = (await res.json()) as OpenMeteo;
    const d = describe(j.current.weather_code);
    return {
      ok: true,
      fetched_at: nowSec(),
      ttl: 600,
      data: {
        place,
        temp: Math.round(j.current.temperature_2m),
        hi: Math.round(j.daily.temperature_2m_max[0]),
        lo: Math.round(j.daily.temperature_2m_min[0]),
        condition: d.ko,
        icon: d.icon,
      },
    };
  },
  // 캐시 키는 좌표만이므로 지역 이름은 요청마다 다시 넣는다
  select(res, p) {
    if (!res.ok || !res.data) return res;
    return { ...res, data: { ...res.data, place: parseLoc(p.loc).place } };
  },
};

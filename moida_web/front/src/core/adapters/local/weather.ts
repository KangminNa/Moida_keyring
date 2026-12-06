import { ICON } from '../../protocol';
import { fail, nowSec, type AdapterParams, type AdapterResponse } from '../types';

// Open-Meteo: 인증키가 필요 없고 브라우저에서 바로 호출 가능(CORS 허용).
// 서버 어댑터가 생기면 같은 출력 형식으로 서버로 옮긴다.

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

/** loc = "지역 이름|위도,경도" (카탈로그의 지역 선택값) */
export async function weather(p: AdapterParams): Promise<AdapterResponse> {
  const [place, coords = ''] = (p.loc ?? '').includes('|') ? (p.loc ?? '').split('|') : ['', p.loc ?? ''];
  const [lat, lon] = coords.split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return fail('BAD_PARAMS', 3600);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto';
  const res = await fetch(url);
  if (!res.ok) return fail(`UPSTREAM_${res.status}`);
  const j = await res.json();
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
}

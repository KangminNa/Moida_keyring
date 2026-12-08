import { ICON, nowSec, type AdapterParams, type AdapterResponse } from '@moida/shared';

// 가짜 날씨 (등록 전 둘러보기). 실제 날씨는 서버 weather 어댑터가 부른다.
// 같은 지역이면 같은 값, 시간에 따라 조금씩 바뀐다.

const CONDITIONS = [
  { ko: '맑음', icon: ICON.CLEAR },
  { ko: '구름', icon: ICON.CLOUDY },
  { ko: '비', icon: ICON.RAIN },
] as const;

export async function weatherMock(p: AdapterParams): Promise<AdapterResponse> {
  const [place = ''] = (p.loc ?? '').split('|');
  let seed = new Date().getUTCHours();
  for (const ch of p.loc ?? '') seed = (seed * 31 + ch.charCodeAt(0)) % 997;
  const temp = (seed % 25) - 3;
  const c = CONDITIONS[seed % CONDITIONS.length];
  return {
    ok: true,
    fetched_at: nowSec(),
    ttl: 600,
    data: { place, temp, hi: temp + 4, lo: temp - 5, condition: c.ko, icon: c.icon },
  };
}

import { fail, nowSec, type AdapterParams, type AdapterResponse } from '../types';

/**
 * 사용자 커스텀 API (Level 2). 주어진 URL의 JSON을 그대로 data로 넘긴다.
 * 브라우저에서는 CORS를 허용하는 API만 호출할 수 있다. 앱에서는 네이티브 실행기가 호출하므로 이 제약이 없다.
 */
export async function httpJson(p: AdapterParams): Promise<AdapterResponse> {
  let url: URL;
  try {
    url = new URL(p.url ?? '');
  } catch {
    return fail('BAD_URL', 3600);
  }
  if (url.protocol !== 'https:') return fail('HTTPS_ONLY', 3600);
  const res = await fetch(url);
  if (!res.ok) return fail(`UPSTREAM_${res.status}`);
  const data = await res.json();
  const ttl = Math.max(30, Number(p.interval) || 300);
  return {
    ok: true,
    fetched_at: nowSec(),
    ttl,
    data: typeof data === 'object' && data !== null && !Array.isArray(data) ? data : { value: data },
  };
}

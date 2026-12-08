import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ddayData, fail, lunchMockData, nowSec, type AdapterResponse } from '@moida/shared';
import type { ServerAdapter } from './types';

// 외부 API 키가 없는 기본 어댑터 (디데이·점심 메뉴(가짜)·사용자 API).
// 디데이·점심은 계산만 하므로 공용 코드(@moida/shared adapters/basic)를 감싼다.

export const dday: ServerAdapter = {
  name: 'dday',
  cacheKey: (p) => p.date ?? '',
  load: async (p) => ddayData(p),
};

export const lunchMock: ServerAdapter = {
  name: 'lunch-mock',
  cacheKey: (p) => p.place ?? '',
  load: async (p) => lunchMockData(p),
};

// ---- 사용자 API (Level 2): 주어진 https 주소의 JSON을 그대로 data로 ----

const MAX_BYTES = 64 * 1024;

/** 서버 안쪽(사설망·루프백·메타데이터 주소)으로는 부르지 않는다 */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe8') || v6.startsWith('fe9') ||
    v6.startsWith('fea') || v6.startsWith('feb') || v6.startsWith('ff');
}

async function safeUrl(raw: string | undefined): Promise<URL | AdapterResponse> {
  let url: URL;
  try {
    url = new URL(raw ?? '');
  } catch {
    return fail('BAD_URL', 3600);
  }
  if (url.protocol !== 'https:') return fail('HTTPS_ONLY', 3600);
  if (url.username || url.password || (url.port && url.port !== '443')) return fail('BAD_URL', 3600);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) return fail('HOST_NOT_FOUND', 600);
  if (addrs.some((a) => isPrivateAddress(a.address))) return fail('BLOCKED_HOST', 3600);
  return url;
}

export const httpJson: ServerAdapter = {
  name: 'http-json',
  cacheKey: (p) => `${p.url ?? ''}|${p.interval ?? ''}`,
  async load(p) {
    const url = await safeUrl(p.url);
    if (!(url instanceof URL)) return url;
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } }).catch(() => null);
    if (!res) return fail('UPSTREAM_UNREACHABLE');
    if (!res.ok) return fail(`UPSTREAM_${res.status}`);
    const text = await res.text();
    if (text.length > MAX_BYTES) return fail('TOO_LARGE', 3600);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return fail('NOT_JSON', 600);
    }
    return {
      ok: true,
      fetched_at: nowSec(),
      ttl: Math.max(30, Number(p.interval) || 300),
      data: typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : { value: data },
    };
  },
};

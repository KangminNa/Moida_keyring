// 어댑터 실행 (한곳): 관리자 설정(켜기·가짜 데이터·TTL 덮어쓰기) → API 키 → 캐시 → select.
// 앱의 GET /adapters/:name과 서버의 위젯 만들기(widgets/render.ts)가 함께 쓴다.
// 로그인·호출 한도 확인은 부르는 쪽이 한다 (takeQuota).

import { fail, type AdapterParams, type AdapterResponse } from '@moida/shared';
import type { ServerAdapter } from './types';
import { AdapterCache } from '../cache';
import type { RateLimiter } from '../http/security';
import type { ConfigReader } from '../settings/configs';
import type { SecretName, SecretReader } from '../settings/secrets';
import { HOUR_MS, kstDay, secondsToKstMidnight } from '../lib/time';

export class AdapterRunner {
  constructor(
    private readonly registry: Record<string, ServerAdapter>,
    private readonly cache: AdapterCache,
    private readonly secrets: SecretReader,
    private readonly configs: ConfigReader,
  ) {}

  has(name: string): boolean {
    return !!this.registry[name];
  }

  async call(name: string, params: AdapterParams): Promise<AdapterResponse> {
    const adapter = this.registry[name];
    if (!adapter) return fail('UNKNOWN_ADAPTER', 3600);
    const settings = (await this.configs.get('adapters'))[adapter.name];
    if (settings && !settings.enabled) return fail('ADAPTER_DISABLED', 600);

    let raw: AdapterResponse;
    if (settings?.source === 'mock' && adapter.mock) {
      // 관리자 화면 > 어댑터 > 출처: 가짜 데이터 — 키·캐시 없이
      raw = await adapter.mock(params);
    } else {
      const secrets: Partial<Record<SecretName, string>> = {};
      for (const n of [...(adapter.requires ?? []), ...(adapter.uses ?? [])]) secrets[n] = await this.secrets.get(n);
      const missing = (adapter.requires ?? []).filter((n) => !secrets[n]);
      if (missing.length) return fail(`MISSING_KEY:${missing.join(',')}`, 3600);
      raw = await this.cache.get(`${adapter.name}|${adapter.cacheKey(params)}`, () => adapter.load(params, { secrets }));
    }
    let res = adapter.select ? adapter.select(raw, params) : raw;
    if (settings?.ttlOverride && res.ok) res = { ...res, ttl: settings.ttlOverride };
    return res;
  }

  /** 키링별 하루 어댑터 호출 한도 (설정 limits.adapterCallsPerKeyringPerDay). 넘으면 QUOTA_EXCEEDED 응답 */
  async takeQuota(limiter: RateLimiter, keyringId: string): Promise<AdapterResponse | null> {
    const limits = await this.configs.get('limits');
    const q = await limiter.take(`quota:${keyringId}:${kstDay()}`, limits.adapterCallsPerKeyringPerDay, 26 * HOUR_MS);
    return q.ok ? null : fail('QUOTA_EXCEEDED', secondsToKstMidnight());
  }
}

/** 실패 코드 → HTTP 상태 (GET /adapters/:name) */
export function adapterStatus(res: AdapterResponse): 200 | 404 | 429 | 503 {
  if (res.ok) return 200;
  const code = (res.error ?? '').split(':')[0];
  if (code === 'UNKNOWN_ADAPTER') return 404;
  if (code === 'QUOTA_EXCEEDED') return 429;
  if (code === 'MISSING_KEY' || code === 'ADAPTER_DISABLED') return 503;
  return 200;   // 외부 API 오류 등은 지금처럼 200 + ok:false
}

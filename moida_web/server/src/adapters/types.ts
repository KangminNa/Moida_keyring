import type { AdapterParams, AdapterResponse } from '@moida/shared';
import type { SecretName } from '../settings/secrets';

/** 어댑터가 호출될 때 받는 것: 필요한 API 키 (관리자 콘솔에서 설정한 값) */
export interface AdapterContext {
  secrets: Partial<Record<SecretName, string>>;
}

/**
 * 서버 어댑터 = 외부 API 하나.
 * 1) cacheKey: 조회 대상만으로 키를 만든다 (사용자 정보 제외 → 사용자끼리 캐시 공유)
 * 2) load: 외부 API를 불러 공통 응답 형식으로 바꾼다 (캐시됨)
 * 3) select: 캐시된 원본에서 사용자별로 걸러 낸다 (예: 특정 노선만). 캐시되지 않음
 */
export interface ServerAdapter {
  name: string;
  /** 필요한 API 키. 관리자 콘솔에 설정되어 있지 않으면 호출하지 않고 503 MISSING_KEY */
  requires?: SecretName[];
  /** 있으면 쓰는 API 키 (없어도 부른다. 예: NEIS는 키 없이도 되지만 한도가 작다) */
  uses?: SecretName[];
  cacheKey(params: AdapterParams): string;
  load(params: AdapterParams, ctx: AdapterContext): Promise<AdapterResponse>;
  select?(res: AdapterResponse, params: AdapterParams): AdapterResponse;
  /**
   * 가짜 데이터 (관리자 화면 > 어댑터 > 출처: 가짜 데이터). load와 같은 원본 형식을 돌려주고 select를 거친다.
   * 키가 없어도 동작하며 캐시하지 않는다.
   */
  mock?(params: AdapterParams): Promise<AdapterResponse>;
}

/**
 * 공공데이터포털 키는 "Encoding"(이미 % 인코딩됨)과 "Decoding" 두 가지로 발급된다.
 * 어느 쪽을 넣어도 되게: 인코딩된 키면 풀어서 쓴다 (URLSearchParams가 다시 인코딩).
 */
export function normalizeServiceKey(key: string): string {
  const k = key.trim();
  if (!/%[0-9A-Fa-f]{2}/.test(k)) return k;
  try {
    return decodeURIComponent(k);
  } catch {
    return k;
  }
}

/** "2026-12-06 14:03:21(.0)" (한국 시간) → epoch 초 */
export function parseKst(s: string | undefined): number | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s.trim());
  if (!m) return null;
  const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

/** 곧 도착하면 자주, 아니면 드물게 (어댑터 응답 ttl) */
export const ttlFor = (soonestSec: number | null) => (soonestSec === null ? 120 : soonestSec < 180 ? 15 : 30);

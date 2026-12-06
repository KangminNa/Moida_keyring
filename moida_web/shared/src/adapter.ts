// 어댑터 응답 규격 (docs/ARCHITECTURE.md §4.1).
// 서버 어댑터(server/src/adapters)와 앱의 로컬 mock 어댑터(front/src/core/adapters/local)가 같은 형식을 지킨다.

export interface AdapterResponse {
  ok: boolean;
  fetched_at: number;          // epoch 초
  ttl: number;                 // 다음 갱신까지 초 (서버가 갱신 주기를 정한다)
  data?: Record<string, unknown>;
  error?: string;
  /** 외부 API 장애로 만료된 캐시를 돌려준 경우 (stale-while-error) */
  stale?: boolean;
}

export type AdapterParams = Record<string, string>;

export interface AdapterClient {
  call(adapter: string, params: AdapterParams): Promise<AdapterResponse>;
}

export const nowSec = () => Math.floor(Date.now() / 1000);

export const fail = (error: string, ttl = 60): AdapterResponse => ({ ok: false, fetched_at: nowSec(), ttl, error });

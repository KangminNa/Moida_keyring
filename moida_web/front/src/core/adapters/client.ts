import { fail, type AdapterClient, type AdapterParams, type AdapterResponse } from './types';
import { localAdapters } from './local';

/**
 * 어댑터 서버가 생기기 전까지 쓰는 로컬 어댑터.
 * 서버 어댑터와 같은 이름·같은 응답 형식을 쓰므로, 서버가 준비되면 HttpAdapterClient로 바꾸기만 하면 된다.
 */
export class LocalAdapterClient implements AdapterClient {
  async call(adapter: string, params: AdapterParams): Promise<AdapterResponse> {
    const fn = localAdapters[adapter];
    if (!fn) return fail('UNKNOWN_ADAPTER', 3600);
    try {
      return await fn(params);
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'ADAPTER_ERROR');
    }
  }
}

/** 서버에 있는 어댑터. 서버 없이(둘러보기·로그인 전) 쓸 때 대신할 앱 안 가짜 어댑터 */
const SERVER_ADAPTERS: Record<string, string> = {
  weather: 'weather',
  'bus-seoul': 'bus-mock',
  'subway-seoul': 'subway-mock',
};

/**
 * 서버 어댑터는 서버로(키·캐시·한도가 서버에 있다), 나머지(디데이·사용자 API 등)는 앱 안에서.
 * 로그인(키링 등록) 전이면 서버 어댑터 대신 앱 안 가짜 데이터를 쓴다.
 */
export class RoutingAdapterClient implements AdapterClient {
  private readonly local = new LocalAdapterClient();

  constructor(
    private readonly server: (adapter: string, params: AdapterParams) => Promise<AdapterResponse>,
    private readonly useServer: () => boolean,
  ) {}

  call(adapter: string, params: AdapterParams): Promise<AdapterResponse> {
    const fallback = SERVER_ADAPTERS[adapter];
    if (fallback === undefined) return this.local.call(adapter, params);
    return this.useServer() ? this.server(adapter, params) : this.local.call(fallback, params);
  }
}

/** 어댑터 서버 호출: GET {baseUrl}/adapters/{name}?params */
export class HttpAdapterClient implements AdapterClient {
  constructor(private readonly baseUrl: string, private readonly token?: string) {}

  async call(adapter: string, params: AdapterParams): Promise<AdapterResponse> {
    const url = `${this.baseUrl}/adapters/${encodeURIComponent(adapter)}?${new URLSearchParams(params)}`;
    try {
      const res = await fetch(url, { headers: this.token ? { Authorization: `Bearer ${this.token}` } : {} });
      if (!res.ok) return fail(`HTTP_${res.status}`);
      return (await res.json()) as AdapterResponse;
    } catch {
      return fail('NETWORK');
    }
  }
}

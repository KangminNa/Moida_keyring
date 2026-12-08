import { fail, type AdapterClient, type AdapterParams, type AdapterResponse } from './types';
import { localAdapters } from './local';

/** 등록 전 둘러보기: 카탈로그 어댑터를 앱 안 가짜 데이터로 부른다 (core/widgets.ts LocalWidgetSource) */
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

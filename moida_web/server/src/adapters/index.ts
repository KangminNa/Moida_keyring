import type { ServerAdapter } from './types';
import { seoulBus } from './seoulBus';
import { seoulSubway } from './seoulSubway';
import { weather } from './weather';

// 실제 API 어댑터 목록. 이름은 front 카탈로그의 fetch.adapter와 같아야 한다.
// 다른 지역(경기·TAGO)은 같은 출력 형식으로 어댑터를 추가한다 (bus-gyeonggi 등).
export const adapters: Record<string, ServerAdapter> = {
  [weather.name]: weather,
  [seoulBus.name]: seoulBus,
  [seoulSubway.name]: seoulSubway,
};

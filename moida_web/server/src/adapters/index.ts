import type { ServerAdapter } from './types';
import { seoulBus } from './seoulBus';
import { seoulSubway } from './seoulSubway';
import { weather } from './weather';
import { dday, httpJson, lunchMock } from './basic';
import { meal } from './meal';

// 서버 어댑터 목록. 위젯은 서버가 만들므로 카탈로그(@moida/shared)의 모든 fetch.adapter가 같은 이름으로 여기 있어야 한다.
// 다른 지역(경기·TAGO)은 같은 출력 형식으로 어댑터를 추가한다 (bus-gyeonggi 등).
export const adapters: Record<string, ServerAdapter> = {
  [weather.name]: weather,
  [seoulBus.name]: seoulBus,
  [seoulSubway.name]: seoulSubway,
  [dday.name]: dday,
  [meal.name]: meal,
  [lunchMock.name]: lunchMock,   // 점심 메뉴 v2까지 (예시 메뉴)
  [httpJson.name]: httpJson,
};

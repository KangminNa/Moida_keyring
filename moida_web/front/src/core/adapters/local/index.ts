import { ddayData, fail, lunchMockData, type AdapterParams, type AdapterResponse } from '@moida/shared';
import { busMock } from './busMock';
import { subwayMock } from './subwayMock';
import { weatherMock } from './weatherMock';

/**
 * 등록 전 둘러보기용 어댑터 (카탈로그의 어댑터 이름 → 앱 안 가짜 데이터).
 * 키링을 등록하면 위젯은 서버가 만들므로 앱은 외부 API를 부르지 않는다 (docs/ARCHITECTURE.md D2).
 */
export const localAdapters: Record<string, (p: AdapterParams) => Promise<AdapterResponse>> = {
  weather: weatherMock,
  'bus-seoul': busMock,
  'subway-seoul': subwayMock,
  'lunch-mock': async (p) => lunchMockData(p),
  meal: async (p) => lunchMockData(p),   // 둘러보기에서는 예시 메뉴
  dday: async (p) => ddayData(p),
  // 사용자 API는 서버가 대신 부른다 (주소 검사·CORS)
  'http-json': async () => fail('키링을 등록하면 불러와요', 3600),
};

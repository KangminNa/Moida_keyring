// 서울 교통 — 앱(카탈로그·고르기 화면)과 서버(어댑터·검색)가 같은 값을 쓰도록 한곳에 둔다.

/** 지하철 호선: value = 설정값·화면 값, id = 서울 실시간 API의 subwayId. 이 순서대로 보여 준다 */
export const SUBWAY_LINES: readonly { value: string; id: string }[] = [
  { value: '1', id: '1001' },
  { value: '2', id: '1002' },
  { value: '3', id: '1003' },
  { value: '4', id: '1004' },
  { value: '5', id: '1005' },
  { value: '6', id: '1006' },
  { value: '7', id: '1007' },
  { value: '8', id: '1008' },
  { value: '9', id: '1009' },
  { value: '경의중앙', id: '1063' },
  { value: '중앙', id: '1061' },
  { value: '수인분당', id: '1075' },
  { value: '신분당', id: '1077' },
  { value: '공항철도', id: '1065' },
  { value: '경춘', id: '1067' },
  { value: '우이신설', id: '1092' },
  { value: '서해', id: '1093' },
  { value: '경강', id: '1081' },
  { value: 'GTX-A', id: '1032' },
];

/** '2' → '2호선', '수인분당' → '수인분당선', '공항철도' → '공항철도' */
export const subwayLineLabel = (value: string) => (/^\d+$/.test(value) ? `${value}호선` : /(선|철도|GTX-A)$/.test(value) ? value : `${value}선`);

/** "강변역" → "강변" (서울 실시간 API는 '역' 없이 받는다) */
export const stripStation = (s: string) => s.trim().replace(/역$/, '');

// ---- 설정 화면 검색(/lookup) 응답 ----

export interface BusStop {
  arsId: string;
  name: string;
  /** 이 정류장 다음 정류장 (같은 이름 정류장이 길 양쪽에 있을 때 방향 구분) */
  nextStop: string;
  /** 서는 노선과 각 노선의 방면(종점 쪽) */
  routes: { route: string; direction: string }[];
}

export interface SubwayLine {
  /** SUBWAY_LINES의 value */
  line: string;
  label: string;
  /** 방면 이름('구의')과 설명('외선 · 성수행') */
  directions: { dir: string; label: string }[];
}

// 기능 정의서 (docs/ARCHITECTURE.md §3).
// WebView는 이 정의서로 설정 화면을 만들고, 실행기(지금은 JS, 앱에서는 네이티브)는 같은 정의서를 실행한다.
// 그래서 정의서에는 코드가 들어가지 않는다. 가공이 필요하면 어댑터가 한다.

import type { TemplateName, TrackKind } from '../protocol';

export type Category = 'transport' | 'daily' | 'notification' | 'custom';

export const CATEGORY_LABEL: Record<Category, string> = {
  transport: '교통',
  daily: '생활',
  notification: '알림',
  custom: '직접 만들기',
};

export interface SettingOption {
  value: string;
  label: string;
}

export interface SettingDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'date' | 'url';
  required?: boolean;
  default?: string;
  placeholder?: string;
  help?: string;
  options?: SettingOption[];
  /** 직접 입력 화면에 보이지 않는 값 (고르기 화면이 채운다: 정류장 이름 등) */
  hidden?: boolean;
}

/**
 * 표시 필드 템플릿.
 *  {{settings.키}} → 사용자 설정값
 *  {{data.경로}}   → 어댑터 응답의 data (점으로 하위 경로: data.current.temp)
 *  {{settings.키}}를 먼저 치환한 뒤 {{data.*}}를 치환하므로, 사용자가 설정값에 {{data.*}}를 넣을 수 있다 (커스텀 API).
 */
export interface DisplayFields {
  label?: string;       // 상태줄
  title?: string;
  value?: string;
  sub?: string;         // 하단줄
  target?: string;      // epoch 초로 해석
  nextTarget?: string;  // epoch 초
  stopsLeft?: string;   // 숫자
  icon?: string;        // 아이콘 코드 숫자 (protocol ICON)
  line?: string;        // 지하철 호선
  nowAt?: string;       // 열차 현재 위치 역
  /**
   * "{{data.rows}}"처럼 배열 하나를 가리키거나, 줄마다 템플릿.
   * 배열 원소가 { name, value, pos } 객체면 LIST 행(이름·값·위치)으로 보낸다.
   */
  rows?: string | string[];
}

export interface FunctionDefinition {
  id: string;
  version: number;
  name: string;
  description: string;
  category: Category;
  /** true면 카탈로그에 보이지만 설치할 수 없음 (네이티브 기능 필요 등) */
  comingSoon?: string;
  /** 위젯을 설치하지 않고 앱의 설정 화면(경로)을 연다. 앱(Android)에서만 열린다 — 예: 스마트폰 알림 */
  opens?: string;
  settings: SettingDef[];
  /**
   * 설정 화면에서 검색해 고르기 (ui/TransitPicker.tsx). 서버 검색이 안 되면 settings로 직접 입력
   *  bus = 정류장 + 노선 하나, bus-multi = 정류장 + 노선 여러 개, subway = 역 + 호선 + 방면,
   *  meal = 식당(학교) 하나 (ui/MealPicker.tsx)
   */
  picker?: 'bus' | 'bus-multi' | 'subway' | 'meal';
  trigger: { type: 'interval' | 'on_notification' | 'manual' };
  /** 없으면 설정값만으로 화면을 만든다 */
  fetch?: { adapter: string; params: Record<string, string> };
  display: {
    template: TemplateName;
    /** TRACK 템플릿: 버스 / 지하철 그림 */
    kind?: TrackKind;
    /** TEXT·BIG 가운데 정렬 */
    align?: 'left' | 'center';
    dwell?: number;
    /** 마지막 갱신 후 이 시간(초)이 지나면 키링이 이 위젯을 건너뜀. 0/없음 = 만료 없음 */
    expireAfter?: number;
    fields: DisplayFields;
  };
}

/** 사용자가 설치한 기능 하나 */
export interface InstalledFunction {
  instanceId: string;
  functionId: string;
  settings: Record<string, string>;
  enabled: boolean;
  /** 키링 위젯 id (0~7) */
  widgetId: number;
  createdAt: number;
}

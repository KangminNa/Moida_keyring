import type { FunctionDefinition } from './types';

// 기본 제공 기능 (Level 1) + 커스텀 (Level 2).
// 지금은 앱에 들어 있지만, 나중에는 서버에서 받아 오는 목록이 된다 (기능 스토어).
// 화면 배치: docs/SCREENS.md

/** 지역 선택값 = "이름|위도,경도" (어댑터가 이름을 그대로 돌려줘 상태줄에 쓴다) */
const CITIES = [
  ['서울', '37.5665,126.9780'],
  ['인천', '37.4563,126.7052'],
  ['수원', '37.2636,127.0286'],
  ['대전', '36.3504,127.3845'],
  ['대구', '35.8714,128.6014'],
  ['부산', '35.1796,129.0756'],
  ['광주', '35.1595,126.8526'],
  ['제주', '33.4996,126.5312'],
].map(([name, coords]) => ({ value: `${name}|${coords}`, label: name }));

/** 서버 어댑터(seoulSubway LINE_ID)와 같은 값 */
const SUBWAY_LINES = [
  '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '경의중앙', '수인분당', '신분당', '공항철도', '경춘', '우이신설', '서해', '경강', 'GTX-A',
].map((n) => ({ value: n, label: /^\d+$/.test(n) ? `${n}호선` : n.endsWith('선') ? n : `${n}선` }));

export const CATALOG: FunctionDefinition[] = [
  {
    id: 'bus-arrival',
    version: 3,
    name: '버스 도착 정보',
    description: '버스가 정류장으로 다가오는 모습과 남은 시간을 보여 줍니다. (서울 버스 실시간)',
    category: 'transport',
    picker: 'bus',
    settings: [
      { key: 'stopName', label: '정류장', type: 'text', hidden: true },
      { key: 'arsId', label: '정류소 번호', type: 'text', required: true, placeholder: '02119', help: '정류장 표지판에 적힌 5자리 번호 (서울)' },
      { key: 'route', label: '버스 번호', type: 'text', required: true, placeholder: '3412' },
    ],
    trigger: { type: 'interval' },
    // 서버 어댑터 (서울 버스 API·캐시). 서버 없이 둘러볼 때는 앱 안 가짜 데이터(bus-mock)
    fetch: { adapter: 'bus-seoul', params: { arsId: '{{settings.arsId}}', route: '{{settings.route}}' } },
    display: {
      template: 'track',
      kind: 'bus',
      dwell: 6,
      expireAfter: 900,
      fields: {
        label: '버스 {{data.route}}',
        target: '{{data.arrival_at}}',
        nextTarget: '{{data.next_arrival_at}}',
        stopsLeft: '{{data.stops_left}}',
        sub: '{{data.station_name}}',
      },
    },
  },
  {
    id: 'bus-list',
    version: 3,
    name: '버스 여러 노선',
    description: '한 정류장의 여러 노선을 한 화면에서 비교합니다. (서울 버스 실시간)',
    category: 'transport',
    picker: 'bus-multi',
    settings: [
      { key: 'stopName', label: '정류장', type: 'text', hidden: true },
      { key: 'arsId', label: '정류소 번호', type: 'text', required: true, placeholder: '02119', help: '정류장 표지판에 적힌 5자리 번호 (서울)' },
      { key: 'routes', label: '버스 번호들', type: 'text', required: true, placeholder: '3412, 320, 2016', help: '쉼표로 구분, 3개까지 표시' },
    ],
    trigger: { type: 'interval' },
    fetch: { adapter: 'bus-seoul', params: { arsId: '{{settings.arsId}}', route: '{{settings.routes}}' } },
    display: {
      template: 'list',
      dwell: 6,
      expireAfter: 900,
      fields: { label: '{{data.station_name}}', rows: '{{data.rows}}' },
    },
  },
  {
    id: 'subway-arrival',
    version: 3,
    name: '지하철 도착 정보',
    description: '열차가 내 역으로 들어오는 모습과 남은 시간을 보여 줍니다. (서울 지하철 실시간)',
    category: 'transport',
    picker: 'subway',
    settings: [
      { key: 'line', label: '호선', type: 'select', required: true, default: '2', options: SUBWAY_LINES },
      { key: 'station', label: '역', type: 'text', required: true, placeholder: '강변' },
      { key: 'dir', label: '방면', type: 'text', required: true, placeholder: '잠실', help: '다음 역 또는 종착역 이름 (예: 2호선 강변 → 잠실 / 성수)' },
    ],
    trigger: { type: 'interval' },
    fetch: {
      adapter: 'subway-seoul',
      params: { line: '{{settings.line}}', station: '{{settings.station}}', dir: '{{settings.dir}}' },
    },
    display: {
      template: 'track',
      kind: 'subway',
      dwell: 6,
      expireAfter: 900,
      fields: {
        label: '{{data.station}} · {{data.dir}} 방면',
        line: '{{data.line}}',
        target: '{{data.arrival_at}}',
        nextTarget: '{{data.next_arrival_at}}',
        stopsLeft: '{{data.stations_left}}',
        nowAt: '{{data.now_at}}',
        sub: '{{data.station}}',
      },
    },
  },
  {
    id: 'weather',
    version: 2,
    name: '날씨',
    description: '현재 기온, 날씨, 최고·최저 기온을 보여 줍니다. (Open-Meteo 실제 데이터)',
    category: 'daily',
    settings: [{ key: 'city', label: '지역', type: 'select', required: true, default: CITIES[0].value, options: CITIES }],
    trigger: { type: 'interval' },
    fetch: { adapter: 'weather', params: { loc: '{{settings.city}}' } },
    display: {
      template: 'big',
      dwell: 5,
      expireAfter: 7200,
      fields: {
        label: '날씨 · {{data.place}}',
        value: '{{data.temp}}°',
        icon: '{{data.icon}}',
        sub: '{{data.condition}} · {{data.hi}}° / {{data.lo}}°',
      },
    },
  },
  {
    id: 'lunch',
    version: 2,
    name: '점심 메뉴',
    description: '오늘의 점심 메뉴를 보여 줍니다. (지금은 가짜 데이터)',
    category: 'daily',
    settings: [{ key: 'place', label: '식당 이름', type: 'text', default: '구내식당' }],
    trigger: { type: 'interval' },
    fetch: { adapter: 'lunch-mock', params: { place: '{{settings.place}}' } },
    display: {
      template: 'text',
      dwell: 5,
      fields: { label: '점심 · {{data.place}}', title: '{{data.menu}}', value: '{{data.sides}}', sub: '{{data.hours}}' },
    },
  },
  {
    id: 'dday',
    version: 2,
    name: '디데이',
    description: '기념일까지 남은 날을 보여 줍니다. 자정이 지나면 키링이 스스로 바꿉니다.',
    category: 'daily',
    settings: [
      { key: 'title', label: '이름', type: 'text', required: true, placeholder: '여자친구 생일' },
      { key: 'date', label: '날짜', type: 'date', required: true },
    ],
    trigger: { type: 'interval' },
    fetch: { adapter: 'dday', params: { date: '{{settings.date}}' } },
    display: {
      template: 'dday',
      dwell: 4,
      fields: { label: '디데이', target: '{{data.target_at}}', title: '{{settings.title}}', sub: '{{data.date_label}}' },
    },
  },
  {
    id: 'notification',
    version: 1,
    name: '스마트폰 알림',
    description: '카카오톡 등 앱 알림을 키링에 띄웁니다.',
    category: 'notification',
    comingSoon: '네이티브 앱 필요 (Android 알림 수집 / iOS는 키링이 ANCS로 직접 수신)',
    settings: [],
    trigger: { type: 'on_notification' },
    display: { template: 'text', fields: {} },
  },
  {
    id: 'custom-text',
    version: 2,
    name: '내 문구',
    description: '원하는 문구를 그대로 띄웁니다.',
    category: 'custom',
    settings: [
      { key: 'title', label: '첫 줄', type: 'text', required: true, placeholder: '오늘도 힘내자!' },
      { key: 'value', label: '둘째 줄', type: 'text', placeholder: '퇴근까지 화이팅' },
    ],
    trigger: { type: 'manual' },
    display: {
      template: 'text',
      align: 'center',
      dwell: 4,
      fields: { label: '내 문구', title: '{{settings.title}}', value: '{{settings.value}}' },
    },
  },
  {
    id: 'custom-api',
    version: 2,
    name: 'API 연결',
    description: 'JSON을 돌려주는 API를 연결하고 표시할 값을 고릅니다.',
    category: 'custom',
    settings: [
      { key: 'url', label: 'API 주소', type: 'url', required: true, placeholder: 'https://example.com/api/status' },
      { key: 'title', label: '이름 (상태줄)', type: 'text', required: true, placeholder: '서버 상태' },
      {
        key: 'value',
        label: '큰 글자',
        type: 'text',
        required: true,
        placeholder: '{{data.status}}',
        help: '응답 JSON의 값은 {{data.키}}로 넣습니다. 예: {{data.temperature}}℃',
      },
      { key: 'detail', label: '작은 글자', type: 'text', placeholder: '응답 {{data.latency}}ms' },
      {
        key: 'interval',
        label: '갱신 주기',
        type: 'select',
        default: '300',
        options: [
          { value: '60', label: '1분' },
          { value: '300', label: '5분' },
          { value: '1800', label: '30분' },
          { value: '3600', label: '1시간' },
        ],
      },
    ],
    trigger: { type: 'interval' },
    fetch: { adapter: 'http-json', params: { url: '{{settings.url}}', interval: '{{settings.interval}}' } },
    display: {
      template: 'text',
      dwell: 5,
      fields: { label: '{{settings.title}}', title: '{{settings.value}}', value: '{{settings.detail}}' },
    },
  },
];

export const findDefinition = (id: string) => CATALOG.find((d) => d.id === id);

// 앱 아이콘 (24×24, 선 2px). 기능 아이콘은 기능 id로 고른다 (FunctionIcon).

const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9 5l7 7-7 7',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z M10 20.5a2 2 0 0 0 4 0',
  gear: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z M19.4 13.5l1.6 1.2-1.8 3.1-1.9-.7a7.6 7.6 0 0 1-2 1.2L15 20.3h-3.6l-.3-2a7.6 7.6 0 0 1-2-1.2l-1.9.7-1.8-3.1 1.6-1.2a7.7 7.7 0 0 1 0-2.4L5.4 9.9 7.2 6.8l1.9.7a7.6 7.6 0 0 1 2-1.2l.3-2H15l.3 2a7.6 7.6 0 0 1 2 1.2l1.9-.7 1.8 3.1-1.6 1.2a7.7 7.7 0 0 1 0 2.4Z',
  plus: 'M12 5v14 M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z M20 20l-4-4',
  bus: 'M6 17V6.5A2.5 2.5 0 0 1 8.5 4h7A2.5 2.5 0 0 1 18 6.5V17 M6 12h12 M6 17h12v1.5a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1V17 M9 17v1.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V17 M9 14.5h.01 M15 14.5h.01',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  subway: 'M7 4h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2Z M5 11h14 M9 14.5h.01 M15 14.5h.01 M8 18l-2 3 M16 18l2 3',
  weather: 'M9 5V3 M4.2 7.2 2.8 5.8 M14.8 5.8l-1.4 1.4 M3 12H1 M7.5 12.4A4 4 0 1 1 13 7.6 M8 20h9a3.5 3.5 0 1 0-.7-6.9A5 5 0 0 0 7 14a3 3 0 0 0 1 6Z',
  lunch: 'M3 12h18 M4 12a8 8 0 0 0 16 0 M8 8c0-2 2-2 2-4 M12 8c0-2 2-2 2-4',
  calendar: 'M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z M4 10h16 M8 3.5v4 M16 3.5v4 M12 13.5v3.5',
  message: 'M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z M8 9.5h8 M8 12.5h5',
  text: 'M5 6V5h14v1 M12 5v14 M9.5 19h5',
  code: 'M8.5 8 4.5 12l4 4 M15.5 8l4 4-4 4 M13.5 6l-3 12',
  mail: 'M4 6h16v12H4z M4 7l8 6 8-6',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 11v5 M12 8h.01',
  logout: 'M15 5h3a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-3 M10 8l-4 4 4 4 M6 12h10',
  key: 'M14.5 13a4.5 4.5 0 1 0-4-6.6 4.5 4.5 0 0 0 4 6.6Z M11 12 4 19l2 2 M6.5 16.5l2 2',
};

export function Icon({ name, size = 24, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className ?? ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name] ?? PATHS.info} />
    </svg>
  );
}

const FUNCTION_ICON: Record<string, string> = {
  'bus-arrival': 'bus',
  'bus-list': 'list',
  'subway-arrival': 'subway',
  weather: 'weather',
  lunch: 'lunch',
  dday: 'calendar',
  notification: 'message',
  'custom-text': 'text',
  'custom-api': 'code',
};

/** 기능 아이콘: 연한 강조색 사각형 안에 */
export function FunctionIcon({ functionId }: { functionId: string }) {
  return (
    <span className="fn-icon">
      <Icon name={FUNCTION_ICON[functionId] ?? 'info'} size={22} />
    </span>
  );
}

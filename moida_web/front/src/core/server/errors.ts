import { ApiError } from './api';

/** 서버 오류 코드 → 사용자에게 보여 줄 말 */
const MESSAGES: Record<string, string> = {
  NETWORK: '서버에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.',
  TOO_MANY_REQUESTS: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  TERMS_REQUIRED: '약관이 바뀌었습니다. 다시 동의해 주세요.',
  KEYRING_SUSPENDED: '이용이 정지된 키링입니다. 고객센터에 문의해 주세요.',
  SESSION_REPLACED: '다른 기기에서 이 키링을 등록했습니다.',
  SESSION_REVOKED: '연결이 끊겼습니다. 키링을 다시 등록해 주세요.',
  SESSION_EXPIRED: '오래 사용하지 않아 연결이 끝났습니다. 키링을 다시 등록해 주세요.',
  RESEND_TOO_SOON: '조금 뒤에 다시 보내 주세요.',
  DAILY_LIMIT: '오늘은 더 보낼 수 없습니다. 내일 다시 시도해 주세요.',
  MAIL_FAILED: '메일을 보내지 못했습니다. 주소를 확인하고 다시 시도해 주세요.',
  NO_CODE: '인증 코드를 먼저 받아 주세요.',
  CODE_EXPIRED: '인증 코드가 만료되었습니다. 다시 받아 주세요.',
  CODE_MISMATCH: '인증 코드가 맞지 않습니다.',
  TOO_MANY_ATTEMPTS: '여러 번 틀렸습니다. 인증 코드를 다시 받아 주세요.',
  EMAIL_REQUIRED: '문의하려면 이메일 인증이 필요합니다.',
  BAD_CATEGORY: '문의 종류를 다시 골라 주세요.',
  PAYLOAD_TOO_LARGE: '내용이 너무 깁니다.',
  BAD_REQUEST: '입력한 내용을 확인해 주세요.',
  QUOTA_EXCEEDED: '오늘 조회 한도를 다 썼습니다. 내일 다시 갱신됩니다.',
  ROUTE_NOT_AT_STOP: '이 정류장에 그 버스 번호가 없습니다.',
  STOP_NOT_FOUND: '정류소 번호를 찾을 수 없습니다.',
  STATION_NOT_FOUND: '역 이름을 찾을 수 없습니다.',
  DIRECTION_NOT_FOUND: '그 방면으로 가는 열차가 없습니다. 방면을 확인해 주세요.',
  LINE_NOT_AT_STATION: '이 역에 그 호선이 없습니다.',
  ADAPTER_DISABLED: '지금은 이 기능을 쓸 수 없습니다.',
};

/** 어댑터 오류 코드("MISSING_KEY:..." 처럼 뒤에 설명이 붙기도 함) → 사용자 문구 */
export function codeMessage(code: string): string {
  const head = code.split(':')[0];
  if (head === 'MISSING_KEY' || head.startsWith('UPSTREAM')) return '데이터를 가져오지 못했습니다. 잠시 후 다시 시도합니다.';
  return MESSAGES[head] ?? code;
}

/**
 * 화면에 보여 줄 오류 문구. 순서: 상황별 문구 → 서버가 준 message → 코드별 문구(MESSAGES) → 코드 그대로.
 * 서버 오류 응답은 { error: 'CODE', message?: '한국어' } (docs/CONVENTIONS.md)
 */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const head = e.code.split(':')[0];
    if (head === 'CODE_MISMATCH' && typeof e.data.attemptsLeft === 'number') return `${MESSAGES.CODE_MISMATCH} (남은 횟수 ${e.data.attemptsLeft})`;
    if (head === 'RESEND_TOO_SOON' && typeof e.data.retryAfter === 'number') return `${e.data.retryAfter}초 뒤에 다시 보낼 수 있습니다.`;
    if (typeof e.data.message === 'string' && e.data.message) return e.data.message;
    return MESSAGES[head] ?? `문제가 생겼습니다 (${e.code})`;
  }
  return e instanceof Error ? e.message : String(e);
}

/** 오류 코드 확인. "MISSING_KEY:DATA_GO_KR_KEY"처럼 뒤에 설명이 붙은 코드도 앞부분으로 맞춘다 */
export const isCode = (e: unknown, code: string) => e instanceof ApiError && e.code.split(':')[0] === code;

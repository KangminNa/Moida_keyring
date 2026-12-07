// 시간 상수와 한국 시간(KST) 계산. 서버는 UTC로 돌아도 하루 한도·정리 작업·광고 금지 시간은 한국 시간 기준이다.

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

const KST_OFFSET_MS = 9 * HOUR_MS;

/** 한국 시간을 UTC 필드로 읽는 Date (getUTCHours() = 한국 시각) */
export const kstNow = (ms = Date.now()) => new Date(ms + KST_OFFSET_MS);

/** 한국 날짜 'YYYY-MM-DD' (하루 한도의 기준) */
export const kstDay = (ms = Date.now()) => kstNow(ms).toISOString().slice(0, 10);

/** 한국 시각 0~23 */
export const kstHour = (d = new Date()) => kstNow(d.getTime()).getUTCHours();

/** 한국 자정까지 남은 초 (최소 60) */
export const secondsToKstMidnight = (ms = Date.now()) => Math.max(60, Math.ceil((DAY_MS - ((ms + KST_OFFSET_MS) % DAY_MS)) / 1000));

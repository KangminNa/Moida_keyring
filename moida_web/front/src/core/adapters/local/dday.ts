import { fail, nowSec, type AdapterParams, type AdapterResponse } from '../types';

/**
 * 디데이 목표일. 외부 호출 없이 계산만 한다.
 * 남은 날 수는 키링이 자정마다 스스로 계산하므로 목표일 0시(현지)만 넘긴다.
 */
export async function dday(p: AdapterParams): Promise<AdapterResponse> {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.date ?? '');
  if (!m) return fail('BAD_PARAMS', 3600);
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));   // 현지 0시
  return {
    ok: true,
    fetched_at: nowSec(),
    ttl: 86400,
    data: {
      target_at: Math.floor(target.getTime() / 1000),
      date_label: `${Number(m[2])}.${Number(m[3])}`,
    },
  };
}

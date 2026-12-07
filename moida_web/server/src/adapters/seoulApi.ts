// 서울 버스(공공데이터포털)·지하철(서울 열린데이터광장) API 공통: 주소, 응답 껍데기 해석, 오류 코드.
// 도착 정보 어댑터(seoulBus·seoulSubway)와 설정 화면 검색(lookup/transit)이 함께 쓴다.

import { XMLParser } from 'fast-xml-parser';

export const SEOUL_BUS_BASE = 'http://ws.bus.go.kr/api/rest/stationinfo';
export const SEOUL_SUBWAY_BASE = 'http://swopenapi.seoul.go.kr/api/subway';
/** 바깥 API 한 번에 기다리는 시간 */
export const UPSTREAM_TIMEOUT_MS = 5000;

export const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** 껍데기 해석 결과. empty = 정상이지만 결과 없음 (없는 정류장·역, 심야 등). ttl = 오류를 캐시할 시간(초) */
export type Envelope<T> = { ok: true; empty: boolean; items: T[] } | { ok: false; error: string; ttl: number };

const xml = new XMLParser({ parseTagValue: false, ignoreAttributes: true, trimValues: true });

/** 서울 버스 XML. 공공데이터포털 게이트웨이 오류(키 미등록·한도 초과)는 다른 형식으로 온다 */
export function parseBusEnvelope<T>(text: string): Envelope<T> {
  let doc: {
    ServiceResult?: { msgHeader?: { headerCd?: string; headerMsg?: string }; msgBody?: { itemList?: T | T[] } };
    OpenAPI_ServiceResponse?: { cmmMsgHeader?: { returnReasonCode?: string; returnAuthMsg?: string; errMsg?: string } };
  };
  try {
    doc = xml.parse(text);
  } catch {
    return { ok: false, error: 'UPSTREAM_BAD_RESPONSE', ttl: 60 };
  }
  const gw = doc.OpenAPI_ServiceResponse?.cmmMsgHeader;
  if (gw) return { ok: false, error: `AUTH_${gw.returnReasonCode ?? 'ERROR'}:${gw.returnAuthMsg ?? gw.errMsg ?? ''}`.slice(0, 120), ttl: 600 };
  if (!doc.ServiceResult) return { ok: false, error: 'UPSTREAM_BAD_RESPONSE', ttl: 60 };
  const header = doc.ServiceResult.msgHeader;
  const code = String(header?.headerCd ?? '');
  // 0 = 정상, 4 = 결과 없음. 그 밖(인증 실패, 한도 초과 등)은 오류
  if (code !== '0' && code !== '4') return { ok: false, error: `UPSTREAM_${code || 'ERROR'}:${header?.headerMsg ?? ''}`.slice(0, 120), ttl: 300 };
  const items = asArray(doc.ServiceResult.msgBody?.itemList);
  return { ok: true, empty: code === '4' || items.length === 0, items };
}

/** 서울 지하철 실시간 JSON. INFO-200 = 그런 역이 없거나 지금 다니는 열차가 없음 */
export function parseSubwayEnvelope<T>(body: unknown): Envelope<T> {
  const j = body as { errorMessage?: { code?: string; message?: string }; code?: string; message?: string; realtimeArrivalList?: T[] } | null;
  if (!j || typeof j !== 'object') return { ok: false, error: 'UPSTREAM_BAD_RESPONSE', ttl: 60 };
  const code = j.errorMessage?.code ?? j.code ?? '';
  const message = j.errorMessage?.message ?? j.message ?? '';
  if (code === 'INFO-200') return { ok: true, empty: true, items: [] };
  if (code && code !== 'INFO-000') return { ok: false, error: `UPSTREAM_${code}:${message}`.slice(0, 120), ttl: 300 };
  const items = j.realtimeArrivalList ?? [];
  return { ok: true, empty: items.length === 0, items };
}

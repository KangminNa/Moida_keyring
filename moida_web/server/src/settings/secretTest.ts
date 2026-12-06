// API 키 연결 테스트 (관리자 화면 > API 키 > 연결 테스트)
// 키마다 실제 API를 한 번 가볍게 불러 "키가 받아들여지는지"만 본다.
// 결과가 "그런 정류장/역 없음"이어도 키 자체는 정상으로 본다 (인증은 통과했다는 뜻).

import { createTransport } from 'nodemailer';
import { seoulBus } from '../adapters/seoulBus';
import { seoulSubway } from '../adapters/seoulSubway';
import type { ConfigReader } from './configs';
import type { SecretName } from './secrets';
import { validateServiceAccount } from '../push/service';

export interface TestResult {
  ok: boolean;
  message: string;
}

const TIMEOUT = 8000;

export async function testSecret(name: SecretName, value: string, configs: ConfigReader): Promise<TestResult> {
  if (!value) return { ok: false, message: '값이 없습니다.' };
  try {
    switch (name) {
      case 'DATA_GO_KR_KEY': {
        // 아무 정류소 번호로 불러 본다: 인증 오류만 아니면 키는 정상
        const r = await seoulBus.load({ arsId: '01001' }, { secrets: { DATA_GO_KR_KEY: value } });
        if (r.ok || r.error === 'STOP_NOT_FOUND') return { ok: true, message: '정상: 서울 버스 API가 키를 받아들였습니다.' };
        return { ok: false, message: explain(r.error) };
      }
      case 'SEOUL_OPEN_DATA_KEY': {
        const r = await seoulSubway.load({ station: '서울' }, { secrets: { SEOUL_OPEN_DATA_KEY: value } });
        if (r.ok || r.error === 'STATION_NOT_FOUND') return { ok: true, message: '정상: 서울 실시간 지하철 API가 키를 받아들였습니다.' };
        return { ok: false, message: explain(r.error) };
      }
      case 'KAKAO_REST_KEY': {
        const res = await fetch('https://dapi.kakao.com/v2/local/search/keyword.json?query=%EC%84%9C%EC%9A%B8%EC%97%AD&size=1', {
          headers: { Authorization: `KakaoAK ${value.trim()}` },
          signal: AbortSignal.timeout(TIMEOUT),
        });
        if (res.ok) return { ok: true, message: '정상: 카카오 로컬 API가 키를 받아들였습니다.' };
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        return { ok: false, message: `카카오 응답 ${res.status}: ${body.message ?? '키를 확인하세요 (REST API 키인지, 로컬 API가 켜져 있는지)'}` };
      }
      case 'SMTP_PASS': {
        const smtp = await configs.get('mail.smtp');
        if (!smtp.host) return { ok: false, message: '먼저 [메일] 탭에서 SMTP 서버를 설정하세요.' };
        const t = createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          auth: smtp.user ? { user: smtp.user, pass: value } : undefined,
          connectionTimeout: TIMEOUT,
          greetingTimeout: TIMEOUT,
        });
        await t.verify();
        return { ok: true, message: `정상: ${smtp.host}:${smtp.port}에 로그인했습니다. (실제 발송은 [메일] 탭의 테스트 메일로 확인)` };
      }
      case 'FCM_SERVICE_ACCOUNT': {
        // 구글 인증 + 발송 권한까지 확인 (실제로 보내지는 않음)
        const project = await validateServiceAccount(value);
        return { ok: true, message: `정상: Firebase 프로젝트 "${project}"에 보낼 수 있습니다. (실제 수신은 [푸시] 탭의 테스트 푸시로 확인)` };
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: msg.includes('timeout') || msg.includes('aborted') ? '응답이 없습니다 (시간 초과). 주소·방화벽을 확인하세요.' : msg.slice(0, 200) };
  }
  return { ok: false, message: '테스트할 수 없는 항목입니다.' };
}

function explain(code: string | undefined): string {
  const c = code ?? '';
  if (c.startsWith('AUTH_30') || c.includes('NOT_REGISTERED')) return '등록되지 않은 키입니다. 공공데이터포털에서 "서울특별시_정류소정보조회 서비스" 활용 신청이 승인됐는지 확인하세요 (승인 후 반영까지 1시간쯤 걸릴 수 있음).';
  if (c.startsWith('AUTH_22') || c.includes('LIMITED')) return '오늘 호출 한도를 넘었습니다.';
  if (c.startsWith('AUTH_')) return `공공데이터포털 인증 오류: ${c}`;
  if (c.includes('INFO-100')) return '인증키가 유효하지 않습니다. 열린데이터광장의 "실시간 지하철 인증키"인지 확인하세요 (일반 인증키와 다름).';
  if (c.includes('ERROR-337')) return '오늘 호출 한도를 넘었습니다.';
  if (c.startsWith('UPSTREAM_HTTP')) return `API 서버 응답 오류 (${c})`;
  return c || '알 수 없는 오류';
}

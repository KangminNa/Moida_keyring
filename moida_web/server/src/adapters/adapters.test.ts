import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeServiceKey, parseKst } from './types';
import { parseArrmsg, parseStationXml, seoulBus, selectBus } from './seoulBus';
import { parseArrivalJson, selectSubway, seoulSubway, stationsLeftFromOrdkey } from './seoulSubway';
import { createApp } from '../app';
import { configDefault, type ConfigKey, type ConfigReader, type ConfigValue } from '../settings/configs';
import type { SecretReader } from '../settings/secrets';
import { testSecret } from '../settings/secretTest';

const NOW = 1_765_000_000;

afterEach(() => vi.unstubAllGlobals());

// 서울 버스 getStationByUid 응답 예시 (공개 문서 형식, 필드 일부)
const BUS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ServiceResult>
  <comMsgHeader/>
  <msgHeader><headerCd>0</headerCd><headerMsg>정상적으로 처리되었습니다.</headerMsg><itemCount>0</itemCount></msgHeader>
  <msgBody>
    <itemList><arsId>02119</arsId><stNm>우리집앞</stNm><rtNm>3412</rtNm><arrmsg1>3분12초후[2번째 전]</arrmsg1><arrmsg2>13분50초후[8번째 전]</arrmsg2></itemList>
    <itemList><arsId>02119</arsId><stNm>우리집앞</stNm><rtNm>320</rtNm><arrmsg1>곧 도착</arrmsg1><arrmsg2>9분후[5번째 전]</arrmsg2></itemList>
    <itemList><arsId>02119</arsId><stNm>우리집앞</stNm><rtNm>N13</rtNm><arrmsg1>운행종료</arrmsg1><arrmsg2>운행종료</arrmsg2></itemList>
  </msgBody>
</ServiceResult>`;

// 서울 실시간 지하철 realtimeStationArrival 응답 예시
const SUBWAY_JSON = {
  errorMessage: { status: 200, code: 'INFO-000', message: '정상 처리되었습니다.', total: 3 },
  realtimeArrivalList: [
    { subwayId: '1002', updnLine: '내선', trainLineNm: '잠실행 - 잠실나루방면', statnNm: '강변', bstatnNm: '잠실', barvlDt: '180', arvlMsg2: '[2]번째 전역 (건대입구)', arvlMsg3: '건대입구', arvlCd: '99', recptnDt: '2025-12-06 14:46:40', ordkey: '11002잠실0' },
    { subwayId: '1002', updnLine: '내선', trainLineNm: '성수행 - 잠실나루방면', statnNm: '강변', bstatnNm: '성수', barvlDt: '0', arvlMsg2: '[5]번째 전역 (왕십리)', arvlMsg3: '왕십리', arvlCd: '99', recptnDt: '2025-12-06 14:46:40', ordkey: '12005성수0' },
    { subwayId: '1002', updnLine: '외선', trainLineNm: '성수행 - 구의방면', statnNm: '강변', bstatnNm: '성수', barvlDt: '60', arvlMsg2: '전역 출발', arvlMsg3: '잠실나루', arvlCd: '3', recptnDt: '2025-12-06 14:46:40', ordkey: '01001성수0' },
  ],
};
const RECV = parseKst('2025-12-06 14:46:40')!;

describe('helpers', () => {
  it('accepts both Encoding and Decoding service keys', () => {
    expect(normalizeServiceKey('abc%2Bdef%3D%3D')).toBe('abc+def==');
    expect(normalizeServiceKey('abc+def==')).toBe('abc+def==');
  });
  it('parses KST timestamps', () => {
    expect(parseKst('2025-12-06 00:00:00')).toBe(Date.UTC(2025, 11, 5, 15) / 1000);
    expect(parseKst('2025-12-06 14:46:40.0')).toBe(RECV);
    expect(parseKst('garbage')).toBeNull();
  });
});

describe('seoul bus', () => {
  it('parses arrival messages', () => {
    expect(parseArrmsg('3분12초후[2번째 전]')).toEqual({ sec: 192, stops: 2, status: 'running' });
    expect(parseArrmsg('12분후[6번째 전]')).toEqual({ sec: 720, stops: 6, status: 'running' });
    expect(parseArrmsg('45초후[1번째 전]')).toEqual({ sec: 45, stops: 1, status: 'running' });
    expect(parseArrmsg('곧 도착')).toEqual({ sec: 30, stops: 0, status: 'soon' });
    expect(parseArrmsg('운행종료').status).toBe('ended');
    expect(parseArrmsg('출발대기').status).toBe('waiting');
    expect(parseArrmsg('').status).toBe('unknown');
  });

  it('turns the station XML into per-route data and picks the user routes', () => {
    const raw = parseStationXml(BUS_XML, NOW);
    expect(raw.ok).toBe(true);
    expect(raw.ttl).toBe(15);   // 320번이 곧 도착
    const one = selectBus(raw, { arsId: '02119', route: '3412' }, NOW);
    expect(one.data).toMatchObject({ station_name: '우리집앞', route: '3412', arrival_at: NOW + 192, next_arrival_at: NOW + 830, stops_left: 2 });
    const list = selectBus(raw, { arsId: '02119', route: '3412, 320, N13' }, NOW);
    expect((list.data!.rows as { name: string; value: string }[]).map((r) => [r.name, r.value])).toEqual([['3412', '4분'], ['320', '곧 도착'], ['N13', '운행종료']]);
    expect(selectBus(raw, { route: '9999' }, NOW)).toMatchObject({ ok: false, error: 'ROUTE_NOT_AT_STOP', data: { available: ['3412', '320', 'N13'] } });
  });

  it('keeps leading zeros of the stop number and reports API errors', () => {
    expect(parseStationXml(BUS_XML, NOW).data!.ars_id).toBe('02119');
    const bad = '<ServiceResult><msgHeader><headerCd>7</headerCd><headerMsg>인증 실패</headerMsg></msgHeader></ServiceResult>';
    expect(parseStationXml(bad, NOW)).toMatchObject({ ok: false, error: 'UPSTREAM_7:인증 실패' });
    expect(parseStationXml('<ServiceResult><msgHeader><headerCd>4</headerCd></msgHeader></ServiceResult>', NOW).error).toBe('STOP_NOT_FOUND');
  });

  it('calls the API with the stop number and the decoded key', async () => {
    let called = '';
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      called = url;
      return new Response(BUS_XML, { status: 200 });
    }));
    const res = await seoulBus.load({ arsId: '02-119' }, { secrets: { DATA_GO_KR_KEY: 'k%2B1' } });
    expect(res.ok).toBe(true);
    const u = new URL(called);
    expect(u.searchParams.get('arsId')).toBe('02119');
    expect(u.searchParams.get('serviceKey')).toBe('k+1');
    expect(await seoulBus.load({ arsId: '12' }, { secrets: {} })).toMatchObject({ ok: false });
  });
});

describe('seoul subway', () => {
  it('reads stations left from ordkey', () => {
    expect(stationsLeftFromOrdkey('11002잠실0')).toBe(2);
    expect(stationsLeftFromOrdkey(undefined)).toBeNull();
  });

  it('picks the train for the line and direction, estimating when arrival seconds are missing', () => {
    const raw = parseArrivalJson(SUBWAY_JSON, RECV + 10);
    expect(raw.ok).toBe(true);
    const jamsil = selectSubway(raw, { line: '2', station: '강변', dir: '잠실' });
    expect(jamsil.data).toMatchObject({ line: '2', station: '강변', dir: '잠실', arrival_at: RECV + 180, stations_left: 2, now_at: '건대입구' });
    // 잠실나루방면 두 대: 180초(잠실행), 추정 5역×120초(성수행)
    expect(jamsil.data!.next_arrival_at).toBeNull();
    const naru = selectSubway(raw, { line: '2', station: '강변', dir: '잠실나루' });
    expect(naru.data).toMatchObject({ arrival_at: RECV + 180, next_arrival_at: RECV + 600 });
    const guui = selectSubway(raw, { line: '2', station: '강변', dir: '구의' });
    expect(guui.data).toMatchObject({ arrival_at: RECV + 60, stations_left: 1, now_at: '잠실나루' });
    expect(selectSubway(raw, { line: '2', dir: '인천' })).toMatchObject({ ok: false, error: 'DIRECTION_NOT_FOUND' });
    expect(selectSubway(raw, { line: '7', dir: '잠실' })).toMatchObject({ ok: false, error: 'LINE_NOT_AT_STATION' });
  });

  it('maps API error codes', () => {
    expect(parseArrivalJson({ status: 500, code: 'INFO-200', message: '해당하는 데이터가 없습니다.' }, NOW).error).toBe('STATION_NOT_FOUND');
    expect(parseArrivalJson({ errorMessage: { code: 'ERROR-337', message: '일일 호출 한도 초과' } }, NOW).error).toBe('UPSTREAM_ERROR-337:일일 호출 한도 초과');
  });

  it('strips 역 from the station name and shares the cache per station', async () => {
    expect(seoulSubway.cacheKey({ station: '강변역', line: '2', dir: '잠실' })).toBe(seoulSubway.cacheKey({ station: '강변', line: '2', dir: '성수' }));
    let called = '';
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      called = url;
      return Response.json(SUBWAY_JSON);
    }));
    await seoulSubway.load({ station: '강변역' }, { secrets: { SEOUL_OPEN_DATA_KEY: 'KEY' } });
    expect(decodeURIComponent(called)).toContain('/KEY/json/realtimeStationArrival/0/30/강변');
  });
});

describe('adapter route', () => {
  const secrets: SecretReader = { get: async () => '' };
  const configs = (over: Partial<{ [K in ConfigKey]: ConfigValue<K> }> = {}): ConfigReader => ({
    get: async (k) => (over[k] ?? configDefault(k)) as never,
  });

  it('requires app login and enforces the daily quota per keyring', async () => {
    const app = createApp({
      corsOrigins: [],
      secrets,
      configs: configs({ limits: { ...configDefault('limits'), adapterCallsPerKeyringPerDay: 2 }, adapters: { 'bus-seoul': { enabled: true, source: 'mock', ttlOverride: null } } }),
      authenticate: async (c) =>
        c.req.header('authorization') === 'Bearer good' ? { ok: true, keyringId: 'k1' } : { ok: false, status: 401, error: c.req.header('authorization') ? 'TOKEN_INVALID' : 'NO_TOKEN' },
    });
    expect((await app.request('/adapters/bus-seoul?arsId=02119&route=3412')).status).toBe(401);
    const auth = { headers: { authorization: 'Bearer good' } };
    const r1 = await app.request('/adapters/bus-seoul?arsId=02119&route=3412', auth);
    expect(r1.status).toBe(200);
    expect((await r1.json() as any).data.route).toBe('3412');   // 가짜 데이터 (키 없이)
    expect((await app.request('/adapters/bus-seoul?arsId=02119&route=3412', auth)).status).toBe(200);
    const r3 = await app.request('/adapters/bus-seoul?arsId=02119&route=3412', auth);
    expect(r3.status).toBe(429);
    expect((await r3.json() as any).error).toBe('QUOTA_EXCEEDED');
  });

  it('asks for the key when source is live and no key is set', async () => {
    const app = createApp({ corsOrigins: [], secrets, configs: configs() });
    const res = await app.request('/adapters/subway-seoul?station=강변&line=2&dir=잠실');
    expect(res.status).toBe(503);
    expect((await res.json() as any).error).toBe('MISSING_KEY:SEOUL_OPEN_DATA_KEY');
  });
});

describe('API key test', () => {
  const configs: ConfigReader = { get: async (k) => configDefault(k) as never };
  const GATEWAY_ERR = `<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`;

  it('recognises an unregistered data.go.kr key', async () => {
    expect(parseStationXml(GATEWAY_ERR, NOW)).toMatchObject({ ok: false, error: 'AUTH_30:SERVICE_KEY_IS_NOT_REGISTERED_ERROR' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(GATEWAY_ERR)));
    const r = await testSecret('DATA_GO_KR_KEY', 'bad', configs);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('등록되지 않은 키');
  });

  it('treats "stop not found" as a working key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<ServiceResult><msgHeader><headerCd>4</headerCd></msgHeader></ServiceResult>')));
    expect((await testSecret('DATA_GO_KR_KEY', 'good', configs)).ok).toBe(true);
  });

  it('checks the subway and kakao keys', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ errorMessage: { code: 'INFO-100', message: '인증키가 유효하지 않습니다.' } })));
    expect((await testSecret('SEOUL_OPEN_DATA_KEY', 'bad', configs)).message).toContain('실시간 지하철 인증키');
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'KakaoAK good' ? Response.json({ documents: [] }) : Response.json({ message: 'wrong appKey' }, { status: 401 });
    }));
    expect((await testSecret('KAKAO_REST_KEY', 'good', configs)).ok).toBe(true);
    expect(await testSecret('KAKAO_REST_KEY', 'bad', configs)).toMatchObject({ ok: false, message: '카카오 응답 401: wrong appKey' });
  });

  it('asks for SMTP settings first', async () => {
    expect(await testSecret('SMTP_PASS', 'pw', configs)).toMatchObject({ ok: false });
  });
});

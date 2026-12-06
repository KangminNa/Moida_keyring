import { describe, expect, it } from 'vitest';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { FcmClient, parseServiceAccount, pool, signJwt } from './fcm';
import { buildMessage, inQuietHours } from './service';
import { configDefault } from '../settings/configs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({
  type: 'service_account',
  project_id: 'moida-test',
  client_email: 'push@moida-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  token_uri: 'https://oauth2.googleapis.com/token',
});

describe('inQuietHours', () => {
  it('자정을 넘는 구간 (21~8)', () => {
    expect(inQuietHours(21, 21, 8)).toBe(true);
    expect(inQuietHours(23, 21, 8)).toBe(true);
    expect(inQuietHours(0, 21, 8)).toBe(true);
    expect(inQuietHours(7, 21, 8)).toBe(true);
    expect(inQuietHours(8, 21, 8)).toBe(false);
    expect(inQuietHours(20, 21, 8)).toBe(false);
  });
  it('같은 날 구간과 비활성', () => {
    expect(inQuietHours(13, 12, 14)).toBe(true);
    expect(inQuietHours(14, 12, 14)).toBe(false);
    expect(inQuietHours(3, 5, 5)).toBe(false);
  });
});

describe('buildMessage', () => {
  const cfg = configDefault('push');
  const n = { id: 7, title: '점검 안내', body: '오늘 밤\n점검합니다', isAd: false, showOnKeyring: true, keyringText: '점검 23시' };

  it('일반 알림', () => {
    const m = buildMessage(n, cfg);
    expect(m.title).toBe('점검 안내');
    expect(m.body).toBe('오늘 밤 점검합니다');
    expect(m.data).toEqual({ type: 'notice', noticeId: '7', showOnKeyring: '1', keyringText: '점검 23시' });
    expect(m.androidChannelId).toBe('moida_notices');
  });
  it('광고성: (광고) + 수신 거부 안내', () => {
    const m = buildMessage({ ...n, isAd: true }, cfg);
    expect(m.title).toBe('(광고) 점검 안내');
    expect(m.body).toContain(cfg.adOptOutText);
  });
  it('본문 숨김과 길이 제한', () => {
    expect(buildMessage(n, { ...cfg, includeBody: false }).body).toBe(cfg.hiddenBodyText);
    const long = buildMessage({ ...n, body: 'a'.repeat(300) }, { ...cfg, bodyMaxLength: 20 });
    expect(long.body).toHaveLength(20);
    expect(long.body.endsWith('…')).toBe(true);
  });
});

describe('FCM 서비스 계정', () => {
  it('잘못된 JSON·다른 파일을 알려 준다', () => {
    expect(() => parseServiceAccount('nope')).toThrow(/JSON/);
    expect(() => parseServiceAccount(JSON.stringify({ project_info: {} , type: 'x'}))).toThrow(/서비스 계정/);
    expect(() => parseServiceAccount(JSON.stringify({ project_id: 'a' }))).toThrow(/client_email/);
  });
  it('JWT가 개인키로 서명된다', () => {
    const jwt = signJwt(parseServiceAccount(SA), 1000);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toMatchObject({ iss: 'push@moida-test.iam.gserviceaccount.com', iat: 1000, exp: 4600 });
    expect(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, s, 'base64url')).toBe(true);
  });
});

describe('FcmClient', () => {
  const fake = (sendStatus: number, sendBody: unknown) => {
    const calls: string[] = [];
    const f = (async (url: string | URL) => {
      calls.push(String(url));
      if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }), { status: 200 });
      return new Response(JSON.stringify(sendBody), { status: sendStatus });
    }) as typeof fetch;
    return { f, calls };
  };
  const msg = { title: 't', body: 'b', data: {}, androidChannelId: 'c' };

  it('성공하면 토큰을 재사용한다', async () => {
    const { f, calls } = fake(200, { name: 'x' });
    const c = new FcmClient(SA, f);
    expect(await c.send('tok', msg)).toEqual({ ok: true });
    expect(await c.send('tok', msg)).toEqual({ ok: true });
    expect(calls.filter((u) => u.includes('oauth2'))).toHaveLength(1);
    expect(calls[1]).toBe('https://fcm.googleapis.com/v1/projects/moida-test/messages:send');
  });
  it('UNREGISTERED는 무효 토큰', async () => {
    const { f } = fake(404, { error: { status: 'NOT_FOUND', message: 'gone', details: [{ errorCode: 'UNREGISTERED' }] } });
    const r = await new FcmClient(SA, f).send('tok', msg);
    expect(r).toMatchObject({ ok: false, invalidToken: true });
  });
  it('권한 오류는 토큰 문제가 아니다', async () => {
    const { f } = fake(403, { error: { status: 'PERMISSION_DENIED', message: 'no' } });
    const r = await new FcmClient(SA, f).send('tok', msg);
    expect(r).toMatchObject({ ok: false, invalidToken: false });
  });
});

describe('pool', () => {
  it('동시 수를 넘지 않고 모두 처리', async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await pool([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      done.push(x);
      running--;
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

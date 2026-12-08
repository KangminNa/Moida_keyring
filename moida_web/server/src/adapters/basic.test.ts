import { describe, expect, it } from 'vitest';
import { CATALOG } from '@moida/shared';
import { adapters } from './index';
import { dday, httpJson, isPrivateAddress } from './basic';

describe('기본 어댑터', () => {
  it('카탈로그의 모든 어댑터가 서버에 있다 (위젯은 서버가 만든다)', () => {
    const used = CATALOG.flatMap((d) => (d.fetch ? [d.fetch.adapter] : []));
    expect(used.filter((a) => !adapters[a])).toEqual([]);
  });

  it('디데이: 목표일 0시(한국 시간)', async () => {
    const r = await dday.load({ date: '2027-01-01' }, { secrets: {} });
    expect(r.ok).toBe(true);
    expect(r.data?.target_at).toBe(Date.parse('2027-01-01T00:00:00+09:00') / 1000);
    expect((await dday.load({ date: 'x' }, { secrets: {} })).error).toBe('BAD_PARAMS');
  });

  it('사용자 API: 서버 안쪽 주소는 막는다', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect((await httpJson.load({ url: 'https://127.0.0.1/x' }, { secrets: {} })).error).toBe('BLOCKED_HOST');
    expect((await httpJson.load({ url: 'http://example.com' }, { secrets: {} })).error).toBe('HTTPS_ONLY');
  });
});

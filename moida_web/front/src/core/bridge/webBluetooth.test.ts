import { describe, expect, it } from 'vitest';
import { parseIdentity } from './webBluetooth';

describe('parseIdentity (펌웨어 IDENTITY 특성 값)', () => {
  it('펌웨어가 보내는 JSON을 그대로 읽는다', () => {
    const json = '{"serial":"MK1-D5073C","claimSecret":"abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG","hwModel":"esp32-oled12864","fwVersion":"0.3.0","display":"oled128x64"}';
    expect(parseIdentity(json)).toEqual({ serial: 'MK1-D5073C', claimSecret: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', hwModel: 'esp32-oled12864', fwVersion: '0.3.0', display: 'oled128x64' });
  });

  it('깨진 값이나 secret이 없으면 오류', () => {
    expect(() => parseIdentity('{"serial":')).toThrow();
    expect(() => parseIdentity('{"serial":"MK1-1","claimSecret":""}')).toThrow();
  });
});

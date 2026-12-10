#!/usr/bin/env python3
"""키링 OLED 글꼴 만들기: Galmuri BDF → hardware/main/fonts/moida_fonts.bin

글꼴 3개 (docs/SCREENS.md §2): S = Galmuri9 (줄 10px), M = Galmuri11 (줄 12px), L = Galmuri14 (줄 16px).
XL(32px 숫자)은 L을 2배로 키워 쓴다 (펌웨어 oled_font.c).

쓰는 법:
  npm pack galmuri@2.40.3 && tar xzf galmuri-2.40.3.tgz
  python3 hardware/tools/gen_font.py package/dist

Galmuri는 SIL Open Font License 1.1 (hardware/main/fonts/OFL.txt). 글꼴 이름을 바꾸지 않고 비트맵만 담는다.

파일 형식 (모든 정수 little-endian):
  "MKF1" u8 글꼴수 u8[3] 0  u32[글꼴수] 글꼴 시작 위치
  글꼴: u8 줄높이 u8 기준선(줄 위에서) u8 한글칸w u8 한글칸h i8 한글칸x i8 한글칸top u8 한글advance u8 한글칸바이트
        u16 기타글자수 u16 0  u32 한글비트맵위치 u32 기타비트맵위치 (글꼴 시작 기준)
        기타글자 색인 [u16 code u8 w u8 h i8 x i8 top u8 adv u8 0 u32 비트맵위치] × 기타글자수 (code 오름차순)
        한글 비트맵: U+AC00~U+D7A3 11172자, 같은 크기 칸(한글칸바이트)에 행 우선·비트 이어 붙임(MSB부터)
        기타 비트맵: 글자마다 w*h 비트를 바이트로 올림
  top = 줄 위에서 글자 맨 윗줄까지 (기준선 - (BDF yoff + h))
"""
import os
import struct
import sys

HANGUL_FIRST, HANGUL_LAST = 0xAC00, 0xD7A3

# 기타 글자: 키링에 올 만한 것만 (영문·숫자·문장부호·한글 자모·화살표·별·하트 등)
RANGES = [
    (0x20, 0x7E), (0xA0, 0xFF), (0x2010, 0x2027), (0x2030, 0x203B), (0x2103, 0x2103), (0x2116, 0x2116),
    (0x2122, 0x2122), (0x2190, 0x2199), (0x2460, 0x2473), (0x25A0, 0x25CF), (0x2600, 0x2606), (0x2660, 0x266F),
    (0x2713, 0x2717), (0x3000, 0x3011), (0x3131, 0x318E), (0xFF01, 0xFF5E),
]

FONTS = [  # (이름, 파일, 줄높이, 기준선)
    ('S', 'Galmuri9.bdf', 10, 9),
    ('M', 'Galmuri11.bdf', 12, 11),
    ('L', 'Galmuri14.bdf', 16, 14),
]


def parse_bdf(path):
    glyphs, cur = {}, None
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            t = line.split()
            if not t:
                continue
            if t[0] == 'ENCODING':
                cur = {'code': int(t[1])}
            elif cur is None:
                continue
            elif t[0] == 'DWIDTH':
                cur['adv'] = int(t[1])
            elif t[0] == 'BBX':
                cur['w'], cur['h'], cur['x'], cur['y'] = map(int, t[1:5])
            elif t[0] == 'BITMAP':
                cur['rows'] = []
            elif t[0] == 'ENDCHAR':
                if cur['code'] >= 0:
                    glyphs[cur['code']] = cur
                cur = None
            elif 'rows' in cur:
                cur['rows'].append(int(t[0], 16) >> (len(t[0]) * 4 - cur['w']) if cur['w'] else 0)
    return glyphs


def pixels(g):
    """(dx, dy) 켜진 점 목록. dx는 BBX 왼쪽, dy는 BBX 위쪽 기준"""
    return [(x, y) for y, row in enumerate(g['rows']) for x in range(g['w']) if row >> (g['w'] - 1 - x) & 1]


def pack_bits(bits):
    out = bytearray((len(bits) + 7) // 8)
    for i, b in enumerate(bits):
        if b:
            out[i >> 3] |= 0x80 >> (i & 7)
    return bytes(out)


def build_font(path, line_h, baseline):
    g = parse_bdf(path)
    # 한글: 모든 글자를 담는 공통 칸
    hang = [g[c] for c in range(HANGUL_FIRST, HANGUL_LAST + 1)]
    x0 = min(h['x'] for h in hang)
    x1 = max(h['x'] + h['w'] for h in hang)
    top0 = min(baseline - (h['y'] + h['h']) for h in hang)
    top1 = max(baseline - h['y'] for h in hang)
    cw, ch = x1 - x0, top1 - top0
    adv = max(h['adv'] for h in hang)
    cell_bytes = (cw * ch + 7) // 8
    hang_bm = bytearray()
    for h in hang:
        bits = [0] * (cw * ch)
        ox, oy = h['x'] - x0, (baseline - (h['y'] + h['h'])) - top0
        for dx, dy in pixels(h):
            bits[(oy + dy) * cw + ox + dx] = 1
        hang_bm += pack_bits(bits)

    codes = sorted(c for lo, hi in RANGES for c in range(lo, hi + 1) if c in g)
    index, other_bm = bytearray(), bytearray()
    for c in codes:
        o = g[c]
        bits = [0] * (o['w'] * o['h'])
        for dx, dy in pixels(o):
            bits[dy * o['w'] + dx] = 1
        top = baseline - (o['y'] + o['h'])
        index += struct.pack('<HBBbbBBI', c, o['w'], o['h'], o['x'], top, o['adv'], 0, len(other_bm))
        other_bm += pack_bits(bits)

    head_len = 8 + 4 + 8
    hang_off = head_len + len(index)
    other_off = hang_off + len(hang_bm)
    head = struct.pack('<BBBBbbBB', line_h, baseline, cw, ch, x0, top0, adv, cell_bytes)
    head += struct.pack('<HH', len(codes), 0) + struct.pack('<II', hang_off, other_off)
    body = head + bytes(index) + bytes(hang_bm) + bytes(other_bm)
    print(f'{os.path.basename(path)}: 줄 {line_h}px, 한글칸 {cw}x{ch} ({cell_bytes}B), 기타 {len(codes)}자, {len(body) // 1024}KB')
    return body


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else 'package/dist'
    out = os.path.join(os.path.dirname(__file__), '..', 'main', 'fonts', 'moida_fonts.bin')
    bodies = [build_font(os.path.join(src, f), lh, bl) for _, f, lh, bl in FONTS]
    head_len = 8 + 4 * len(bodies)
    offs, pos = [], head_len
    for b in bodies:
        offs.append(pos)
        pos += len(b)
    data = b'MKF1' + bytes([len(bodies), 0, 0, 0]) + b''.join(struct.pack('<I', o) for o in offs) + b''.join(bodies)
    with open(out, 'wb') as f:
        f.write(data)
    print(f'{os.path.normpath(out)}: {len(data) // 1024}KB')


if __name__ == '__main__':
    main()

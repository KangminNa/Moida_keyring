#!/usr/bin/python3
"""parts.py에서 회로도(넷 라벨 방식 SVG)를 만든다: 기판과 회로도가 항상 같은 원본에서 나온다.

같은 이름의 넷 라벨끼리 연결된 것이다 (KiCad 회로도의 넷 라벨과 같은 규칙).
    python3 schematic.py   →  schematic.svg
"""
import html
import os

from parts import PARTS

HERE = os.path.dirname(os.path.abspath(__file__))

PIN_NAMES = {
    "U1": {"1": "TEMP", "2": "PROG", "3": "GND", "4": "VCC", "5": "BAT", "6": "STDBY", "7": "CHRG", "8": "CE", "9": "EP"},
    "U2": {"1": "OD", "2": "CS", "3": "OC", "4": "TD", "5": "VCC", "6": "GND"},
    "Q1": {"2": "S1", "3": "S1", "4": "G1", "5": "G2", "6": "S2", "7": "S2"},
    "Q2": {"1": "G", "2": "S", "3": "D"},
    "U3": {"1": "VIN", "2": "GND", "3": "CE", "5": "VOUT"},
    "SW1": {"1": "1", "2": "COM", "3": "3"},
    "J2": {"1": "+", "2": "-"},
    "J3": {"1": "VCC", "2": "GND", "3": "SCK", "4": "SDA"},
    "J4": {"1": "SDA (GPIO21)", "2": "SCL (GPIO22)", "3": "GND", "4": "3V3", "5": "BAT (GPIO34)"},
}
# IC 핀 배치: (왼쪽, 오른쪽)
SIDES = {
    "U1": (["4", "8", "2", "1", "3", "9"], ["5", "7", "6"]),
    "U2": (["5", "6", "2"], ["1", "3"]),
    "Q1": (["2", "4"], ["6", "5"]),
    "Q2": (["3"], ["2", "1"]),
    "U3": (["1", "3", "2"], ["5"]),
    "SW1": (["1", "3"], ["2"]),
    "J1": (["VBUS", "CC1", "CC2", "GND"], []),
    "J2": ([], ["1", "2"]),
    "J3": ([], ["1", "2", "3", "4"]),
    "J4": ([], ["1", "2", "3", "4", "5"]),
}
BLOCKS = [
    ("① USB-C 충전 입력 + 충전 IC", "USB 5V로 배터리를 250mA로 충전. 빨강=충전 중, 초록=완료",
     ["J1", "R1", "R2", "C1", "U1", "R3", "C2", "D1", "R4", "D2", "R5"]),
    ("② 파워패스", "USB가 있으면 USB(VBUS→D3)로 동작, 없으면 Q2가 켜져 배터리로 동작",
     ["Q2", "D3", "R8"]),
    ("③ 배터리 보호 (DW01A + 8205A)", "과충전 4.3V, 과방전 2.4V, 과전류·단락이면 BAT-와 GND를 끊음",
     ["J2", "TP1", "TP2", "U2", "Q1", "C3", "R6", "R7"]),
    ("④ 3.3V LDO + 전원 스위치", "스위치는 LDO의 CE만 켜고 끔 (큰 전류가 스위치를 지나지 않음)",
     ["SW1", "U3", "C4", "C5"]),
    ("⑤ 전압 측정 · I2C · 커넥터", "BAT_ADC = 배터리 전압의 1/2 (4.2V → 2.1V). SDA/SCL은 4.7k로 3.3V 풀업",
     ["R10", "R11", "C6", "R12", "R13", "C7", "J3", "J4"]),
]
POWER = {"VBUS", "VBAT", "VSYS", "+3V3", "GND", "BAT-"}
COLORS = {"VBUS": "#c0392b", "VBAT": "#8e44ad", "VSYS": "#16a085", "+3V3": "#2471a3", "GND": "#555", "BAT-": "#7d3c98"}


def esc(s):
    return html.escape(str(s))


class Svg:
    def __init__(self):
        self.out = []

    def add(self, s):
        self.out.append(s)

    def text(self, x, y, s, size=12, anchor="start", weight="normal", fill="#222"):
        self.add(f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" font-weight="{weight}" fill="{fill}">{esc(s)}</text>')

    def line(self, x1, y1, x2, y2, c="#222", w=1.3):
        self.add(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{c}" stroke-width="{w}"/>')

    def rect(self, x, y, w, h, fill="#fff", stroke="#222", rx=2, sw=1.3):
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')

    def label(self, x, y, net, side):
        """넷 라벨. side='L'이면 왼쪽으로 뻗는다."""
        c = COLORS.get(net, "#1f618d")
        wt = "bold" if net in POWER else "normal"
        w = 7.2 * len(net) + 10
        x0 = x - w if side == "L" else x
        self.add(f'<rect x="{x0}" y="{y - 9}" width="{w}" height="18" rx="9" fill="#fff" stroke="{c}" stroke-width="1.2"/>')
        self.text(x0 + w / 2, y + 4, net, 11.5, "middle", wt, c)


def part(ref):
    return next(p for p in PARTS if p[0] == ref)


def draw_ic(s, ref, x, y):
    _, _, _, _, _, value, lcsc, pins, _ = part(ref)
    left, right = SIDES[ref]
    if ref == "J1":   # USB-C는 패드가 많아 넷 단위로 묶어 그린다
        pins = {"VBUS": "VBUS", "CC1": "CC1", "CC2": "CC2", "GND": "GND"}
        names = {k: k for k in pins}
    else:
        names = PIN_NAMES.get(ref, {})
    rows = max(len(left), len(right), 1)
    w, h = 120, rows * 22 + 26
    s.rect(x, y, w, h, "#fbfaf4")
    s.text(x + w / 2, y - 5, f"{ref}  {value}", 12, "middle", "bold")
    for i, pn in enumerate(left):
        py = y + 24 + i * 22
        s.line(x - 22, py, x, py)
        s.text(x + 5, py + 4, names.get(pn, pn), 10.5)
        s.label(x - 22, py, pins[pn], "L")
    for i, pn in enumerate(right):
        py = y + 24 + i * 22
        s.line(x + w, py, x + w + 22, py)
        s.text(x + w - 5, py + 4, names.get(pn, pn), 10.5, "end")
        s.label(x + w + 22, py, pins[pn], "R")
    return h + 26


def draw_2pin(s, ref, x, y):
    """가로 2단자 부품: [넷1]──[부품]──[넷2]"""
    _, (lib, name), _, _, _, value, _, pins, _ = part(ref)
    n1, n2 = pins.get("1"), pins.get("2")
    if ref.startswith("TP"):
        s.line(x, y, x + 20, y)
        s.add(f'<circle cx="{x + 26}" cy="{y}" r="6" fill="#fff" stroke="#222" stroke-width="1.3"/>')
        s.text(x + 38, y + 4, f"{ref} 납땜 패드 ({value})", 11)
        s.label(x, y, n1, "L")
        return 28
    s.line(x, y, x + 22, y)
    s.line(x + 82, y, x + 104, y)
    if ref[0] == "D" or ref.startswith("D"):
        # 다이오드/LED: 왼쪽이 1번(K)이 되도록 그린다 → 화살표는 2(A)에서 1(K)로
        s.add(f'<polygon points="{x + 66},{y - 9} {x + 66},{y + 9} {x + 40},{y}" fill="#fff" stroke="#222" stroke-width="1.3"/>')
        s.line(x + 38, y - 10, x + 38, y + 10)
        s.line(x + 22, y, x + 38, y)
        s.line(x + 66, y, x + 82, y)
    elif ref[0] == "C":
        s.line(x + 22, y, x + 48, y)
        s.line(x + 56, y, x + 82, y)
        s.line(x + 48, y - 10, x + 48, y + 10, w=2)
        s.line(x + 56, y - 10, x + 56, y + 10, w=2)
    else:
        s.rect(x + 22, y - 6, 60, 12, "#fff")
    s.text(x + 52, y - 13, f"{ref} {value}", 11, "middle", "bold")
    s.label(x, y, n1, "L")
    s.label(x + 104, y, n2, "R")
    return 40


def main():
    s = Svg()
    W, colw = 1540, 500
    s.text(24, 34, "MOIDA KEY 전원 보드 v1 — 회로도 (같은 이름의 넷 라벨끼리 연결됨)", 18, weight="bold")
    s.text(24, 56, "parts.py에서 자동 생성. 다이오드/LED는 왼쪽 라벨이 캐소드(K, 1번 핀)", 12, fill="#555")
    cols = [0, 1, 2, 2, 1]                  # 블록별 열: ①은 왼쪽 열 전체, ②⑤ 가운데, ③④ 오른쪽
    col_y = [80, 80, 80]
    heights = []
    for (title, desc, refs), col in zip(BLOCKS, cols):
        x0, top = 20 + col * colw, col_y[col]
        y = top + 62
        s.text(x0 + 8, top + 18, title, 15, weight="bold")
        s.text(x0 + 8, top + 36, desc, 11, fill="#555")
        for ref in refs:
            if ref in SIDES:
                y += 18
                y += draw_ic(s, ref, x0 + 170, y)
            else:
                y += draw_2pin(s, ref, x0 + 140, y + 10)
        heights.append((x0, top, y - top + 10))
        col_y[col] = y + 30
    for x0, top, h in heights:
        s.add(f'<rect x="{x0}" y="{top}" width="{colw - 16}" height="{h}" rx="10" fill="none" stroke="#c9c6b8" stroke-dasharray="5 4"/>')
    H = max(top + h for _, top, h in heights) + 30
    body = "\n".join(s.out)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
           f'font-family="Pretendard, Noto Sans KR, sans-serif"><rect width="{W}" height="{H}" fill="#fffef9"/>\n{body}\n</svg>\n')
    open(os.path.join(HERE, "schematic.svg"), "w").write(svg)
    print("schematic.svg", W, H)


if __name__ == "__main__":
    main()

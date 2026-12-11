#!/usr/bin/python3
"""MOIDA KEY 키링 본체 기판 생성기 (KiCad 7 pcbnew + Freerouting).

    /usr/bin/python3 gen_board.py              # 배치 → routes.ses 배선 적용 → GND 채움 → DRC → 거버/BOM/CPL
    /usr/bin/python3 gen_board.py --place      # 배치만 하고 연결선 미리보기
    FREEROUTING_JAR=... /usr/bin/python3 gen_board.py --route   # Freerouting으로 다시 자동 배선해 routes.ses 갱신

부품·연결은 parts.py, 배선 결과는 routes.ses(Freerouting 세션 파일)가 원본이다.
배치를 바꾸면 --route로 다시 배선해야 한다. Freerouting 2.x는 Java 25가 필요하다.
"""
import csv
import os
import subprocess
import sys

import pcbnew

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from parts import PARTS, BOARD_W, BOARD_H, FP, GND, VBAT, V33, BSW, SLOT  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "output")
PCB = os.path.join(HERE, "moida-keyring.kicad_pcb")
OX, OY = 100.0, 100.0          # 시트 안에서 기판 원점


def mm(v):
    return pcbnew.FromMM(v)


def pt(x, y):
    return pcbnew.VECTOR2I(mm(OX + x), mm(OY + y))


class Builder:
    def __init__(self):
        self.b = pcbnew.BOARD()
        self.nets = {}
        self.fps = {}
        ds = self.b.GetDesignSettings()
        ds.SetCopperLayerCount(2)
        ds.m_TrackMinWidth = mm(0.15)     # Freerouting이 패드 근처에서 0.19mm로 좁힘 (JLC 최소 0.127)
        ds.m_ViasMinSize = mm(0.6)
        ds.m_MinThroughDrill = mm(0.3)
        ds.m_CopperEdgeClearance = mm(0.3)
        ds.m_HoleToHoleMin = mm(0.25)
        ds.SetAuxOrigin(pt(0, BOARD_H))      # 거버·CPL 원점 = 기판 왼쪽 아래
        nc = ds.m_NetSettings.m_DefaultNetClass
        nc.SetClearance(mm(0.2))
        nc.SetTrackWidth(mm(0.25))
        nc.SetViaDiameter(mm(0.6))
        nc.SetViaDrill(mm(0.3))

    def net(self, name):
        if name not in self.nets:
            n = pcbnew.NETINFO_ITEM(self.b, name)
            self.b.Add(n)
            self.nets[name] = n
        return self.nets[name]

    def outline(self):
        r = 2.0  # 모서리 반지름
        W, H = BOARD_W, BOARD_H
        segs = [((r, 0), (W - r, 0)), ((W, r), (W, H - r)), ((W - r, H), (r, H)), ((0, H - r), (0, r))]
        for a, b in segs:
            s = pcbnew.PCB_SHAPE(self.b)
            s.SetShape(pcbnew.SHAPE_T_SEGMENT)
            s.SetStart(pt(*a))
            s.SetEnd(pt(*b))
            s.SetLayer(pcbnew.Edge_Cuts)
            s.SetWidth(mm(0.1))
            self.b.Add(s)
        # 건전지 플러그 슬롯 (기판 안쪽 구멍). 모서리는 공장에서 밀링 공구 반경만큼 둥글게 나온다
        x0, y0, x1, y1 = SLOT
        for a, b in [((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))]:
            s = pcbnew.PCB_SHAPE(self.b)
            s.SetShape(pcbnew.SHAPE_T_SEGMENT)
            s.SetStart(pt(*a))
            s.SetEnd(pt(*b))
            s.SetLayer(pcbnew.Edge_Cuts)
            s.SetWidth(mm(0.1))
            self.b.Add(s)
        for cx, cy, sx, sy in [(r, r, 0, r), (W - r, r, W - r, 0), (W - r, H - r, W, H - r), (r, H - r, r, H)]:
            a = pcbnew.PCB_SHAPE(self.b)
            a.SetShape(pcbnew.SHAPE_T_ARC)
            a.SetCenter(pt(cx, cy))
            a.SetStart(pt(sx, sy))
            a.SetArcAngleAndEnd(pcbnew.EDA_ANGLE(90, pcbnew.DEGREES_T), True)
            a.SetLayer(pcbnew.Edge_Cuts)
            a.SetWidth(mm(0.1))
            self.b.Add(a)

    def place(self):
        for ref, (lib, name), x, y, rot, value, lcsc, pins, _asm in PARTS:
            fp = pcbnew.FootprintLoad(FP + lib + ".pretty", name)
            fp.SetFPID(pcbnew.LIB_ID(lib, name))   # KiCad 표준 라이브러리 이름으로 연결
            fp.SetReference(ref)
            fp.SetValue(value)
            fp.SetPosition(pt(x, y))
            fp.SetOrientationDegrees(rot)
            if lcsc:
                fp.SetProperty("LCSC", lcsc)
            fp.Value().SetVisible(False)
            # 작은 부품 번호는 실크에서 숨김(Fab 레이어와 BOM에는 남음): 글자가 패드와 겹쳐 지저분해진다
            if ref[0] in "RCQDL" or ref in ("J1", "SW1", "SW2"):
                fp.Reference().SetVisible(False)
            fp.Reference().SetTextSize(pcbnew.VECTOR2I(mm(0.8), mm(0.8)))
            fp.Reference().SetTextThickness(mm(0.12))
            if ref == "U6":
                # 모듈 바닥 GND 패드의 열 비아(0.2mm)를 JLC 기본 공정(0.3mm)으로 키운다
                for pad in fp.Pads():
                    if pad.GetAttribute() == pcbnew.PAD_ATTRIB_PTH:
                        pad.SetDrillSize(pcbnew.VECTOR2I(mm(0.3), mm(0.3)))
                        pad.SetSize(pcbnew.VECTOR2I(mm(0.6), mm(0.6)))
            if ref == "U1":
                # SOT-563은 패드 사이가 원래 0.16mm다(제조사 권장 랜드). 이 부품만 간격 0.15mm로 본다 (JLC 최소 0.1)
                fp.SetLocalClearance(mm(0.15))
            self.b.Add(fp)
            for pad in fp.Pads():
                if fp.GetReference() in ("J2", "J3") and pins.get(pad.GetNumber()) == GND:
                    pad.SetZoneConnection(pcbnew.ZONE_CONNECTION_FULL)   # 손납땜 THT GND: 열 차단 대신 통째로
                n = pins.get(pad.GetNumber())
                if n:
                    pad.SetNet(self.net(n))
            self.fps[ref] = fp

    def pad(self, ref, num):
        """패드 중심 좌표 (기판 원점 기준 mm). 같은 번호 패드가 여러 개면 첫 번째."""
        for p in self.fps[ref].Pads():
            if p.GetNumber() == num:
                v = p.GetPosition()
                return (round(pcbnew.ToMM(v.x) - OX, 3), round(pcbnew.ToMM(v.y) - OY, 3))
        raise KeyError(f"{ref}.{num}")

    def track(self, net, pts, w=0.25, layer="F", lock=False):
        lay = pcbnew.F_Cu if layer == "F" else pcbnew.B_Cu
        pts = [self.pad(*p) if isinstance(p[0], str) else p for p in pts]
        for a, b in zip(pts, pts[1:]):
            t = pcbnew.PCB_TRACK(self.b)
            t.SetStart(pt(*a))
            t.SetEnd(pt(*b))
            t.SetWidth(mm(w))
            t.SetLayer(lay)
            t.SetNet(self.net(net))
            t.SetLocked(lock)
            self.b.Add(t)

    def via(self, net, x, y=None, lock=False):
        if isinstance(x, tuple):
            x, y = x
        v = pcbnew.PCB_VIA(self.b)
        v.SetLocked(lock)
        v.SetPosition(pt(x, y))
        v.SetWidth(mm(0.6))
        v.SetDrill(mm(0.3))
        v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
        v.SetNet(self.net(net))
        self.b.Add(v)

    def zone(self, net, layer, inset=0.4):
        z = pcbnew.ZONE(self.b)
        z.SetLayer(layer)
        z.SetNet(self.net(net))
        z.SetLocalClearance(mm(0.3))
        z.SetMinThickness(mm(0.25))
        z.SetPadConnection(pcbnew.ZONE_CONNECTION_THERMAL)
        z.SetThermalReliefGap(mm(0.3))
        z.SetThermalReliefSpokeWidth(mm(0.4))
        ol = z.Outline()
        ol.NewOutline()
        for x, y in [(inset, inset), (BOARD_W - inset, inset), (BOARD_W - inset, BOARD_H - inset), (inset, BOARD_H - inset)]:
            ol.Append(mm(OX + x), mm(OY + y))
        self.b.Add(z)
        return z

    def text(self, s, x, y, size=1.0, layer=pcbnew.F_SilkS, bold=False, rot=0):
        t = pcbnew.PCB_TEXT(self.b)
        t.SetText(s)
        t.SetPosition(pt(x, y))
        t.SetLayer(layer)
        t.SetTextSize(pcbnew.VECTOR2I(mm(size), mm(size)))
        t.SetTextThickness(mm(size * (0.2 if bold else 0.15)))
        t.SetTextAngleDegrees(rot)
        if layer == pcbnew.B_SilkS:
            t.SetMirrored(True)
        self.b.Add(t)


def preview(b, path, scale=24):
    """패드(넷 색), 트랙, 연결이 안 된 선(ratsnest)을 그린 PNG. 배선 작업용."""
    from PIL import Image, ImageDraw
    W, H = int(BOARD_W * scale) + 40, int(BOARD_H * scale) + 40

    def P(x, y):
        return (20 + x * scale, 20 + y * scale)

    img = Image.new("RGB", (W, H), "white")
    d = ImageDraw.Draw(img)
    d.rectangle([P(0, 0), P(BOARD_W, BOARD_H)], outline="black", width=2)
    palette = {}
    cols = ["#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4", "#42d4f4", "#f032e6", "#9a6324",
            "#800000", "#469990", "#000075", "#808000", "#bfef45", "#fabed4", "#dcbeff", "#ffd8b1", "#aaffc3",
            "#a9a9a9", "#e6beff", "#ffe119", "#008080"]

    def col(n):
        if n == "GND":
            return "#666666"
        if n not in palette:
            palette[n] = cols[len(palette) % len(cols)]
        return palette[n]

    for t in b.GetTracks():
        n = t.GetNetname()
        a = t.GetStart()
        if t.GetClass() == "PCB_VIA":
            c = P(pcbnew.ToMM(a.x) - OX, pcbnew.ToMM(a.y) - OY)
            d.ellipse([c[0] - 7, c[1] - 7, c[0] + 7, c[1] + 7], fill=col(n), outline="black")
            continue
        e = t.GetEnd()
        w = max(2, int(pcbnew.ToMM(t.GetWidth()) * scale))
        d.line([P(pcbnew.ToMM(a.x) - OX, pcbnew.ToMM(a.y) - OY), P(pcbnew.ToMM(e.x) - OX, pcbnew.ToMM(e.y) - OY)],
               fill=col(n), width=w if t.GetLayer() == pcbnew.F_Cu else max(2, w // 2))
    for fp in b.GetFootprints():
        for p in fp.Pads():
            bb = p.GetBoundingBox()
            x0, y0 = pcbnew.ToMM(bb.GetX()) - OX, pcbnew.ToMM(bb.GetY()) - OY
            x1, y1 = x0 + pcbnew.ToMM(bb.GetWidth()), y0 + pcbnew.ToMM(bb.GetHeight())
            n = p.GetNetname()
            d.rectangle([P(x0, y0), P(x1, y1)], outline=col(n) if n else "#bbbbbb", width=2)
        c = fp.GetPosition()
        d.text(P(pcbnew.ToMM(c.x) - OX, pcbnew.ToMM(c.y) - OY), fp.GetReference(), fill="black")
    # ratsnest: 넷별 최소 신장 트리 (트랙은 고려하지 않음, 배선 전 계획용)
    if not len(b.GetTracks()):
        bynet = {}
        for fp in b.GetFootprints():
            for p in fp.Pads():
                if p.GetNetname():
                    v = p.GetPosition()
                    bynet.setdefault(p.GetNetname(), []).append((pcbnew.ToMM(v.x) - OX, pcbnew.ToMM(v.y) - OY))
        for name, pts in bynet.items():
            pts = list(dict.fromkeys(pts))
            done, rest = [pts[0]], pts[1:]
            while rest:
                a, z = min(((a, z) for a in done for z in rest),
                           key=lambda az: (az[0][0] - az[1][0]) ** 2 + (az[0][1] - az[1][1]) ** 2)
                d.line([P(*a), P(*z)], fill=col(name), width=1)
                done.append(z)
                rest.remove(z)
    y = 4
    for n, c in palette.items():
        d.text((W - 110, y), n, fill=c)
        y += 12
    img.save(path)


def export(bd):
    rpt = os.path.join(OUT, "drc.rpt")
    b = pcbnew.LoadBoard(PCB)
    pcbnew.WriteDRCReport(b, rpt, pcbnew.EDA_UNITS_MILLIMETRES, True)
    print(open(rpt).read()[-1500:])
    g = os.path.join(OUT, "gerber")
    os.makedirs(g, exist_ok=True)
    subprocess.run(["kicad-cli", "pcb", "export", "gerbers", "-o", g + "/", "--layers",
                    "F.Cu,B.Cu,F.Paste,B.Paste,F.SilkS,B.SilkS,F.Mask,B.Mask,Edge.Cuts",
                    "--subtract-soldermask", "--no-x2", "--use-drill-file-origin", PCB], check=True)
    subprocess.run(["kicad-cli", "pcb", "export", "drill", "-o", g + "/", "--format", "excellon",
                    "--excellon-separate-th", "--generate-map", "--map-format", "gerberx2", PCB], check=True)
    # BOM / CPL (JLCPCB 형식): 조립 대상만
    asm = {p[0]: p for p in PARTS if p[8]}
    groups = {}
    for ref, (lib, name), x, y, rot, value, lcsc, pins, _ in asm.values():
        groups.setdefault((value, name, lcsc), []).append(ref)
    with open(os.path.join(OUT, "bom_jlcpcb.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Comment", "Designator", "Footprint", "LCSC Part #"])
        for (value, name, lcsc), refs in sorted(groups.items(), key=lambda kv: kv[1][0]):
            w.writerow([value, ",".join(refs), name, lcsc])
    with open(os.path.join(OUT, "cpl_jlcpcb.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
        for ref in asm:
            fp = b.FindFootprintByReference(ref)
            c = fp.GetPosition()
            w.writerow([ref, f"{pcbnew.ToMM(c.x) - OX:.3f}mm", f"{BOARD_H - (pcbnew.ToMM(c.y) - OY):.3f}mm", "Top", f"{fp.GetOrientationDegrees():.0f}"])


# ---------------------------------------------------------------- 승압부 손배선
def boost_hand(bd):
    """TPS61023(SOT-563)은 핀 간격이 0.5mm라 Freerouting이 굵은 전원선을 핀에 붙이지 못한다.
    IC 핀에서 인덕터·콘덴서 큰 패드까지만 직접 그리고(잠금), 나머지는 Freerouting이 큰 패드에 잇는다.
    전류 고리(입력 콘덴서 → 인덕터 → SW → IC GND)를 짧게 만드는 것도 이 손배선의 목적이다."""
    x3, y3 = bd.pad("U1", "3")      # VIN
    x4, y4 = bd.pad("U1", "4")      # GND
    x5, y5 = bd.pad("U1", "5")      # SW
    x6, y6 = bd.pad("U1", "6")      # VOUT
    lx1, ly = bd.pad("L1", "1")
    lx2, _ = bd.pad("L1", "2")
    T = lambda net, pts, w: bd.track(net, pts, w, lock=True)
    # VIN: 핀 아래로 내려 인덕터 입력 패드로. 시작점을 0.12mm 바깥으로 빼서 옆 핀(EN)과 0.2mm를 지킨다
    T(VBAT, [(x3, y3 + 0.12), (x3, ly - 0.8)], 0.3)
    cx, cy = bd.pad("C1", "1")
    T(VBAT, [(cx, cy), (lx1, cy)], 0.6)                       # 입력 콘덴서 → 인덕터 입력
    # SW: 가운데 핀이라 0.25mm로 오른쪽으로 빼고, 옆 핀을 벗어난 뒤 0.4mm로 인덕터 출력 패드까지
    sx = x5 + 0.8
    T(BSW, [(x5, y5), (sx, y5)], 0.25)
    T(BSW, [(sx, y5), (sx, ly - 0.7)], 0.4)
    # GND: 핀 바로 아래 비아로 뒷면 GND 면에 붙인다
    T(GND, [(x4, y4 + 0.1), (x4, y4 + 0.65)], 0.3)
    bd.via(GND, x4, y4 + 0.65, lock=True)
    # VOUT: 위로 올려 출력 콘덴서 두 개로
    c2x, c2y = bd.pad("C2", "1")
    c3x, c3y = bd.pad("C3", "1")
    T(V33, [(x6, y6 - 0.1), (x6, c2y + 0.4)], 0.3)
    T(V33, [(c2x, c2y), (c3x, c3y)], 0.6)


# ---------------------------------------------------------------- 자동 배선 (Specctra DSN/SES)
SES = os.path.join(HERE, "routes.ses")
DSN = os.path.join(OUT, "moida-keyring.dsn")
POWER_NETS = {"VBUS": 300, "BAT_IN": 600, "VBAT": 500, "+3V3": 500, "GND": 400}   # VBUS는 CH340(수 mA)만 먹인다


def export_dsn(b):
    """KiCad가 쓴 DSN에 전원선 굵기 규칙을 덧붙인다 (기본 0.25mm, 전원 0.4~0.6mm)."""
    import re
    pcbnew.ExportSpecctraDSN(b, DSN)
    s = open(DSN).read()
    m = re.search(r'\(class kicad_default ""(.*?)\(circuit', s, re.S)
    names = re.findall(r'"[^"]*"|\S+', m.group(1))
    keep = [n for n in names if n.strip('"') not in POWER_NETS]
    body = "\n      ".join(" ".join(keep[i:i + 8]) for i in range(0, len(keep), 8))
    s = s[:m.start(1)] + " " + body + "\n      " + s[m.end(1):]
    cls = ""
    for i, (net, w) in enumerate(POWER_NETS.items()):
        cls += (f'    (class pwr{i} "{net}"\n      (circuit\n        (use_via Via[0-1]_600:300_um)\n      )\n'
                f'      (rule\n        (width {w})\n        (clearance 200.1)\n      )\n    )\n')
    k = s.index("  (wiring")
    k = s.rindex("  )", 0, k)          # (network 의 닫는 괄호 앞
    s = s[:k] + cls + s[k:]
    open(DSN, "w").write(s)


def run_freerouting():
    jar = os.environ.get("FREEROUTING_JAR")
    java = os.environ.get("JAVA", "java")
    if not jar:
        sys.exit("FREEROUTING_JAR 환경변수에 freerouting-2.x-executable.jar 경로를 넣으세요")
    subprocess.run([java, "-jar", jar, "-de", DSN, "-do", SES, "-mp", os.environ.get("FR_PASSES", "40"),
                    "--gui.enabled=false", "--usage_and_diagnostic_data.disable_analytics=true"], check=True)


def import_ses(bd):
    """SES(Specctra 세션)의 wire/via를 트랙으로 옮긴다. 헤드리스 pcbnew에는 SES 가져오기가 없어서 직접 읽는다."""
    import re
    s = open(SES).read()
    m = re.search(r"\(resolution\s+(\w+)\s+(\d+)\)", s)
    unit = {"um": 0.001, "mm": 1.0, "mil": 0.0254, "inch": 25.4}[m.group(1)] / int(m.group(2))
    pos = s.index("(network_out")
    n_w = n_v = 0
    for nm in re.finditer(r'\(net\s+("?)([^"\s)]+)\1', s[pos:]):
        start = pos + nm.end()
        depth, k = 1, start
        while depth:
            depth += {"(": 1, ")": -1}.get(s[k], 0)
            k += 1
        body, net = s[start:k], nm.group(2)
        for w in re.finditer(r"\(path\s+(\S+)\s+(\d+)\s+([-\d\s.]+)\)", body):
            layer = "F" if w.group(1) in ("F.Cu", "F_Cu") else "B"
            v = [float(t) * unit for t in w.group(3).split()]
            pts = [(v[i] - OX, -v[i + 1] - OY) for i in range(0, len(v), 2)]
            bd.track(net, pts, int(w.group(2)) * unit, layer)
            n_w += 1
        for vv in re.finditer(r"\(via\s+\S+\s+([-\d.]+)\s+([-\d.]+)", body):
            bd.via(net, float(vv.group(1)) * unit - OX, -float(vv.group(2)) * unit - OY)
            n_v += 1
    print(f"SES: wires {n_w}, vias {n_v}")


def silk(bd):
    T = bd.text
    for x, s_ in [(16.19, "VCC"), (18.73, "GND"), (21.27, "SCK"), (23.81, "SDA")]:
        T(s_, x, 3.75, 0.8)
    T("ON", 4.4, 6.4, 0.8)
    T("OFF", 4.6, 13.6, 0.8)
    T("BAT+", 27.6, 4.4, 0.8, bold=True)
    T("AAA x2", 31.0, 22.0, 0.8)
    T("BTN", 7.0, 38.0, 0.8)
    B = pcbnew.B_SilkS
    T("MOIDA KEY  keyring board v2.1", 20.0, 35.2, 1.0, B, bold=True)
    T("2x AAA holder below; plug up through slot", 20.0, 12.0, 0.8, B)
    T("USB-C: firmware only (batteries + ON)", 20.0, 37.4, 0.8, B)


def main():
    os.makedirs(OUT, exist_ok=True)
    bd = Builder()
    bd.outline()
    bd.place()
    boost_hand(bd)
    if "--place" in sys.argv:
        bd.b.BuildConnectivity()
        preview(bd.b, os.path.join(OUT, "place.png"))
        pcbnew.SaveBoard(PCB, bd.b)
        b = pcbnew.LoadBoard(PCB)
        rpt = os.path.join(OUT, "drc_place.rpt")
        pcbnew.WriteDRCReport(b, rpt, pcbnew.EDA_UNITS_MILLIMETRES, False)
        for line in open(rpt):
            if line.startswith("[") and "unconnected" not in line and "lib_footprint" not in line:
                print(line.rstrip())
            elif line.startswith("    @") and "lib_footprint" not in line:
                pass
        return
    if "--route" in sys.argv:
        pcbnew.SaveBoard(PCB, bd.b)
        export_dsn(pcbnew.LoadBoard(PCB))
        run_freerouting()
    import_ses(bd)
    bd.zone(GND, pcbnew.F_Cu)
    bd.zone(GND, pcbnew.B_Cu)
    silk(bd)
    pcbnew.SaveBoard(PCB, bd.b)
    b = pcbnew.LoadBoard(PCB)
    pcbnew.ZONE_FILLER(b).Fill(b.Zones())
    pcbnew.SaveBoard(PCB, b)
    preview(b, os.path.join(OUT, "routed.png"))
    export(bd)


if __name__ == "__main__":
    main()

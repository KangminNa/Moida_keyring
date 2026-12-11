"""기판에서 SDA/SCL/+3V3/GND 트랙, 비아, 주요 패드, 앞면 GND 채움을 뽑아 geo.js로 쓴다.
usage: /usr/bin/python3 dump_geo.py board.kicad_pcb out/geo.js"""
import pcbnew, json, sys
b=pcbnew.LoadBoard(sys.argv[1]); mm=lambda v: round(v/1e6,3)
O=100.0
out={"tracks":[],"vias":[],"pads":{}}
NETS={"SDA","SCL","+3V3","GND"}
for t in b.GetTracks():
    n=t.GetNetname()
    if n not in NETS: continue
    if t.GetClass()=="PCB_VIA":
        p=t.GetPosition(); out["vias"].append([n,mm(p.x)-O,mm(p.y)-O]); continue
    s,e=t.GetStart(),t.GetEnd()
    out["tracks"].append([n,t.GetLayerName(),mm(s.x)-O,mm(s.y)-O,mm(e.x)-O,mm(e.y)-O,mm(t.GetWidth())])
for f in b.GetFootprints():
    r=f.GetReference()
    if r in ("J3","U6","R12","R13","U1","C2","C3","L1","J2","C7"):
        for p in f.Pads():
            q=p.GetPosition(); sz=p.GetSize()
            out["pads"][f"{r}.{p.GetNumber()}"]=[round(mm(q.x)-O,3),round(mm(q.y)-O,3),mm(sz.x),mm(sz.y),p.GetNetname(),round(p.GetOrientationDegrees())]
        bb=f.GetBoundingBox(False,False)
        out["pads"][r+".bbox"]=[mm(bb.GetX())-O,mm(bb.GetY())-O,mm(bb.GetWidth()),mm(bb.GetHeight())]
# GND 채움(앞면) 윤곽
d=[]
for z in b.Zones():
    if z.GetNetname()!="GND": continue
    for L in (pcbnew.F_Cu,):
        if not z.IsOnLayer(L): continue
        ps=z.GetFilledPolysList(L)
        for i in range(ps.OutlineCount()):
            for h in range(-1, ps.HoleCount(i)):
                c = ps.Outline(i) if h<0 else ps.Hole(i,h)
                pts=[(mm(c.CPoint(k).x)-O, mm(c.CPoint(k).y)-O) for k in range(c.PointCount())]
                d.append("M"+" L".join(f"{x:.2f},{y:.2f}" for x,y in pts)+"Z")
out["gndF"]=" ".join(d)
g=out.pop("gndF")
open(sys.argv[2],"w").write("const GEO="+json.dumps(out)+";\nconst GND_F="+json.dumps(g)+";\n")

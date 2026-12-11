#!/usr/bin/env bash
# ESP32 ↔ 화면 연결 설명 영상(../connection-guide.mp4)을 다시 만든다.
# 필요: KiCad 7(kicad-cli, pcbnew 파이썬), Node + Playwright(Chromium), ffmpeg, npm
# 기판을 고친 뒤(gen_board.py) 돌리면 영상 속 기판 그림과 구리 길도 따라 바뀐다.
set -euo pipefail
cd "$(dirname "$0")"
PCB=../moida-keyring.kicad_pcb
W=build
mkdir -p "$W/frames"
# 1) 앞면 레이어를 SVG로 뽑아 색을 입힌다 (기판 좌표 100,100 기준 42x58mm로 자름)
for L in F.Cu F.Mask F.SilkS; do
  kicad-cli pcb export svg -o "$W/$L.svg" --layers $L --black-and-white --page-size-mode 0 --exclude-drawing-sheet "$PCB" >/dev/null 2>&1
done
python3 - "$W" <<'PY'
import re, sys
W = sys.argv[1]
for L, c in (("F.Cu", "#3f8f5f"), ("F.Mask", "#d9b25a"), ("F.SilkS", "#f7f7f2")):
    s = open(f"{W}/{L}.svg").read()
    s = re.sub(r'width="[^"]*" height="[^"]*" viewBox="[^"]*"', 'width="42mm" height="58mm" viewBox="99 99 42 58"', s, 1)
    open(f"{W}/c_{L}.svg", "w").write(s.replace("#000000", c))
PY
# 2) 강조할 구리 길(SDA, SCL, 3.3V, GND) 좌표
/usr/bin/python3 dump_geo.py "$PCB" "$W/geo.js"
# 3) 글꼴 (Noto Sans KR, OFL)
[ -d "$W/node_modules/@fontsource/noto-sans-kr" ] || (cd "$W" && npm init -y >/dev/null && npm i @fontsource/noto-sans-kr >/dev/null)
for wgt in 400 700 900; do for sub in korean latin; do
  cp "$W/node_modules/@fontsource/noto-sans-kr/files/noto-sans-kr-$sub-$wgt-normal.woff2" "$W/"
done; done
# 4) 장면을 24fps로 찍어서 mp4로 묶는다
cp guide.html capture.js "$W/"
rm -f "$W"/frames/*.jpg
(cd "$W" && node capture.js)
ffmpeg -y -loglevel error -framerate 24 -i "$W/frames/%05d.jpg" -c:v libx264 -pix_fmt yuv420p -crf 22 -preset slow \
  -movflags +faststart ../connection-guide.mp4
echo "done: ../connection-guide.mp4"

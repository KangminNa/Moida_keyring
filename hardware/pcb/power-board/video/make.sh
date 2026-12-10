#!/usr/bin/env bash
# 조립 설명 영상(../assembly-guide.mp4)을 다시 만든다.
# 필요: KiCad 7(kicad-cli), Node + Playwright(Chromium), ffmpeg, npm
# 기판을 고친 뒤(gen_board.py) 이 스크립트를 돌리면 영상 속 기판 그림도 바뀐다.
set -euo pipefail
cd "$(dirname "$0")"
PCB=../moida-power.kicad_pcb
W=build
mkdir -p "$W/frames"
# 1) 기판 레이어를 SVG로 뽑아 색을 입힌다 (아랫면은 뒤집은 모습)
for L in F.Cu F.Mask F.SilkS B.Cu B.Mask B.SilkS; do
  m=""; case $L in B.*) m="--mirror";; esac
  kicad-cli pcb export svg -o "$W/$L.svg" --layers $L --black-and-white --page-size-mode 2 --exclude-drawing-sheet $m "$PCB" >/dev/null
done
for L in F.Cu B.Cu;       do sed 's/#000000/#3f8f5f/g' "$W/$L.svg" > "$W/c_$L.svg"; done
for L in F.Mask B.Mask;   do sed 's/#000000/#d9b25a/g' "$W/$L.svg" > "$W/c_$L.svg"; done
for L in F.SilkS B.SilkS; do sed 's/#000000/#f7f7f2/g' "$W/$L.svg" > "$W/c_$L.svg"; done
# 2) 글꼴 (Noto Sans KR, OFL)
[ -d "$W/node_modules/@fontsource/noto-sans-kr" ] || (cd "$W" && npm init -y >/dev/null && npm i @fontsource/noto-sans-kr >/dev/null)
for wgt in 400 700 900; do for sub in korean latin; do
  cp "$W/node_modules/@fontsource/noto-sans-kr/files/noto-sans-kr-$sub-$wgt-normal.woff2" "$W/"
done; done
# 3) 장면을 24fps로 찍어서 mp4로 묶는다
cp guide.html capture.js "$W/"
rm -f "$W"/frames/*.jpg
(cd "$W" && node capture.js)
ffmpeg -y -loglevel error -framerate 24 -i "$W/frames/%05d.jpg" -c:v libx264 -pix_fmt yuv420p -crf 22 -preset slow \
  -movflags +faststart ../assembly-guide.mp4
echo "done: ../assembly-guide.mp4"

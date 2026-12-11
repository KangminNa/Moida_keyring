// MOIDA KEY 키링 케이스 (3D 프린트용, OpenSCAD)
//
//   openscad -o top.stl    -D 'part="top"'    moida-case.scad   // 앞판: 화면 창, 버튼, 고리 (출력 자세)
//   openscad -o bottom.stl -D 'part="bottom"' moida-case.scad   // 뒷판: AAA 2개 홀더 칸 (출력 자세)
//   openscad -o oled-stand.stl -D 'part="stand"' moida-case.scad  // 화면 받침대 (출력 자세)
//   openscad -o assembly.stl -D 'part="assembly"' moida-case.scad  // 확인용(조립 상태)
//
// 좌표: 기판 왼쪽 아래 모서리가 원점, X 오른쪽, Y 위쪽(OLED 쪽), Z는 기판 윗면이 0.
// 기판 치수와 부품 위치는 ../parts.py 와 맞춘다 (y_kicad = 56 - Y).

part = "assembly";

// ---------------- 치수 (mm) ----------------
PCB_W = 40; PCB_H = 56; PCB_T = 1.0;      // 기판 두께 1.0 권장 (1.6이어도 됨: 케이스가 0.6 두꺼워질 뿐)
CLR   = 0.3;                              // 기판과 벽 사이 틈
WALL  = 1.6;
R_OUT = 3.5;                              // 바깥 모서리 둥글기
FLOOR = 1.2;                              // 뒷판 바닥
PLATE = 1.2;                              // 앞판 윗면
// 선 달린 기성품 AAA 2개 홀더 (뚜껑 없는 것). 제품마다 조금씩 다르니 산 걸 재서 고친다.
HOLDER = [25.0, 49.0, 13.0];              // 가로(X) x 세로(Y) x 높이(Z)
HOLDER_FIT = 0.4;                         // 홀더 칸 둘레 여유
BAT_GAP = HOLDER[2] + 1.6;                // 홀더 + 양면테이프 + 건전지 위로 지나가는 선(홀더 끝 → 기판 슬롯) 자리
OLED_TOP = 14.0;                          // 암 소켓 8.5 + 모듈 핀 플라스틱 2.5 + 모듈 3.0 (기판 윗면 기준)
// 화면 모듈 (1.3" I2C 4핀, 35.4 x 33.5). 핀 줄이 기판 위쪽 가장자리에서 2.0mm, 모듈 가장자리는 핀 줄에서 1.6mm 바깥.
OLED_MOD = [35.4, 33.5];
OLED_X0  = PCB_W / 2 - OLED_MOD[0] / 2;   // 모듈 왼쪽 끝
OLED_Y0  = PCB_H - 33.9;                  // 모듈 아래쪽(핀 반대쪽) 끝
OLED_BOT = OLED_TOP - 3.0;                // 모듈 기판 아랫면 높이
FOAM     = 1.0;                           // 받침대 위에 붙이는 폼 양면테이프 두께 (오차와 충격을 흡수)
LAP = 1.5;                                // 앞판·뒷판이 겹치는 높이(턱)
FIT = 0.15;                               // 끼워 맞춤 틈

Z_FLOOR = -PCB_T - BAT_GAP - FLOOR;       // 뒷판 바닥 아랫면
Z_PLATE = OLED_TOP + 0.2;                 // 앞판 윗면의 안쪽 면

// 바깥/안쪽 윤곽
IX0 = -CLR; IY0 = -CLR; IX1 = PCB_W + CLR; IY1 = PCB_H + CLR;
OX0 = IX0 - WALL; OY0 = IY0 - WALL; OX1 = IX1 + WALL; OY1 = IY1 + WALL;

// 부품 위치 (parts.py 기준)
BTN   = [7.0, PCB_H - 41.6];              // 버튼 TS-1187A (윗면 높이 1.5)
USB_X = 6.9;                              // USB-C 중심 x, 기판 아래 가장자리
SW_Y  = PCB_H - 10.0;                     // 슬라이드 스위치 중심 y, 기판 왼쪽 가장자리
WIN_C = [20.0, PCB_H - 16.6];             // OLED 유리 가운데
WIN   = [31.5, 19.0];                     // 화면 창 (128x64 표시 영역 29.4x14.7 + 여유)
LENS  = [34.0, 22.0, 0.5];                // 창 안쪽에 붙이는 투명판(선택) 자리

$fn = 48;

module rrect(x0, y0, x1, y1, r, h) {
    hull() for (x = [x0 + r, x1 - r], y = [y0 + r, y1 - r]) translate([x, y, 0]) cylinder(r = r, h = h);
}
module outer(h, grow = 0) { rrect(OX0 - grow, OY0 - grow, OX1 + grow, OY1 + grow, R_OUT + grow, h); }
module inner(h, grow = 0) { rrect(IX0 - grow, IY0 - grow, IX1 + grow, IY1 + grow, R_OUT - WALL + grow, h); }

// USB-C 플러그 몸통이 들어갈 구멍 (둥근 11.6 x 6.4, 리셉터클 중심 높이 1.6).
// 리셉터클 입구가 겉면보다 1.9mm 안쪽이라 플러그 고무 몸통까지 들어가야 끝까지 꽂힌다.
USB_CUT = [11.6, 6.4];
module usb_cut() {
    translate([USB_X, OY0 - 1, 1.6]) rotate([-90, 0, 0])
        hull() for (s = [-1, 1]) translate([s * (USB_CUT[0] - USB_CUT[1]) / 2, 0, 0]) cylinder(d = USB_CUT[1], h = WALL + CLR + 2);
}

// ---------------- 뒷판 ----------------
module bottom() {
    difference() {
        union() {
            // 바닥 + 벽 (겹침 턱 아래까지는 전체 두께)
            difference() {
                translate([0, 0, Z_FLOOR]) outer(-LAP - Z_FLOOR);
                translate([0, 0, Z_FLOOR + FLOOR]) inner(100);
            }
            // 겹침 턱: 벽 안쪽 절반만 위로 올라온다
            difference() {
                translate([0, 0, -LAP]) outer(LAP, -WALL / 2 - FIT);
                translate([0, 0, -LAP - 1]) inner(LAP + 2);
            }
            // 기판 받침: 바닥에서 기판 아랫면까지 올라오는 가장자리 1.0mm 띠.
            // 떠 있는 선반이 아니라 바닥부터 쌓이므로 서포트가 필요 없다.
            difference() {
                translate([0, 0, Z_FLOOR + FLOOR - 0.01]) inner(-PCB_T - Z_FLOOR - FLOOR + 0.01);
                translate([0, 0, Z_FLOOR]) rrect(1.0, 1.0, PCB_W - 1.0, PCB_H - 1.0, 1.5, 20);
            }
            // 홀더 자리 테두리: 바닥에서 2mm 올라온 낮은 벽. 홀더는 양면테이프로 바닥에 붙인다.
            // 뒷판을 열면 홀더가 뒷판에 붙은 채 나오고, 선(6~8cm)이 기판과 이어져 있어 그대로 건전지를 간다.
            translate([PCB_W / 2, PCB_H / 2, Z_FLOOR + FLOOR - 0.01]) difference() {
                translate([-(HOLDER[0] / 2 + HOLDER_FIT + 1.0), -(HOLDER[1] / 2 + HOLDER_FIT + 1.0), 0])
                    cube([HOLDER[0] + 2 * HOLDER_FIT + 2.0, HOLDER[1] + 2 * HOLDER_FIT + 2.0, 2.0]);
                translate([-(HOLDER[0] / 2 + HOLDER_FIT), -(HOLDER[1] / 2 + HOLDER_FIT), -1])
                    cube([HOLDER[0] + 2 * HOLDER_FIT, HOLDER[1] + 2 * HOLDER_FIT, 4]);
                // 선이 지나갈 틈 (위쪽 짧은 변 가운데)
                translate([-3, HOLDER[1] / 2 - 1, -1]) cube([6, 4, 4]);
            }
            // 끼움 돌기 (긴 변 양쪽에 2개씩)
            for (y = [PCB_H * 0.3, PCB_H * 0.7], s = [0, 1])
                translate([s ? OX1 - WALL / 2 - FIT : OX0 + WALL / 2 + FIT, y, -LAP / 2])
                    scale([1, 3, 1]) sphere(r = 0.35, $fn = 16);
        }
        usb_cut();
        // 바닥 바깥 글자
        translate([PCB_W / 2, PCB_H / 2 + 4, Z_FLOOR - 0.01]) mirror([1, 0, 0])
            linear_extrude(0.5) text("O.D", size = 9, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
        translate([PCB_W / 2, PCB_H / 2 - 9, Z_FLOOR - 0.01]) mirror([1, 0, 0])
            linear_extrude(0.5) text("MOIDA KEY", size = 3.6, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
    }
}

// ---------------- 앞판 ----------------
module top() {
    tab = [6.4, 9.0];                                  // 버튼 누름판 (한쪽이 붙은 혀 모양)
    difference() {
        union() {
            difference() {
                translate([0, 0, 0]) outer(Z_PLATE + PLATE);
                translate([0, 0, -1]) inner(Z_PLATE + 1);
            }
            // 겹침 턱: 벽 바깥 절반이 아래로 내려온다
            difference() {
                translate([0, 0, -LAP]) outer(LAP);
                translate([0, 0, -LAP - 1]) outer(LAP + 2, -WALL / 2);
            }
            // 기판 누름 기둥 4개 (모서리 빈자리). 14mm로 길어서 뿌리를 굵게(원뿔) 해 부러지지 않게 한다
            for (p = [[1.2, 1.0], [38.8, 1.0], [1.2, PCB_H - 1.2], [38.8, PCB_H - 1.2]])
                translate([p[0], p[1], 0.05]) cylinder(d1 = 1.6, d2 = 3.2, h = Z_PLATE);
            // 화면 모듈 테두리 벽: 모듈이 옆으로 밀려 핀을 꺾지 않게 세 변을 감싼다 (핀 쪽 변은 케이스 벽이 막음)
            translate([0, 0, OLED_BOT + 0.8]) difference() {
                translate([OLED_X0 - 1.25, OLED_Y0 - 1.25, 0]) cube([OLED_MOD[0] + 2.5, OLED_MOD[1] + 1.25, Z_PLATE - OLED_BOT - 0.8 + 0.01]);
                translate([OLED_X0 - 0.25, OLED_Y0 - 0.25, -1]) cube([OLED_MOD[0] + 0.5, OLED_MOD[1] + 2, 20]);
            }
            // 버튼 누름 막대 (버튼 윗면 1.5 + 틈 0.2 → 앞판). 길어서 끝은 가늘고 뿌리는 굵게
            translate([BTN[0], BTN[1], 1.7]) cylinder(d1 = 2.4, d2 = 3.6, h = Z_PLATE - 1.7 + 0.01);
            // 열쇠고리 귀
            translate([PCB_W / 2, OY1, 0]) difference() {
                hull() {
                    translate([-6, -2, 0]) cube([12, 2, Z_PLATE + PLATE]);
                    translate([0, 3.6, 0]) cylinder(r = 4.2, h = Z_PLATE + PLATE);
                }
                translate([0, 3.6, -1]) cylinder(d = 3.4, h = 20);
            }
        }
        // 화면 창 (바깥쪽으로 0.8mm 모따기)
        translate([WIN_C[0], WIN_C[1], Z_PLATE - 0.01]) hull() {
            translate([0, 0, 0.6]) linear_extrude(0.01) square(WIN, center = true);
            translate([0, 0, PLATE + 0.02]) linear_extrude(0.01) square([WIN[0] + 1.6, WIN[1] + 1.6], center = true);
            linear_extrude(0.61) square(WIN, center = true);
        }
        // 투명판 자리 (안쪽 0.5mm 홈)
        translate([WIN_C[0] - LENS[0] / 2, WIN_C[1] - LENS[1] / 2, Z_PLATE - 0.01]) cube([LENS[0], LENS[1], LENS[2] + 0.01]);
        // 버튼 혀: U자 틈 0.6mm (위쪽이 붙어 있어 휘어진다)
        translate([BTN[0], BTN[1], Z_PLATE - 0.5]) difference() {
            translate([-tab[0] / 2 - 0.6, -tab[1] / 2 - 0.6, 0]) cube([tab[0] + 1.2, tab[1] + 0.6, 5]);
            translate([-tab[0] / 2, -tab[1] / 2, -1]) cube([tab[0], tab[1] + 1, 7]);
        }
        usb_cut();
        // 전원 스위치 손잡이 길 (왼쪽 벽, 기판 윗면~2.0mm)
        translate([OX0 - 1, SW_Y - 3.3, -0.2]) cube([WALL + 2, 6.6, 2.2]);
        // 앞판 턱 안쪽의 끼움 홈
        for (y = [PCB_H * 0.3, PCB_H * 0.7], s = [0, 1])
            translate([s ? OX1 - WALL / 2 - FIT : OX0 + WALL / 2 + FIT, y, -LAP / 2])
                scale([1, 3, 1]) sphere(r = 0.45, $fn = 16);
        // 버튼 혀 위의 오목한 점 (손끝으로 찾기). 튀어나오면 엎어서 출력할 때 바닥에 걸리므로 파 넣는다
        translate([BTN[0], BTN[1], Z_PLATE + PLATE - 0.4]) cylinder(d1 = 2.0, d2 = 3.0, h = 0.41);
    }
}

// ---------------- 화면 받침대 ----------------
// 화면 모듈의 핀 반대쪽 두 모서리를 아래에서 받친다. 기판 위에 올려놓고 화면을 꽂으면
// 앞판이 화면을 누르고, 화면이 받침대를 누르고, 받침대가 기판을 눌러서 셋이 함께 고정된다.
// 발은 부품이 없는 빈자리(왼쪽 x 4.5~6.1, 오른쪽 x 34.5~36.5)에 서고, 가로대는 부품 위 3mm로 지나간다.
module stand() {
    h = OLED_BOT - FOAM;                                   // 받침 윗면 (폼테이프 1mm를 붙이면 모듈 아랫면에 닿음)
    yk = function(k) PCB_H - k;                            // KiCad y → 케이스 y
    feet = [[4.5, 6.1, 29.0, 32.6], [34.5, 36.5, 27.2, 32.6]];   // KiCad x0, x1, y0, y1
    pads = [[OLED_X0 + 0.6, 6.4, 30.0, 33.4], [33.6, OLED_X0 + OLED_MOD[0] - 0.6, 30.0, 33.4]];
    for (f = feet) translate([f[0], yk(f[3]), 0]) cube([f[1] - f[0], f[3] - f[2], h]);
    for (p = pads) translate([p[0], yk(p[3]), h - 1.6]) cube([p[1] - p[0], p[3] - p[2], 1.6]);
    // 가로대: 두 다리를 잇는다 (기판 부품 최대 1.75mm 위로 1.2mm 여유)
    translate([4.5, yk(32.0), 3.0]) cube([36.5 - 4.5, 1.8, 1.6]);
}

// 출력 자세: 앞판은 윗면(화면 창)을 바닥에, 뒷판은 바닥면을 바닥에 둔다. 둘 다 서포트 없음.
if (part == "top") translate([0, 0, Z_PLATE + PLATE]) rotate([180, 0, 0]) top();
else if (part == "bottom") translate([0, 0, -Z_FLOOR]) bottom();
else if (part == "stand") translate([0, 0, OLED_BOT - FOAM]) rotate([180, 0, 0]) stand();   // 받침 윗면을 바닥에
else if (part == "stand_asm") stand();
else if (part == "top_asm") top();          // 조립 좌표 그대로 (렌더용)
else if (part == "bottom_asm") bottom();
else { color("#e9e6df") bottom(); color("#3a45b8", 0.9) top(); color("#ff8a00") stand(); }

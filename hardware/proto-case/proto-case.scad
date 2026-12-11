// MOIDA KEY 시제품 v0 케이스: ESP32-DevKitC(38핀, 아래 핀헤더 있음) + 1.3" OLED 모듈
//
//   openscad -o top.stl    -D 'part="top"'    proto-case.scad   // 앞판: 화면 창, 고리 (출력 자세)
//   openscad -o bottom.stl -D 'part="bottom"' proto-case.scad   // 뒷판: DevKit 받침, USB 구멍 (출력 자세)
//
// 좌표: X = DevKit 길이 방향(USB 쪽 끝이 0), Y = 폭, Z = DevKit 기판 아랫면이 0.
// 보드는 제조사마다 조금씩 다르다. 출력 전에 자로 재서 아래 "재서 맞출 값"을 고친다.

part = "assembly";

// ---------- 재서 맞출 값 (mm) ----------
DK_L = 55.2;        // DevKit 기판 길이 (DevKitC 정품 54.4, 호환품 55 안팎)
DK_W = 28.2;        // DevKit 기판 폭
PIN_BELOW = 8.6;    // 기판 아랫면에서 아래 핀 끝까지
TOP_PARTS = 3.4;    // 기판 윗면에서 가장 높은 부품(ESP32 모듈·USB)까지
OL_L = 33.5;        // OLED 모듈 기판: 핀 쪽 가장자리에서 반대쪽까지
OL_W = 35.4;        // OLED 모듈 기판 폭
OL_GLASS = 1.6;     // OLED 기판 윗면에서 유리 윗면까지
WIN_FROM_PIN = 16.2;// OLED 핀 쪽 가장자리에서 화면 가운데까지

// ---------- 설계 값 ----------
PCB_T = 1.6; OL_T = 1.2;
OL_BACK = 1.5;      // OLED 뒷면 부품·납땜 높이
WIRE_GAP = 3.5;     // DevKit 부품과 OLED 뒷면 사이 (전선 4가닥이 지나감)
CLR = 0.4; WALL = 1.6; FLOOR = 1.2; PLATE = 1.2; R_OUT = 3.5; LAP = 1.5; FIT = 0.15;
WIN = [17.0, 31.5]; // 창 크기 (X, Y). 화면의 긴 변(29.4)이 케이스 폭(Y) 방향이다 (표시 영역 14.7 x 29.4 + 여유)

IN_W  = max(DK_W, OL_W) + 2 * CLR;
DK_Y0 = (IN_W - DK_W) / 2;                      // DevKit을 폭 가운데에 둔다
Z_FLOOR_TOP = -PIN_BELOW - 0.4;
Z_BOT = Z_FLOOR_TOP - FLOOR;
Z_OL_BOT = PCB_T + TOP_PARTS + WIRE_GAP + OL_BACK;
Z_GLASS = Z_OL_BOT + OL_T + OL_GLASS;
Z_PLATE_IN = Z_GLASS + 0.1;
Z_TOP = Z_PLATE_IN + PLATE;
Z_SPLIT = 0;                                    // 앞판·뒷판이 나뉘는 높이 = DevKit 아랫면

IX0 = -CLR; IX1 = DK_L + CLR; IY0 = 0; IY1 = IN_W;
OX0 = IX0 - WALL; OX1 = IX1 + WALL; OY0 = IY0 - WALL; OY1 = IY1 + WALL;
OL_X1 = IX1 - 0.3; OL_X0 = OL_X1 - OL_L;       // OLED는 안테나 쪽 끝, 핀이 끝(고리) 쪽
OL_Y0 = (IN_W - OL_W) / 2;
WIN_C = [OL_X1 - WIN_FROM_PIN, IN_W / 2];

USB_Z = PCB_T + 1.5;                            // 마이크로 USB 중심 높이
USB_CUT = [12.0, 8.0];                          // 플러그 몸통이 들어갈 구멍 (폭, 높이)

$fn = 48;
module rrect(x0, y0, x1, y1, r, h) {
    hull() for (x = [x0 + r, x1 - r], y = [y0 + r, y1 - r]) translate([x, y, 0]) cylinder(r = r, h = h);
}
module outer(h, g = 0) { rrect(OX0 - g, OY0 - g, OX1 + g, OY1 + g, R_OUT + g, h); }
module inner(h, g = 0) { rrect(IX0 - g, IY0 - g, IX1 + g, IY1 + g, R_OUT - WALL + g, h); }
module usb_cut() {
    translate([OX0 - 1, IN_W / 2, USB_Z]) rotate([0, 90, 0])
        hull() for (s = [-1, 1]) translate([0, s * (USB_CUT[0] - USB_CUT[1]) / 2, 0]) cylinder(d = USB_CUT[1], h = WALL + CLR + 2);
}
module bumps(r) {
    for (x = [DK_L * 0.25, DK_L * 0.75], s = [0, 1])
        translate([x, s ? OY1 - WALL / 2 - FIT : OY0 + WALL / 2 + FIT, Z_SPLIT - LAP / 2]) scale([3, 1, 1]) sphere(r = r, $fn = 16);
}

// ---------------- 뒷판: DevKit이 핀을 아래로 하고 앉는 통 ----------------
module bottom() {
    difference() {
        union() {
            difference() { translate([0, 0, Z_BOT]) outer(Z_SPLIT - LAP - Z_BOT); translate([0, 0, Z_FLOOR_TOP]) inner(100); }
            difference() { translate([0, 0, Z_SPLIT - LAP]) outer(LAP, -WALL / 2 - FIT); translate([0, 0, -50]) inner(100); }
            // DevKit 받침: 짧은 두 변 아래에 바닥부터 올라오는 턱 (핀이 바닥에 닿지 않게 기판을 받친다)
            for (x = [IX0, DK_L - 1.6]) translate([x, DK_Y0, Z_FLOOR_TOP - 0.01]) cube([1.6 + CLR, DK_W, -Z_FLOOR_TOP + 0.01]);
            bumps(0.35);
        }
        usb_cut();
        translate([DK_L / 2, IN_W / 2, Z_BOT - 0.01]) mirror([1, 0, 0]) linear_extrude(0.5)
            text("MOIDA KEY v0", size = 4, font = "Liberation Sans:style=Bold", halign = "center", valign = "center");
    }
}

// ---------------- 앞판: 화면 창, OLED 틀, 고리 ----------------
module top() {
    difference() {
        union() {
            difference() { translate([0, 0, Z_SPLIT]) outer(Z_TOP - Z_SPLIT); translate([0, 0, Z_SPLIT - 1]) inner(Z_PLATE_IN - Z_SPLIT + 1); }
            difference() { translate([0, 0, Z_SPLIT - LAP]) outer(LAP); translate([0, 0, Z_SPLIT - LAP - 1]) outer(LAP + 2, -WALL / 2); }
            // OLED 틀: 모듈이 아래에서 쏙 들어가 유리가 앞판 안쪽에 닿는다 (양면테이프로 고정)
            translate([0, 0, Z_OL_BOT]) difference() {
                rrect(OL_X0 - 1.2, OL_Y0 - 1.2, OL_X1 + 0.3, OL_Y0 + OL_W + 1.2, 1, Z_PLATE_IN - Z_OL_BOT + 0.01);
                translate([0, 0, -1]) rrect(OL_X0 - 0.2, OL_Y0 - 0.2, OL_X1 + 1, OL_Y0 + OL_W + 0.2, 0.5, 10);
            }
            // DevKit 누름 기둥: USB 쪽 모서리 2개 (안테나 쪽은 OLED 틀 아래라 기둥 대신 틀이 누른다)
            for (y = [DK_Y0 + 1.4, DK_Y0 + DK_W - 1.4]) translate([1.2, y, PCB_T]) cylinder(d = 2.2, h = Z_PLATE_IN - PCB_T + 0.01);
            // 안테나 쪽은 위에 OLED가 있어 기둥을 못 내리므로, 옆벽에서 나온 턱이 기판 가장자리 1mm를 누른다
            // 엎어서 출력할 때 공중에 뜨지 않도록 벽 쪽으로 45도 경사를 준 쐐기 모양
            for (s = [0, 1]) {
                d = DK_Y0 + 1.0 - IY0 + 0.5;            // 벽에서 튀어나온 깊이
                yw = s ? IY1 + 0.5 - 0.6 : IY0 - 0.5;   // 벽에 붙는 얇은 판 위치
                yb = s ? DK_Y0 + DK_W - 1.0 : IY0 - 0.5;
                hull() {
                    translate([DK_L - 2.2, yb, PCB_T]) cube([IX1 - (DK_L - 2.2) + 0.5, d, 2.9]);
                    translate([DK_L - 2.2, yw, PCB_T]) cube([IX1 - (DK_L - 2.2) + 0.5, 0.6, 2.9 + d]);
                }
            }
            // 열쇠고리 귀
            translate([OX1, IN_W / 2, Z_TOP - 4]) difference() {
                hull() { translate([-2, -6, 0]) cube([2, 12, 4]); translate([3.6, 0, 0]) cylinder(r = 4.2, h = 4); }
                translate([3.6, 0, -1]) cylinder(d = 3.4, h = 10);
            }
        }
        // 화면 창 (바깥으로 모따기)
        translate([WIN_C[0], WIN_C[1], Z_PLATE_IN - 0.01]) hull() {
            linear_extrude(0.6) square(WIN, center = true);
            translate([0, 0, PLATE + 0.01]) linear_extrude(0.02) square([WIN[0] + 1.6, WIN[1] + 1.6], center = true);
        }
        usb_cut();
        bumps(0.45);
    }
}

if (part == "top") translate([0, 0, Z_TOP]) rotate([180, 0, 0]) top();
else if (part == "bottom") translate([0, 0, -Z_BOT]) bottom();
else if (part == "top_asm") top();
else if (part == "bottom_asm") bottom();
else if (part == "info") echo(OUTER = [OX1 - OX0, OY1 - OY0, Z_TOP - Z_BOT], Z_TOP = Z_TOP, Z_BOT = Z_BOT, Z_OL_BOT = Z_OL_BOT);
else {
    color("#e9e6df") bottom();
    color("#3a45b8", 0.6) top();
    color("#1b1b1b") translate([0, DK_Y0, 0]) cube([DK_L, DK_W, PCB_T]);
    color("#1f4fb5") translate([OL_X0, OL_Y0, Z_OL_BOT]) cube([OL_L, OL_W, OL_T]);
}

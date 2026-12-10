#pragma once

#include <stdbool.h>
#include <stdint.h>

/* 128x64 흑백 프레임버퍼에 그리는 함수들. 화면 장치와 무관하다(PC에서도 컴파일됨).
 * 메모리 배치는 SH1106/SSD1306과 같은 "페이지" 형식: 바이트 하나 = 세로 8픽셀. */

#define GFX_W 128
#define GFX_H 64
#define GFX_FB_SIZE (GFX_W * GFX_H / 8)

extern uint8_t gfx_fb[GFX_FB_SIZE];

void gfx_clear(void);
void gfx_pixel(int x, int y, bool on);
void gfx_fill_rect(int x, int y, int w, int h, bool on);
void gfx_hline(int x, int y, int w, bool on);

/* 원 채우기. x가 xmin보다 작은 픽셀은 건너뛴다(반원 그리기용, 전체는 INT16_MIN). */
void gfx_fill_circle(int cx, int cy, int r, bool on, int xmin);

/* ---- 글자 (5x7 ASCII 글꼴) ----
 * scale 1 = 글자 칸 6x8, scale 2 = 12x16 ...
 * UTF-8 문자열을 받는다. 한글 등 글꼴에 없는 글자는 '?'로, '°'와 '℃'는 기호로 바꾼다.
 * (한글 글꼴은 다음 단계) */

#define GFX_GLYPH_MAX 64

/* 문자열을 글꼴 글자 번호 배열로 바꾸고 개수를 돌려준다. */
int gfx_glyphs(const char *s, uint8_t *out, int max);

/* 글자 번호 배열을 그린다. 그린 다음의 x를 돌려준다. */
int gfx_draw_glyphs(int x, int y, const uint8_t *g, int n, int scale, bool on);

int gfx_text_width(const char *s, int scale);

/* max_w 안에 들어가는 만큼만 그린다. 잘리면 끝을 ".."으로. */
void gfx_text(int x, int y, const char *s, int scale, int max_w, bool on);

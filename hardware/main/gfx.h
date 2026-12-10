#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "oled_font.h"

/* 128x64 1비트 화면 버퍼와 글자 그리기. 웹 moida_web/front/src/core/display/bitmap.ts와 같은 규칙.
 * 버퍼는 OLED 메모리 배치 그대로: 8줄씩 묶은 page 8개 x 128열, 바이트의 bit0 = 위쪽. */

#define GFX_W 128
#define GFX_H 64

typedef struct {
    uint8_t buf[GFX_W * GFX_H / 8];
} gfx_t;

typedef enum { ALIGN_LEFT, ALIGN_CENTER, ALIGN_RIGHT } gfx_align_t;

#define GFX_NO_MAX (-1)
#define GFX_LINE_MAX 160    /* 한 줄 글자 버퍼 (UTF-8 바이트) */

void gfx_clear(gfx_t *g);
void gfx_set(gfx_t *g, int x, int y, int v);
void gfx_fill(gfx_t *g, int x, int y, int w, int h, int v);
void gfx_hline(gfx_t *g, int x, int y, int w);

int  gfx_text_width(const char *s, font_id_t f);

/* maxw 안에 들어가게 말줄임(…)한 글자를 out에 */
void gfx_fit(const char *s, font_id_t f, int maxw, char *out, size_t cap);

/* y = 줄 위쪽. x = 왼쪽 끝 / 가운데 / 오른쪽 끝. maxw를 넘으면 말줄임. color 0 = 꺼진 점으로(반전 상자 안). 그린 폭을 돌려준다 */
int  gfx_text(gfx_t *g, const char *s, int x, int y, font_id_t f, gfx_align_t align, int maxw, int color);

/* 단어 단위 줄바꿈 (한글은 글자 단위로도 끊음). 최대 max_lines줄, 넘치면 마지막 줄 말줄임. 줄 수를 돌려준다 */
int  gfx_wrap(const char *s, font_id_t f, int maxw, int max_lines, char out[][GFX_LINE_MAX]);

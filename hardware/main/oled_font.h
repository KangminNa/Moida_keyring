#pragma once

#include <stdbool.h>
#include <stdint.h>

/* OLED 글꼴 (docs/SCREENS.md §2). 데이터는 fonts/moida_fonts.bin (tools/gen_font.py가 Galmuri BDF에서 만든다).
 *  S  줄 10px  Galmuri9   상태줄·하단줄
 *  M  줄 12px  Galmuri11  본문
 *  L  줄 16px  Galmuri14  짧은 강조
 *  XL 줄 32px  Galmuri14 2배  분·기온·D-day·시계 */

typedef enum { FONT_S, FONT_M, FONT_L, FONT_XL } font_id_t;

typedef struct {
    const uint8_t *bits;    /* w*h 비트, 행 우선, MSB부터 (배율 적용 전 크기) */
    uint8_t w, h;
    uint8_t scale;          /* 1, XL은 2: 점 하나를 scale x scale로 그린다 */
    int16_t x;              /* 펜 위치에서 왼쪽 여백 (px, 배율 적용 후) */
    int16_t top;            /* 줄 위에서 글자 윗줄까지 (px, 배율 적용 후) */
    int16_t adv;            /* 다음 글자까지 (px, 배율 적용 후) */
} glyph_t;

bool font_init(void);
int  font_line_height(font_id_t f);

/* 없는 글자는 '?'로 바꿔 돌려준다 (그것도 없으면 false) */
bool font_glyph(font_id_t f, uint32_t cp, glyph_t *g);

/* UTF-8 한 글자를 읽고 다음 위치를 돌려준다. 잘못된 바이트는 U+FFFD */
const char *utf8_next(const char *s, uint32_t *cp);

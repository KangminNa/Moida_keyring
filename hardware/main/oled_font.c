#include "oled_font.h"

#include <string.h>
#include "esp_log.h"

static const char *TAG = "font";

extern const uint8_t fonts_bin_start[] asm("_binary_moida_fonts_bin_start");
extern const uint8_t fonts_bin_end[] asm("_binary_moida_fonts_bin_end");

#define HANGUL_FIRST 0xAC00
#define HANGUL_LAST  0xD7A3
#define XL_BASELINE  29     /* XL 줄(32px)에서 기준선 위치: 숫자가 y+1 ~ y+28 (아래 글자와 1px 띄움) */

typedef struct {
    const uint8_t *base;
    uint8_t line_h, baseline;
    uint8_t cw, ch, cadv, cbytes;   /* 한글 칸 */
    int8_t  cx, ctop;
    uint16_t count;                 /* 기타 글자 수 */
    const uint8_t *index;           /* 12바이트씩 */
    const uint8_t *hangul;
    const uint8_t *other;
} font_t;

static font_t s_fonts[3];
static bool s_ok;

static uint16_t rd16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }
static uint32_t rd32(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

bool font_init(void)
{
    const uint8_t *d = fonts_bin_start;
    size_t len = fonts_bin_end - fonts_bin_start;
    if (len < 20 || memcmp(d, "MKF1", 4) != 0 || d[4] < 3) {
        ESP_LOGE(TAG, "font data missing or invalid (%u bytes)", (unsigned)len);
        return false;
    }
    for (int i = 0; i < 3; i++) {
        const uint8_t *f = d + rd32(d + 8 + 4 * i);
        font_t *t = &s_fonts[i];
        t->base = f;
        t->line_h = f[0];
        t->baseline = f[1];
        t->cw = f[2];
        t->ch = f[3];
        t->cx = (int8_t)f[4];
        t->ctop = (int8_t)f[5];
        t->cadv = f[6];
        t->cbytes = f[7];
        t->count = rd16(f + 8);
        t->index = f + 20;
        t->hangul = f + rd32(f + 12);
        t->other = f + rd32(f + 16);
    }
    s_ok = true;
    ESP_LOGI(TAG, "fonts ready (%u KB)", (unsigned)(len / 1024));
    return true;
}

int font_line_height(font_id_t f)
{
    static const uint8_t H[] = { 10, 12, 16, 32 };
    return H[f];
}

static bool lookup(const font_t *t, uint32_t cp, glyph_t *g)
{
    if (cp >= HANGUL_FIRST && cp <= HANGUL_LAST) {
        g->bits = t->hangul + (size_t)(cp - HANGUL_FIRST) * t->cbytes;
        g->w = t->cw;
        g->h = t->ch;
        g->x = t->cx;
        g->top = t->ctop;
        g->adv = t->cadv;
        return true;
    }
    if (cp > 0xFFFF) {
        return false;
    }
    int lo = 0, hi = t->count - 1;
    while (lo <= hi) {
        int mid = (lo + hi) / 2;
        const uint8_t *e = t->index + mid * 12;
        uint16_t c = rd16(e);
        if (c == cp) {
            g->w = e[2];
            g->h = e[3];
            g->x = (int8_t)e[4];
            g->top = (int8_t)e[5];
            g->adv = e[6];
            g->bits = t->other + rd32(e + 8);
            return true;
        }
        if (c < cp) {
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    return false;
}

bool font_glyph(font_id_t f, uint32_t cp, glyph_t *g)
{
    if (!s_ok) {
        return false;
    }
    const font_t *t = &s_fonts[f == FONT_XL ? FONT_L : f];
    if (cp == 0xA0 || cp == 0x3000) {
        cp = ' ';
    }
    if (!lookup(t, cp, g) && !lookup(t, '?', g)) {
        return false;
    }
    g->scale = 1;
    if (f == FONT_XL) {
        /* L 글자를 2배로: 기준선을 XL 줄의 30px에 맞춘다 */
        g->scale = 2;
        g->top = (int16_t)(XL_BASELINE - (t->baseline - g->top) * 2);
        g->x *= 2;
        g->adv *= 2;
    }
    return true;
}

const char *utf8_next(const char *s, uint32_t *cp)
{
    const uint8_t *p = (const uint8_t *)s;
    uint32_t c = p[0];
    int n = 0;
    if (c < 0x80) {
        n = 0;
    } else if ((c & 0xE0) == 0xC0) {
        c &= 0x1F;
        n = 1;
    } else if ((c & 0xF0) == 0xE0) {
        c &= 0x0F;
        n = 2;
    } else if ((c & 0xF8) == 0xF0) {
        c &= 0x07;
        n = 3;
    } else {
        *cp = 0xFFFD;
        return s + 1;
    }
    for (int i = 1; i <= n; i++) {
        if ((p[i] & 0xC0) != 0x80) {
            *cp = 0xFFFD;
            return s + i;
        }
        c = (c << 6) | (p[i] & 0x3F);
    }
    *cp = c;
    return s + 1 + n;
}

#include "gfx.h"

#include <stdio.h>
#include <string.h>

#define ELLIPSIS "\xE2\x80\xA6"   /* … */

void gfx_clear(gfx_t *g)
{
    memset(g->buf, 0, sizeof(g->buf));
}

void gfx_set(gfx_t *g, int x, int y, int v)
{
    if (x < 0 || y < 0 || x >= GFX_W || y >= GFX_H) {
        return;
    }
    uint8_t *b = &g->buf[(y >> 3) * GFX_W + x];
    if (v) {
        *b |= (uint8_t)(1 << (y & 7));
    } else {
        *b &= (uint8_t)~(1 << (y & 7));
    }
}

void gfx_fill(gfx_t *g, int x, int y, int w, int h, int v)
{
    for (int j = 0; j < h; j++) {
        for (int i = 0; i < w; i++) {
            gfx_set(g, x + i, y + j, v);
        }
    }
}

void gfx_hline(gfx_t *g, int x, int y, int w)
{
    gfx_fill(g, x, y, w, 1, 1);
}

int gfx_text_width(const char *s, font_id_t f)
{
    int w = 0;
    glyph_t gl;
    while (*s) {
        uint32_t cp;
        s = utf8_next(s, &cp);
        if (cp == '\t' || cp == '\n') {
            cp = ' ';
        }
        if (font_glyph(f, cp, &gl)) {
            w += gl.adv;
        }
    }
    return w;
}

/* 마지막 글자를 지운다 (UTF-8) */
static void pop_char(char *s)
{
    size_t n = strlen(s);
    while (n > 0) {
        n--;
        if (((uint8_t)s[n] & 0xC0) != 0x80) {
            break;
        }
    }
    s[n] = '\0';
}

static void trim_end(char *s)
{
    size_t n = strlen(s);
    while (n > 0 && s[n - 1] == ' ') {
        s[--n] = '\0';
    }
}

void gfx_fit(const char *s, font_id_t f, int maxw, char *out, size_t cap)
{
    snprintf(out, cap, "%s", s);
    if (maxw < 0 || gfx_text_width(out, f) <= maxw) {
        return;
    }
    char tmp[GFX_LINE_MAX + 4];
    while (out[0]) {
        pop_char(out);
        snprintf(tmp, sizeof(tmp), "%s", out);
        trim_end(tmp);
        strncat(tmp, ELLIPSIS, sizeof(tmp) - strlen(tmp) - 1);
        if (gfx_text_width(tmp, f) <= maxw) {
            snprintf(out, cap, "%s", tmp);
            return;
        }
    }
    out[0] = '\0';
}

int gfx_text(gfx_t *g, const char *s, int x, int y, font_id_t f, gfx_align_t align, int maxw, int color)
{
    if (!s || !*s) {
        return 0;
    }
    char t[GFX_LINE_MAX];
    gfx_fit(s, f, maxw, t, sizeof(t));
    int w = gfx_text_width(t, f);
    /* 가운데: 웹 Math.round(x - w/2)와 같은 값 */
    int pen = align == ALIGN_CENTER ? x - w / 2 : align == ALIGN_RIGHT ? x - w : x;
    const char *p = t;
    glyph_t gl;
    while (*p) {
        uint32_t cp;
        p = utf8_next(p, &cp);
        if (cp == '\t' || cp == '\n') {
            cp = ' ';
        }
        if (!font_glyph(f, cp, &gl)) {
            continue;
        }
        int sc = gl.scale;
        int gx = pen + gl.x, gy = y + gl.top;
        for (int j = 0; j < gl.h; j++) {
            for (int i = 0; i < gl.w; i++) {
                int bit = j * gl.w + i;
                if (gl.bits[bit >> 3] & (0x80 >> (bit & 7))) {
                    if (sc == 1) {
                        gfx_set(g, gx + i, gy + j, color);
                    } else {
                        gfx_fill(g, gx + i * sc, gy + j * sc, sc, sc, color);
                    }
                }
            }
        }
        pen += gl.adv;
    }
    return w;
}

/* 앞뒤 공백을 뺀 줄을 out에 더한다 (빈 줄은 버림) */
static void push_line(char out[][GFX_LINE_MAX], int *n, int cap, const char *s, size_t len)
{
    while (len > 0 && *s == ' ') {
        s++;
        len--;
    }
    while (len > 0 && s[len - 1] == ' ') {
        len--;
    }
    if (len == 0 || *n >= cap) {
        if (len > 0) {
            (*n)++;   /* 넘친 줄 수만 센다 (말줄임 판단) */
        }
        return;
    }
    if (len >= GFX_LINE_MAX) {
        len = GFX_LINE_MAX - 1;
    }
    memcpy(out[*n], s, len);
    out[*n][len] = '\0';
    (*n)++;
}

int gfx_wrap(const char *s, font_id_t f, int maxw, int max_lines, char out[][GFX_LINE_MAX])
{
    /* 넘친 줄을 알기 위해 한 줄 더 담는다 */
    char lines[8][GFX_LINE_MAX];
    int cap = max_lines + 1 > 8 ? 8 : max_lines + 1;
    int n = 0;
    char cur[GFX_LINE_MAX] = "";
    size_t cur_len = 0;
    const char *p = s;
    while (1) {
        uint32_t cp;
        const char *q = *p ? utf8_next(p, &cp) : p;
        if (!*p || cp == '\n') {
            push_line(lines, &n, cap, cur, cur_len);
            cur_len = 0;
            cur[0] = '\0';
            if (!*p) {
                break;
            }
            p = q;
            continue;
        }
        size_t clen = (size_t)(q - p);
        char next[GFX_LINE_MAX];
        if (cur_len + clen >= sizeof(next)) {
            break;
        }
        memcpy(next, cur, cur_len);
        memcpy(next + cur_len, p, clen);
        next[cur_len + clen] = '\0';
        if (gfx_text_width(next, f) <= maxw) {
            memcpy(cur, next, cur_len + clen + 1);
            cur_len += clen;
        } else {
            char *sp = strrchr(cur, ' ');
            if (sp && sp != cur && cp != ' ') {
                /* 공백에서 끊어 단어를 통째로 다음 줄로 */
                push_line(lines, &n, cap, cur, (size_t)(sp - cur));
                char rest[GFX_LINE_MAX];
                snprintf(rest, sizeof(rest), "%s", sp + 1);
                size_t rl = strlen(rest);
                memcpy(cur, rest, rl);
                memcpy(cur + rl, p, clen);
                cur_len = rl + clen;
                cur[cur_len] = '\0';
            } else {
                push_line(lines, &n, cap, cur, cur_len);
                if (cp == ' ') {
                    cur_len = 0;
                } else {
                    memcpy(cur, p, clen);
                    cur_len = clen;
                }
                cur[cur_len] = '\0';
            }
        }
        p = q;
    }
    int shown = n > max_lines ? max_lines : n;
    for (int i = 0; i < shown; i++) {
        memcpy(out[i], lines[i], GFX_LINE_MAX);
    }
    if (n > max_lines && shown > 0) {
        char t[GFX_LINE_MAX + 4];
        snprintf(t, sizeof(t), "%s" ELLIPSIS, lines[shown - 1]);
        gfx_fit(t, f, maxw, out[shown - 1], GFX_LINE_MAX);
    }
    return shown;
}

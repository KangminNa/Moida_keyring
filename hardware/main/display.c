#include "display.h"

#include <stdio.h>
#include <string.h>
#include "gfx.h"
#include "sh1106.h"

/* ---- 128x64 OLED (SH1106) 구현 ----
 * 레이아웃은 docs/SCREENS.md §1을 따른다.
 *   상태줄 y 1~8 (제목) / 구분선 y 11 / 본문 y 14~50 / 하단줄 y 55~62
 * 지금은 ASCII 글꼴만 있어 한글은 '?'로 나온다 (한글 글꼴은 다음 단계). */

#define MARGIN    4
#define INNER_W   (GFX_W - MARGIN * 2)
#define BODY_TOP  14
#define BODY_BOT  52
#define FOOT_Y    55

static uint8_t s_shown[GFX_FB_SIZE];
static bool s_has_shown;

void display_init(void)
{
    sh1106_init();
    s_has_shown = false;
}

uint8_t display_type(void)
{
    return DISPLAY_TYPE_OLED12864;
}

/* 바뀐 경우에만 화면으로 보낸다 (I2C 전송 약 25ms 절약, 깜빡임 방지) */
static void present(void)
{
    if (s_has_shown && memcmp(s_shown, gfx_fb, GFX_FB_SIZE) == 0) {
        return;
    }
    sh1106_flush(gfx_fb);
    memcpy(s_shown, gfx_fb, GFX_FB_SIZE);
    s_has_shown = true;
}

static void status_bar(const char *label)
{
    gfx_text(MARGIN, 1, label, 1, INNER_W, true);
    gfx_hline(0, 11, GFX_W, true);
}

static void footer(const char *s)
{
    if (s && *s) {
        gfx_text(MARGIN, FOOT_Y, s, 1, INNER_W, true);
    }
}

/* 가로 폭에 맞는 가장 큰 배율 */
static int fit_scale(const char *s, int max_scale)
{
    for (int sc = max_scale; sc > 1; sc--) {
        if (gfx_text_width(s, sc) <= INNER_W) {
            return sc;
        }
    }
    return 1;
}

static void center_text(int y, const char *s, int scale)
{
    int w = gfx_text_width(s, scale);
    int x = w < INNER_W ? (GFX_W - w) / 2 : MARGIN;
    gfx_text(x, y, s, scale, INNER_W, true);
}

/* 긴 글을 여러 줄로 나눈다 (글자 단위, 최대 lines줄). */
static void wrap_text(int y, const char *s, int lines)
{
    uint8_t g[GFX_GLYPH_MAX];
    int n = gfx_glyphs(s, g, GFX_GLYPH_MAX);
    int per = (INNER_W + 1) / 6;
    for (int i = 0; i < lines && n > 0; i++) {
        int take = n < per ? n : per;
        gfx_draw_glyphs(MARGIN, y + i * 10, g + i * per, take, 1, true);
        n -= take;
    }
}

static void render_text(const widget_t *w)
{
    status_bar(w->title);
    int sc = fit_scale(w->value, 2);
    if (sc >= 2) {
        center_text(BODY_TOP + 10, w->value, sc);
    } else {
        wrap_text(BODY_TOP + 2, w->value, 4);
    }
}

static void render_big(const widget_t *w)
{
    status_bar(w->title);
    int sc = fit_scale(w->value, 4);
    int h = 7 * sc;
    center_text(BODY_TOP + (BODY_BOT - BODY_TOP - h) / 2, w->value, sc);
    footer(w->sub);
}

/* 큰 숫자 + 작은 단위를 가운데 정렬 ("3" "min") */
static void big_with_unit(const char *num, const char *unit)
{
    int sc = fit_scale(num, 4);
    int nw = gfx_text_width(num, sc);
    int uw = unit[0] ? 4 + gfx_text_width(unit, 1) : 0;
    int x = (GFX_W - nw - uw) / 2;
    int y = BODY_TOP + (BODY_BOT - BODY_TOP - 7 * sc) / 2;
    gfx_text(x, y, num, sc, INNER_W, true);
    if (unit[0]) {
        gfx_text(x + nw + 4, y + 7 * sc - 7, unit, 1, INNER_W, true);   /* 숫자 아랫줄에 맞춤 */
    }
}

static void render_countdown(const widget_t *w, uint32_t now)
{
    char num[16];
    const char *unit = "";
    status_bar(w->title);

    if (now == 0 || w->target == 0) {
        snprintf(num, sizeof(num), "--");             /* 시계 미동기화 */
    } else if (w->target <= now) {
        snprintf(num, sizeof(num), "NOW");
    } else {
        uint32_t left = w->target - now;
        if (left < 60) {
            snprintf(num, sizeof(num), "%lu", (unsigned long)left);
            unit = "sec";
        } else if (left < 3600) {
            snprintf(num, sizeof(num), "%lu", (unsigned long)(left / 60));
            unit = "min";
        } else {
            snprintf(num, sizeof(num), "%luh%02lu", (unsigned long)(left / 3600),
                     (unsigned long)((left % 3600) / 60));
        }
    }
    big_with_unit(num, unit);
    footer(w->sub);
}

/* 행 "이름|값"이면 값을 오른쪽 정렬 (프로토콜 v1 형식), 아니면 한 줄 그대로 */
static void list_row(int y, const char *row)
{
    const char *bar = strchr(row, '|');
    if (!bar) {
        gfx_text(MARGIN, y, row, 1, INNER_W, true);
        return;
    }
    char name[WIDGET_TEXT_LEN];
    size_t len = (size_t)(bar - row) < sizeof(name) - 1 ? (size_t)(bar - row) : sizeof(name) - 1;
    memcpy(name, row, len);
    name[len] = '\0';
    const char *value = bar + 1;
    int vw = gfx_text_width(value, 1);
    gfx_text(MARGIN, y, name, 1, INNER_W - vw - 6, true);
    gfx_text(GFX_W - MARGIN - vw, y, value, 1, INNER_W, true);
}

static void render_list(const widget_t *w)
{
    status_bar(w->title);
    for (int i = 0; i < w->row_count && i < WIDGET_ROWS_MAX; i++) {
        list_row(BODY_TOP + 2 + i * 12, w->rows[i]);
    }
}

void display_render(const widget_t *w, uint32_t now)
{
    gfx_clear();
    switch (w->tpl) {
    case TPL_BIG:       render_big(w); break;
    case TPL_COUNTDOWN: render_countdown(w, now); break;
    case TPL_LIST:      render_list(w); break;
    case TPL_TEXT:
    default:            render_text(w); break;
    }
    present();
}

/* O.D 로고 (docs/brand/od-logo.svg를 높이 22px로 줄인 것) */
static void draw_logo(int cx, int cy)
{
    /* O: 바깥 원 - 안쪽 원 */
    gfx_fill_circle(cx - 23, cy, 11, true, -1000);
    gfx_fill_circle(cx - 23, cy, 7, false, -1000);
    /* 점: 기준선보다 살짝 위 */
    gfx_fill_circle(cx + 2, cy + 7, 2, true, -1000);
    /* D: 왼쪽 직선 부분 + 오른쪽 반원, 안쪽을 같은 모양으로 비움 */
    gfx_fill_rect(cx + 6, cy - 11, 6, 23, true);
    gfx_fill_circle(cx + 12, cy, 11, true, cx + 12);
    gfx_fill_rect(cx + 10, cy - 7, 2, 15, false);
    gfx_fill_circle(cx + 12, cy, 7, false, cx + 12);
}

void display_idle(bool connected)
{
    gfx_clear();
    draw_logo(GFX_W / 2 + 6, 17);   /* 로고 폭의 가운데가 화면 가운데에 오도록 */
    center_text(36, "MOIDA KEY", 1);
    center_text(FOOT_Y - 2, connected ? "Connected" : "Waiting phone...", 1);
    present();
}

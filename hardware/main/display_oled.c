#include "sdkconfig.h"
#if !CONFIG_MOIDA_DISPLAY_LCD1602

/* ---- 128x64 OLED 화면 ----
 * 위젯·알림·시스템 화면을 그린다. 배치는 docs/SCREENS.md, 웹 미리보기와 같은 규칙
 * (moida_web/front/src/core/display/render.ts·format.ts·sprites.ts를 그대로 옮김: 한쪽을 고치면 다른 쪽도 고친다). */

#include "display.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "gfx.h"
#include "oled_font.h"
#include "oled_panel.h"

static gfx_t s_g;
static gfx_t *const g = &s_g;

#define BODY_TOP 13
#define BODY_H   38     /* y 13–50 */
#define FOOT_Y   53
#define LEFT     4
#define RIGHT    124
#define INNER_W  (RIGHT - LEFT)

#define IMMINENT_SEC 60   /* 이보다 적게 남으면 "곧 도착" */
#define ARRIVED_SEC  30   /* 도착 후 이만큼 "도착" 표시 */

#define T(s, x, y, f) gfx_text(g, (s), (x), (y), (f), ALIGN_LEFT, GFX_NO_MAX, 1)

void display_init(void)
{
    font_init();
    oled_panel_init();
    gfx_clear(g);
    oled_panel_flush(g);
}

uint8_t display_type(void)
{
    return DISPLAY_TYPE_OLED12864;
}

/* 1Hz 깜빡임: 0.5초 켜짐, 0.5초 꺼짐 */
static bool blink_on(int64_t ms)
{
    return (ms / 500) % 2 == 0;
}

/* ---------------------------------------------------------------- 시간 계산 (format.ts) */

static void format_duration(char *b, size_t n, int32_t sec)
{
    if (sec < 60) {
        snprintf(b, n, "%" PRId32 "초", sec < 0 ? 0 : sec);
        return;
    }
    int32_t min = sec / 60;
    if (min < 60) {
        snprintf(b, n, "%" PRId32 "분", min);
        return;
    }
    int32_t h = min / 60, m = min % 60;
    if (m) {
        snprintf(b, n, "%" PRId32 "시간 %" PRId32 "분", h, m);
    } else {
        snprintf(b, n, "%" PRId32 "시간", h);
    }
}

static int32_t minutes_until(uint32_t target, uint32_t now)
{
    int64_t d = (int64_t)target - now;
    return d <= 0 ? 0 : (int32_t)((d + 59) / 60);
}

typedef enum { PH_UNKNOWN, PH_NORMAL, PH_IMMINENT, PH_ARRIVED } phase_t;

typedef struct {
    phase_t  phase;
    int32_t  remaining;
    uint32_t next;          /* 0 = 없음 */
    bool     rolled_over;   /* 다음 차로 넘어감 (남은 정거장 수를 모름) */
} arrival_t;

static arrival_t arrival_state(const widget_t *w, uint32_t now)
{
    arrival_t a = { PH_UNKNOWN, 0, w->next_target, false };
    uint32_t target = w->target;
    if (!now || !target) {
        return a;
    }
    if ((int64_t)now - target >= ARRIVED_SEC && a.next && a.next > target) {
        target = a.next;
        a.next = 0;
        a.rolled_over = true;
    }
    a.remaining = (int32_t)((int64_t)target - now);
    a.phase = PH_NORMAL;
    if (a.remaining <= 0) {
        a.phase = a.remaining > -ARRIVED_SEC ? PH_ARRIVED : PH_UNKNOWN;
    } else if (a.remaining < IMMINENT_SEC) {
        a.phase = PH_IMMINENT;
    }
    return a;
}

static void stops_text(char *b, size_t n, uint8_t kind, int stops)
{
    b[0] = '\0';
    if (stops < 0) {
        return;
    }
    if (kind == KIND_SUBWAY) {
        if (stops >= 2) {
            snprintf(b, n, "%d역 전", stops);
        } else {
            snprintf(b, n, "%s", stops == 1 ? "전역 출발" : "진입 중");
        }
    } else if (stops >= 1) {
        snprintf(b, n, "%d정거장 전", stops);
    } else {
        snprintf(b, n, "곧 도착");
    }
}

static int clampi(int v, int lo, int hi)
{
    return v < lo ? lo : v > hi ? hi : v;
}

/* 탈것 앞머리 x: 남은 시간으로 위치를 잡고, 남은 정거장 수가 있으면 그 칸 안으로 */
static int track_front(int32_t remaining, int stops, int end_x, int min_x, int spacing, int slots)
{
    const double window = 600;
    double r = remaining < 0 ? 0 : remaining;
    double by_time = end_x - (r / window) * (end_x - min_x);
    if (by_time < min_x) {
        by_time = min_x;
    }
    if (by_time > end_x) {
        by_time = end_x;
    }
    if (stops < 0) {
        return (int)(by_time + 0.5);
    }
    int k = stops < slots ? stops : slots;
    int hi = end_x - spacing * k;
    int lo = end_x - spacing * (k + 1);
    if (hi < min_x) {
        hi = min_x;
    }
    if (lo < min_x) {
        lo = min_x;
    }
    double v = by_time < lo ? lo : by_time > hi ? hi : by_time;
    return (int)(v + 0.5);
}

/* 오래된 정보: 갱신 주기의 3배(최소 2분)가 지나면 "N분 전" */
static bool stale_text(const widget_t *w, uint32_t now, char *b, size_t n)
{
    if (!now || !w->updated_at || !w->refresh_s || now < w->updated_at) {
        return false;
    }
    uint32_t age = now - w->updated_at;
    uint32_t limit = w->refresh_s * 3 > 120 ? w->refresh_s * 3 : 120;
    if (age < limit) {
        return false;
    }
    if (age < 3600) {
        snprintf(b, n, "%" PRIu32 "분 전", age / 60);
    } else if (age < 86400) {
        snprintf(b, n, "%" PRIu32 "시간 전", age / 3600);
    } else {
        snprintf(b, n, "%" PRIu32 "일 전", age / 86400);
    }
    return true;
}

static void local_tm(uint32_t now, int16_t tz, struct tm *t)
{
    time_t l = (time_t)now + tz * 60;
    gmtime_r(&l, t);
}

static const char *const WEEKDAY[] = { "일", "월", "화", "수", "목", "금", "토" };

static int days_until(uint32_t target, uint32_t now, int16_t tz)
{
    int64_t local = (int64_t)now + tz * 60;
    int64_t today = local - (((local % 86400) + 86400) % 86400) - tz * 60;
    int64_t d = (int64_t)target - today;
    return (int)((d >= 0 ? d + 43200 : d - 43200) / 86400);   /* 반올림 */
}

/* ---------------------------------------------------------------- 그림 (sprites.ts) */

#define BUS_W 22
#define BUS_H 13
#define TRAIN_W 37

static void draw_bus(int x, int y, int frame, bool door_open)
{
    gfx_fill(g, x + 1, y, 20, 1, 1);
    gfx_fill(g, x, y + 1, 22, 9, 1);
    gfx_fill(g, x + 2, y + 3, 4, 3, 0);
    gfx_fill(g, x + 7, y + 3, 4, 3, 0);
    gfx_fill(g, x + 12, y + 3, 4, door_open ? 7 : 3, 0);
    gfx_fill(g, x + 17, y + 2, 3, 5, 0);
    gfx_fill(g, x + 3, y + 10, 4, 3, 1);
    gfx_fill(g, x + 15, y + 10, 4, 3, 1);
    gfx_set(g, x + 4 + frame, y + 11, 0);
    gfx_set(g, x + 16 + frame, y + 11, 0);
}

static void draw_stop_sign(int x, int y)
{
    gfx_fill(g, x, y, 7, 6, 1);
    gfx_fill(g, x + 2, y + 2, 3, 2, 0);
    gfx_fill(g, x + 3, y + 6, 1, 13, 1);
}

static void draw_train(int x, int y)
{
    static const int8_t win[] = { 2, 7, 12, 21, 26, 31 };
    static const int8_t bogie[] = { 2, 11, 21, 30 };
    gfx_fill(g, x, y, 17, 9, 1);
    gfx_fill(g, x + 19, y, 16, 9, 1);
    gfx_fill(g, x + 35, y + 1, 1, 7, 1);
    gfx_fill(g, x + 36, y + 2, 1, 5, 1);
    gfx_fill(g, x + 17, y + 5, 2, 1, 1);
    for (int i = 0; i < 6; i++) {
        gfx_fill(g, x + win[i], y + 2, 3, 3, 0);
    }
    for (int i = 0; i < 4; i++) {
        gfx_fill(g, x + bogie[i], y + 9, 4, 1, 1);
    }
}

static void draw_motion(int right_x, int y)
{
    gfx_fill(g, right_x - 5, y + 3, 5, 1, 1);
    gfx_fill(g, right_x - 4, y + 6, 4, 1, 1);
    gfx_fill(g, right_x - 5, y + 9, 5, 1, 1);
}

static void draw_ble(int x, int y)
{
    static const int8_t pts[][2] = { { 3, 1 }, { 4, 2 }, { 3, 3 }, { 1, 3 }, { 3, 4 }, { 1, 4 }, { 4, 5 }, { 3, 6 }, { 0, 2 }, { 0, 5 } };
    gfx_fill(g, x + 2, y, 1, 8, 1);
    for (size_t i = 0; i < sizeof(pts) / sizeof(pts[0]); i++) {
        gfx_set(g, x + pts[i][0], y + pts[i][1], 1);
    }
}

static void cloud(int x, int y)
{
    gfx_fill(g, x + 6, y + 2, 8, 2, 1);
    gfx_fill(g, x + 3, y + 4, 15, 3, 1);
    gfx_fill(g, x + 1, y + 7, 21, 5, 1);
    gfx_fill(g, x + 2, y + 12, 19, 1, 1);
}

static void draw_weather_icon(int x, int y, uint8_t icon)
{
    switch (icon) {
    case ICON_CLEAR:
        gfx_fill(g, x + 8, y + 8, 8, 8, 1);
        gfx_fill(g, x + 11, y + 1, 2, 5, 1);
        gfx_fill(g, x + 11, y + 18, 2, 5, 1);
        gfx_fill(g, x + 1, y + 11, 5, 2, 1);
        gfx_fill(g, x + 18, y + 11, 5, 2, 1);
        gfx_fill(g, x + 4, y + 4, 3, 3, 1);
        gfx_fill(g, x + 17, y + 4, 3, 3, 1);
        gfx_fill(g, x + 4, y + 17, 3, 3, 1);
        gfx_fill(g, x + 17, y + 17, 3, 3, 1);
        break;
    case ICON_CLOUDY:
        cloud(x, y + 5);
        break;
    case ICON_RAIN:
        cloud(x, y + 1);
        for (int dx = 4; dx <= 16; dx += 6) {
            gfx_fill(g, x + dx, y + 16, 1, 3, 1);
            gfx_fill(g, x + dx - 2, y + 20, 1, 3, 1);
        }
        break;
    case ICON_SNOW: {
        static const int8_t p[][2] = { { 4, 17 }, { 11, 19 }, { 18, 17 }, { 7, 22 }, { 15, 22 } };
        cloud(x, y + 1);
        for (int i = 0; i < 5; i++) {
            gfx_fill(g, x + p[i][0], y + p[i][1], 2, 2, 1);
        }
        break;
    }
    case ICON_FOG: {
        static const int8_t p[][3] = { { 2, 6, 20 }, { 0, 11, 22 }, { 3, 16, 18 }, { 1, 21, 21 } };
        for (int i = 0; i < 4; i++) {
            gfx_fill(g, x + p[i][0], y + p[i][1], p[i][2], 2, 1);
        }
        break;
    }
    case ICON_STORM:
        cloud(x, y + 1);
        gfx_fill(g, x + 12, y + 15, 2, 3, 1);
        gfx_fill(g, x + 10, y + 18, 4, 1, 1);
        gfx_fill(g, x + 10, y + 19, 2, 3, 1);
        break;
    default:
        break;
    }
}

/* ---------------------------------------------------------------- 상태줄·하단줄 */

static void draw_status(const widget_t *w, const display_ctx_t *c)
{
    int left_x = 2;
    if (w->tpl == TPL_TRACK && w->kind == KIND_SUBWAY && w->line[0]) {
        gfx_fill(g, 3, 1, 7, 9, 1);
        gfx_fill(g, 2, 2, 9, 7, 1);
        gfx_text(g, w->line, 6, 0, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 0);
        left_x = 14;
    }
    int right_edge = 126;
    char stale[24];
    if (w->flags & WFLAG_ERROR) {
        gfx_fill(g, 117, 0, 10, 11, 1);
        gfx_text(g, "!", 122, 0, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 0);
        right_edge = 114;
    } else if (stale_text(w, c->now, stale, sizeof(stale))) {
        int tw = gfx_text_width(stale, FONT_S) + 4;
        gfx_fill(g, 127 - tw, 0, tw, 11, 1);
        gfx_text(g, stale, 125, 0, FONT_S, ALIGN_RIGHT, GFX_NO_MAX, 0);
        right_edge = 124 - tw;
    } else if (c->pages > 1) {
        int n = c->pages < 8 ? c->pages : 8;
        int x0 = 127 - n * 5 + 2 - 1;
        for (int i = 0; i < n; i++) {
            int x = x0 + i * 5;
            gfx_fill(g, x, 4, 3, 3, 1);
            if (i != c->page) {
                gfx_set(g, x + 1, 5, 0);
            }
        }
        right_edge = x0 - 3;
    }
    gfx_text(g, w->label, left_x, 0, FONT_S, ALIGN_LEFT, right_edge - left_x, 1);
    gfx_hline(g, 0, 11, GFX_W);
}

static void foot(const char *text, bool center)
{
    if (text && *text) {
        gfx_text(g, text, center ? 64 : LEFT, FOOT_Y, FONT_S, center ? ALIGN_CENTER : ALIGN_LEFT, INNER_W, 1);
    }
}

/* ---------------------------------------------------------------- 템플릿 */

static void draw_text_tpl(const widget_t *w)
{
    char lines[3][GFX_LINE_MAX];
    if (w->flags & WFLAG_CENTER) {
        char both[sizeof(w->title) + sizeof(w->value) + 2];
        snprintf(both, sizeof(both), "%s%s%s", w->title, (w->title[0] && w->value[0]) ? "\n" : "", w->value);
        int n = gfx_wrap(both, FONT_M, INNER_W, 3, lines);
        int y0 = BODY_TOP + (BODY_H - n * 13) / 2 + 1;
        for (int i = 0; i < n; i++) {
            gfx_text(g, lines[i], 64, y0 + i * 13, FONT_M, ALIGN_CENTER, GFX_NO_MAX, 1);
        }
        foot(w->sub, true);
        return;
    }
    if (w->title[0]) {
        if (gfx_text_width(w->title, FONT_L) <= INNER_W) {
            T(w->title, LEFT, 15, FONT_L);
        } else {
            gfx_text(g, w->title, LEFT, 17, FONT_M, ALIGN_LEFT, INNER_W, 1);
        }
    }
    if (w->value[0]) {
        int n = gfx_wrap(w->value, FONT_S, INNER_W, 2, lines);
        for (int i = 0; i < n; i++) {
            T(lines[i], LEFT, 33 + i * 10, FONT_S);
        }
    }
    foot(w->sub, false);
}

static void draw_big(const widget_t *w)
{
    bool center = w->flags & WFLAG_CENTER;
    int room = w->icon ? 88 : INNER_W;
    int x = center ? 64 : LEFT;
    gfx_align_t al = center ? ALIGN_CENTER : ALIGN_LEFT;
    if (gfx_text_width(w->value, FONT_XL) <= room) {
        gfx_text(g, w->value, x, BODY_TOP, FONT_XL, al, GFX_NO_MAX, 1);
    } else {
        gfx_text(g, w->value, x, 22, FONT_L, al, room, 1);
    }
    if (w->icon) {
        draw_weather_icon(98, 16, w->icon);
    }
    if (w->title[0]) {
        gfx_text(g, w->title, x, 42, FONT_S, al, room, 1);
    }
    foot(w->sub, center);
}

static void draw_countdown(const widget_t *w, const display_ctx_t *c)
{
    arrival_t a = arrival_state(w, c->now);
    char b[32];
    if (a.phase == PH_UNKNOWN) {
        T("--", LEFT, BODY_TOP, FONT_XL);
    } else if (a.phase == PH_ARRIVED) {
        gfx_fill(g, LEFT, 15, INNER_W, 32, 1);
        gfx_text(g, "도착", 64, 25, FONT_M, ALIGN_CENTER, GFX_NO_MAX, 0);
    } else if (a.phase == PH_IMMINENT) {
        bool on = blink_on(c->now_ms);
        if (on) {
            gfx_fill(g, LEFT, 15, INNER_W, 32, 1);
        }
        gfx_text(g, "곧 도착", 10, 25, FONT_M, ALIGN_LEFT, GFX_NO_MAX, on ? 0 : 1);
        snprintf(b, sizeof(b), "%" PRId32 "초", a.remaining);
        gfx_text(g, b, 118, 23, FONT_L, ALIGN_RIGHT, GFX_NO_MAX, on ? 0 : 1);
    } else if (a.remaining >= 3600) {
        format_duration(b, sizeof(b), a.remaining);
        T(b, LEFT, 22, FONT_L);
    } else {
        snprintf(b, sizeof(b), "%" PRId32, a.remaining / 60);
        int wn = T(b, LEFT, BODY_TOP, FONT_XL);
        T("분", LEFT + wn + 2, 31, FONT_M);   /* XL 숫자와 기준선을 맞춘다 (웹은 33: 글꼴 차이) */
    }
    if (a.next && a.phase != PH_ARRIVED) {
        T("다음", 80, 14, FONT_S);
        snprintf(b, sizeof(b), "%" PRId32 "분", minutes_until(a.next, c->now));
        T(b, 80, 26, FONT_M);
    }
    foot(w->sub, false);
}

static void draw_list(const widget_t *w)
{
    int n = w->row_count < 3 ? w->row_count : 3;
    for (int i = 0; i < n; i++) {
        /* "이름\t값\t위치(0~100)" */
        char row[sizeof(w->rows[0])];
        snprintf(row, sizeof(row), "%s", w->rows[i]);
        char *name = row, *value = "", *pos = NULL;
        char *t1 = strchr(row, '\t');
        if (t1) {
            *t1 = '\0';
            value = t1 + 1;
            char *t2 = strchr(value, '\t');
            if (t2) {
                *t2 = '\0';
                pos = t2[1] ? t2 + 1 : NULL;
            }
        }
        int y = 14 + i * 13;
        gfx_text(g, name, LEFT, y, FONT_M, ALIGN_LEFT, pos ? 38 : 80, 1);
        gfx_text(g, value, RIGHT, y, FONT_M, ALIGN_RIGHT, 30, 1);
        if (pos) {
            int p = clampi(atoi(pos), 0, 100);
            gfx_hline(g, 44, y + 8, 50);
            gfx_fill(g, 44 + (p * 45 + 50) / 100, y + 5, 5, 3, 1);
        }
    }
}

static void draw_track(const widget_t *w, const display_ctx_t *c)
{
    uint8_t kind = w->kind ? w->kind : KIND_BUS;
    arrival_t a = arrival_state(w, c->now);
    int stops = (a.rolled_over || w->stops_left == STOPS_UNKNOWN) ? -1 : w->stops_left;
    char b[48];

    /* 윗줄: 남은 시간 · 남은 정거장 */
    if (a.phase == PH_ARRIVED) {
        gfx_fill(g, LEFT, 14, INNER_W, 14, 1);
        gfx_text(g, kind == KIND_BUS ? "도착 · 탑승하세요" : "도착", 64, 15, FONT_M, ALIGN_CENTER, GFX_NO_MAX, 0);
    } else if (a.phase == PH_IMMINENT) {
        bool on = blink_on(c->now_ms);
        if (on) {
            gfx_fill(g, LEFT, 14, 52, 14, 1);
        }
        gfx_text(g, "곧 도착", LEFT + 3, 15, FONT_M, ALIGN_LEFT, GFX_NO_MAX, on ? 0 : 1);
        snprintf(b, sizeof(b), "%" PRId32 "초", a.remaining);
        gfx_text(g, b, RIGHT, 12, FONT_L, ALIGN_RIGHT, GFX_NO_MAX, 1);
    } else if (a.phase == PH_NORMAL) {
        format_duration(b, sizeof(b), a.remaining);
        gfx_text(g, b, LEFT, 12, FONT_L, ALIGN_LEFT, 70, 1);
        stops_text(b, sizeof(b), kind, stops);
        gfx_text(g, b, RIGHT, 16, FONT_S, ALIGN_RIGHT, GFX_NO_MAX, 1);
    } else {
        T("--", LEFT, 12, FONT_L);
    }

    int32_t remaining = a.phase == PH_UNKNOWN ? 99999 : a.remaining;
    bool moving = a.phase == PH_IMMINENT;
    int frame = (int)((c->now_ms / 250) % 2);

    if (kind == KIND_BUS) {
        gfx_hline(g, LEFT, 49, INNER_W);
        for (int tx = 22; tx <= 94; tx += 24) {
            gfx_fill(g, tx, 50, 1, 2, 1);
        }
        draw_stop_sign(117, 30);
        int front = a.phase == PH_ARRIVED ? 116 : track_front(remaining, stops, 116, 26, 24, 4);
        int x = front - BUS_W;
        draw_bus(x, 49 - BUS_H, moving ? frame : 0, a.phase == PH_ARRIVED);
        if (moving) {
            draw_motion(x - 2, 36);
        }
    } else {
        gfx_fill(g, 0, 47, GFX_W, 2, 1);
        int front = a.phase == PH_ARRIVED ? 112 : track_front(remaining, stops, 111, 16, 32, 3);
        for (int sx = 12; sx <= 76; sx += 32) {
            if (sx > front) {
                gfx_fill(g, sx, 45, 5, 5, 1);
                gfx_fill(g, sx + 1, 46, 3, 3, 0);
            }
        }
        gfx_fill(g, 112, 44, 7, 7, 1);
        int x = front - TRAIN_W;
        draw_train(x, 37);
        if (moving) {
            draw_motion(x - 2, 36);
        }
    }

    /* 하단줄 */
    char line[GFX_LINE_MAX] = "";
    if (kind == KIND_SUBWAY && w->now_at[0] && a.phase == PH_NORMAL && !a.rolled_over) {
        snprintf(line, sizeof(line), "현재 %s", w->now_at);
    } else if (w->sub[0]) {
        snprintf(line, sizeof(line), "%s", w->sub);
    }
    if (a.next && a.phase != PH_UNKNOWN) {
        size_t n = strlen(line);
        snprintf(line + n, sizeof(line) - n, "%s다음 %" PRId32 "분", n ? " · " : "", minutes_until(a.next, c->now));
    }
    foot(line, false);
}

static void draw_dday(const widget_t *w, const display_ctx_t *c)
{
    if (!c->now || !w->target) {
        gfx_text(g, "--", 64, BODY_TOP, FONT_XL, ALIGN_CENTER, GFX_NO_MAX, 1);
    } else {
        int days = days_until(w->target, c->now, c->tz_min);
        char label[16];
        if (days > 0) {
            snprintf(label, sizeof(label), "D-%d", days);
        } else if (days == 0) {
            snprintf(label, sizeof(label), "D-DAY");
        } else {
            snprintf(label, sizeof(label), "D+%d", -days);
        }
        if (days == 0) {
            int tw = gfx_text_width(label, FONT_XL) + 8;
            gfx_fill(g, 64 - (tw + 1) / 2, BODY_TOP, tw, 34, 1);
            gfx_text(g, label, 64, BODY_TOP + 1, FONT_XL, ALIGN_CENTER, GFX_NO_MAX, 0);
        } else {
            gfx_text(g, label, 64, BODY_TOP, FONT_XL, ALIGN_CENTER, INNER_W, 1);
        }
    }
    char line[GFX_LINE_MAX];
    snprintf(line, sizeof(line), "%s%s%s", w->title, (w->title[0] && w->sub[0]) ? " · " : "", w->sub);
    foot(line, true);
}

/* ---------------------------------------------------------------- 공개 함수 */

void display_widget(const widget_t *w, const display_ctx_t *c)
{
    gfx_clear(g);
    draw_status(w, c);
    switch (w->tpl) {
    case TPL_TEXT:      draw_text_tpl(w); break;
    case TPL_BIG:       draw_big(w); break;
    case TPL_COUNTDOWN: draw_countdown(w, c); break;
    case TPL_LIST:      draw_list(w); break;
    case TPL_TRACK:     draw_track(w, c); break;
    case TPL_DDAY:      draw_dday(w, c); break;
    default: break;
    }
    oled_panel_flush(g);
}

/* 알림: 상단 반전 띠(앱 이름 · 시각 또는 순번) + 보낸 사람 + 내용 3줄 */
void display_alert(const alert_t *a, int index, int total, const display_ctx_t *c)
{
    gfx_clear(g);
    gfx_fill(g, 0, 0, GFX_W, 12, 1);
    char right[32] = "";
    if (total > 1) {
        snprintf(right, sizeof(right), "%d/%d", index + 1, total);
    } else if (c->now) {
        struct tm t;
        local_tm(c->now, c->tz_min, &t);
        snprintf(right, sizeof(right), "%02d:%02d", t.tm_hour, t.tm_min);
    }
    int rw = right[0] ? gfx_text(g, right, 126, 1, FONT_S, ALIGN_RIGHT, GFX_NO_MAX, 0) + 4 : 0;
    gfx_text(g, a->label[0] ? a->label : "알림", 2, 1, FONT_S, ALIGN_LEFT, 124 - rw, 0);
    if (a->title[0]) {
        gfx_text(g, a->title, LEFT, 14, FONT_M, ALIGN_LEFT, INNER_W, 1);
    }
    char lines[3][GFX_LINE_MAX];
    int n = gfx_wrap(a->value, FONT_S, INNER_W, 3, lines);
    for (int i = 0; i < n; i++) {
        T(lines[i], LEFT, 28 + i * 10, FONT_S);
    }
    oled_panel_flush(g);
}

void display_idle(const display_ctx_t *c)
{
    gfx_clear(g);
    if (c->now) {
        /* 시계 */
        struct tm t;
        char b[32];
        local_tm(c->now, c->tz_min, &t);
        snprintf(b, sizeof(b), "%02d:%02d", t.tm_hour, t.tm_min);
        gfx_text(g, b, 64, BODY_TOP, FONT_XL, ALIGN_CENTER, GFX_NO_MAX, 1);
        snprintf(b, sizeof(b), "%d월 %d일 %s요일", t.tm_mon + 1, t.tm_mday, WEEKDAY[t.tm_wday]);
        gfx_text(g, b, 64, FOOT_Y, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 1);
        if (c->connected) {
            draw_ble(121, 1);
        }
    } else {
        /* 처음 켰을 때 */
        gfx_text(g, "MOIDA KEY", 64, 15, FONT_M, ALIGN_CENTER, GFX_NO_MAX, 1);
        gfx_text(g, c->connected ? "연결됨" : "앱에서 키링을", 64, 33, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 1);
        if (!c->connected) {
            gfx_text(g, "연결해 주세요", 64, 43, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 1);
        }
    }
    oled_panel_flush(g);
}

void display_pair_code(uint32_t code)
{
    char b[16];
    gfx_clear(g);
    gfx_fill(g, 0, 0, GFX_W, 12, 1);
    gfx_text(g, "키링 등록", 64, 1, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 0);
    snprintf(b, sizeof(b), "%03" PRIu32 " %03" PRIu32, (code / 1000) % 1000, code % 1000);
    gfx_text(g, b, 64, 15, FONT_XL, ALIGN_CENTER, GFX_NO_MAX, 1);
    gfx_text(g, "앱의 숫자와 같나요?", 64, FOOT_Y, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 1);
    oled_panel_flush(g);
}

void display_pairing_ready(const char *serial, int secs_left)
{
    char b[24];
    gfx_clear(g);
    gfx_fill(g, 0, 0, GFX_W, 12, 1);
    gfx_text(g, "등록 대기", 2, 1, FONT_S, ALIGN_LEFT, GFX_NO_MAX, 0);
    snprintf(b, sizeof(b), "%d초", secs_left);
    gfx_text(g, b, 126, 1, FONT_S, ALIGN_RIGHT, GFX_NO_MAX, 0);
    gfx_text(g, serial, 64, 22, FONT_L, ALIGN_CENTER, INNER_W, 1);
    gfx_text(g, "앱에서 이 번호를 골라요", 64, FOOT_Y, FONT_S, ALIGN_CENTER, INNER_W, 1);
    oled_panel_flush(g);
}

void display_factory_reset(int secs_left)
{
    char b[16];
    gfx_clear(g);
    gfx_fill(g, 0, 0, GFX_W, 12, 1);
    gfx_text(g, "공장 초기화", 64, 1, FONT_S, ALIGN_CENTER, GFX_NO_MAX, 0);
    if (secs_left <= 0) {
        gfx_text(g, "초기화하는 중…", 64, 26, FONT_M, ALIGN_CENTER, GFX_NO_MAX, 1);
    } else {
        snprintf(b, sizeof(b), "%d", secs_left);
        gfx_text(g, b, 64, BODY_TOP, FONT_XL, ALIGN_CENTER, GFX_NO_MAX, 1);
        gfx_text(g, "계속 누르면 지워져요", 64, FOOT_Y, FONT_S, ALIGN_CENTER, INNER_W, 1);
    }
    oled_panel_flush(g);
}

#endif /* !CONFIG_MOIDA_DISPLAY_LCD1602 */

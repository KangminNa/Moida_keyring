#include "display.h"

#include <stdio.h>
#include <string.h>
#include "lcd1602.h"

/* ---- 1602 LCD 구현 ----
 * 16x2 글자 화면이라 템플릿을 두 줄로 줄여서 보여준다.
 * 한글 등 ASCII가 아닌 글자는 '?'로 표시한다 (OLED 교체 시 해결). */

#define LCD_DEGREE 0xDF     /* HD44780 글자 ROM의 '°' 기호 */

static char s_shown[LCD_ROWS][LCD_COLS + 1];

void display_init(void)
{
    lcd_init();
    memset(s_shown, 0, sizeof(s_shown));
}

uint8_t display_type(void)
{
    return DISPLAY_TYPE_LCD1602;
}

/* UTF-8 → LCD 글자 코드. 최대 max 글자까지 dst에 이어 쓰고 쓴 글자 수를 돌려준다. */
static int to_lcd(char *dst, int max, const char *src)
{
    const uint8_t *s = (const uint8_t *)src;
    int n = 0;
    while (*s && n < max) {
        if (*s < 0x80) {
            dst[n++] = (char)*s++;
            continue;
        }
        /* '℃' (E2 84 83) → '°C' */
        if (s[0] == 0xE2 && s[1] == 0x84 && s[2] == 0x83) {
            dst[n++] = (char)LCD_DEGREE;
            if (n < max) {
                dst[n++] = 'C';
            }
            s += 3;
            continue;
        }
        /* '°' (C2 B0) */
        if (s[0] == 0xC2 && s[1] == 0xB0) {
            dst[n++] = (char)LCD_DEGREE;
            s += 2;
            continue;
        }
        /* 그 밖의 글자: '?' 하나로 바꾸고 이어지는 바이트를 건너뜀 */
        dst[n++] = '?';
        s++;
        while ((*s & 0xC0) == 0x80) {
            s++;
        }
    }
    return n;
}

/* 한 줄(16칸)을 만든다. a와 b를 공백 하나로 이어 붙이고 남는 칸은 공백. */
static void make_line(char out[LCD_COLS + 1], const char *a, const char *b)
{
    int n = to_lcd(out, LCD_COLS, a ? a : "");
    if (b && *b && n > 0 && n < LCD_COLS) {
        out[n++] = ' ';
    }
    if (b) {
        n += to_lcd(out + n, LCD_COLS - n, b);
    }
    while (n < LCD_COLS) {
        out[n++] = ' ';
    }
    out[LCD_COLS] = '\0';
}

/* 바뀐 줄만 다시 쓴다 (깜빡임 방지, 전체 지우기 명령을 쓰지 않음). */
static void flush(char lines[LCD_ROWS][LCD_COLS + 1])
{
    for (int r = 0; r < LCD_ROWS; r++) {
        if (strcmp(lines[r], s_shown[r]) != 0) {
            lcd_set_cursor(0, r);
            lcd_print(lines[r]);
            strcpy(s_shown[r], lines[r]);
        }
    }
}

static void format_remaining(char *buf, size_t cap, uint32_t target, uint32_t now)
{
    if (now == 0 || target == 0) {
        snprintf(buf, cap, "--");
        return;
    }
    if (target <= now) {
        snprintf(buf, cap, "NOW");
        return;
    }
    uint32_t left = target - now;
    if (left < 60) {
        snprintf(buf, cap, "%lus", (unsigned long)left);
    } else if (left < 3600) {
        snprintf(buf, cap, "%lu MIN", (unsigned long)(left / 60));
    } else {
        snprintf(buf, cap, "%luh %02lum", (unsigned long)(left / 3600), (unsigned long)((left % 3600) / 60));
    }
}

void display_render(const widget_t *w, uint32_t now)
{
    char lines[LCD_ROWS][LCD_COLS + 1];
    char remain[16];

    switch (w->tpl) {
    case TPL_BIG:
        make_line(lines[0], w->title, NULL);
        make_line(lines[1], w->value, w->sub);
        break;
    case TPL_COUNTDOWN:
        format_remaining(remain, sizeof(remain), w->target, now);
        make_line(lines[0], w->title, NULL);
        make_line(lines[1], remain, w->sub);
        break;
    case TPL_LIST:
        if (w->row_count == 0) {
            make_line(lines[0], w->title, NULL);
            make_line(lines[1], "", NULL);
        } else {
            make_line(lines[0], w->rows[0], NULL);
            make_line(lines[1], w->row_count > 1 ? w->rows[1] : "", NULL);
        }
        break;
    case TPL_TEXT:
    default:
        make_line(lines[0], w->title, NULL);
        make_line(lines[1], w->value, NULL);
        break;
    }
    flush(lines);
}

void display_idle(bool connected)
{
    char lines[LCD_ROWS][LCD_COLS + 1];
    make_line(lines[0], "MOIDA KEY", NULL);
    make_line(lines[1], connected ? "Connected" : "Waiting phone...", NULL);
    flush(lines);
}

void display_message(const char *line1, const char *line2)
{
    char lines[LCD_ROWS][LCD_COLS + 1];
    make_line(lines[0], line1, NULL);
    make_line(lines[1], line2, NULL);
    flush(lines);
}

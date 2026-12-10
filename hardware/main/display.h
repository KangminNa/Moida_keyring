#pragma once

#include <stdbool.h>
#include <stdint.h>
#include "widget_store.h"

/* 템플릿 → 화면 변환. 화면 장치(지금은 SH1106 OLED)가 바뀌어도 이 인터페이스는 유지한다. */

#define DISPLAY_TYPE_LCD1602   1
#define DISPLAY_TYPE_OLED12864 2

void display_init(void);
uint8_t display_type(void);

/* now: epoch (0이면 시계 미동기화) */
void display_render(const widget_t *w, uint32_t now);

/* 표시할 위젯이 없을 때 */
void display_idle(bool connected);

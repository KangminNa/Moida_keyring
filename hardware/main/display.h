#pragma once

#include <stdbool.h>
#include <stdint.h>
#include "widget_store.h"

/* 템플릿 → 화면 변환. 화면 장치(LCD/OLED)가 바뀌어도 이 인터페이스는 유지한다. */

#define DISPLAY_TYPE_LCD1602   1
#define DISPLAY_TYPE_OLED12864 2

void display_init(void);
uint8_t display_type(void);

/* now: epoch (0이면 시계 미동기화) */
void display_render(const widget_t *w, uint32_t now);

/* 표시할 위젯이 없을 때 */
void display_idle(bool connected);

/* 두 줄 안내 (등록 숫자, 공장 초기화 등). 위젯보다 앞에 보여 준다 */
void display_message(const char *line1, const char *line2);

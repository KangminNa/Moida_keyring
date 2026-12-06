#pragma once

#include <stdint.h>

/* 1602A(HD44780) 16x2 글자 LCD, 4비트 병렬 모드 드라이버.
 * 배선은 lcd1602.c 상단 참고. */

#define LCD_COLS 16
#define LCD_ROWS 2

void lcd_init(void);
void lcd_set_cursor(uint8_t col, uint8_t row);
void lcd_print(const char *s);

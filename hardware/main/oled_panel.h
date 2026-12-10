#pragma once

#include <stdbool.h>
#include "gfx.h"

/* 128x64 OLED 패널 (I2C). SH1106(1.3") 또는 SSD1306(0.96") — menuconfig > MOIDA KEY에서 고른다.
 * 배선(기본): SDA → GPIO21, SCL(모듈에 따라 SCK) → GPIO22, VCC → 3.3V, GND → GND. 주소 0x3C, 100kHz
 * 처음에 대답이 없으면 몇 번 다시 하고, 그 뒤에도 2초마다 다시 연결을 시도한다.
 * 쓰다가 전송이 끊기면 패널을 다시 켜고, 5초마다 설정·화면 전체를 다시 보내 패널이 혼자 리셋돼도 되살린다. */

bool oled_panel_init(void);

/* 화면 버퍼를 패널에 쓴다. 바뀐 page(8줄 묶음)만 보낸다 */
void oled_panel_flush(const gfx_t *g);

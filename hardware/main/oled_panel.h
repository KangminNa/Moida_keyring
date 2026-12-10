#pragma once

#include <stdbool.h>
#include "gfx.h"

/* 128x64 OLED 패널 (I2C). SH1106(1.3") 또는 SSD1306(0.96") — menuconfig > MOIDA KEY에서 고른다.
 * 배선(기본): SDA → GPIO21, SCL → GPIO22, VCC → 3.3V, GND → GND. 주소 0x3C */

bool oled_panel_init(void);

/* 화면 버퍼를 패널에 쓴다. 바뀐 page(8줄 묶음)만 보낸다 */
void oled_panel_flush(const gfx_t *g);

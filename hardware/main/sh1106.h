#pragma once

#include <stdbool.h>
#include <stdint.h>
#include "sdkconfig.h"

/* SH1106 1.3" OLED (128x64, I2C) 드라이버.
 *
 * 배선 (모듈 핀 → ESP32). 핀 번호는 menuconfig → MOIDA KEY에서 고른다.
 *   VCC → 3V3   (5V에 꽂지 말 것)
 *   GND → GND
 *   SCK → SCL 핀  (모듈에 SCK라고 적혀 있어도 I2C의 SCL이다)
 *               DevKit 시제품 GPIO22, 키링 기판 v2.x GPIO26
 *   SDA → SDA 핀  DevKit 시제품 GPIO21, 키링 기판 v2.x GPIO25
 *
 * 화면 내용은 gfx.c의 프레임버퍼에 그리고, sh1106_flush()로 한 번에 보낸다. */

#define SH1106_SDA_GPIO  CONFIG_MOIDA_OLED_SDA_GPIO
#define SH1106_SCL_GPIO  CONFIG_MOIDA_OLED_SCL_GPIO
#define SH1106_I2C_HZ    400000

/* SH1106 내부 메모리는 가로 132칸이라 128칸 화면이 2칸 밀려 있다.
 * 화면이 왼쪽/오른쪽으로 2픽셀 어긋나 보이면(실제로는 SSD1306인 모듈) 0으로 바꾼다. */
#define SH1106_COL_OFFSET 2

/* I2C 버스를 열고 화면을 초기화한다. 주소 0x3C, 0x3D 순으로 찾는다.
 * 화면을 찾지 못하면 false (로그에 원인 출력). 이후 flush는 아무 일도 하지 않는다. */
bool sh1106_init(void);

/* 128x64 프레임버퍼(페이지 형식, 1024바이트)를 화면에 보낸다. */
void sh1106_flush(const uint8_t *fb);

#pragma once

#include <stdbool.h>
#include <stdint.h>
#include "widget_store.h"

/* 화면. 무엇을 보여 줄지(위젯·알림·등록 안내)만 정하고, 어떻게 그릴지는 화면 장치마다 다르다.
 *  - display_lcd.c:  1602 LCD (16x2 글자, ASCII만)
 *  - display_oled.c: 128x64 OLED (한글, docs/SCREENS.md 레이아웃)
 * 어느 쪽을 쓸지는 menuconfig > MOIDA KEY > 화면 종류 (Kconfig.projbuild). */

#define DISPLAY_TYPE_LCD1602   1
#define DISPLAY_TYPE_OLED12864 2

/* 그릴 때 필요한 기기 상태 */
typedef struct {
    uint32_t now;           /* epoch, 0 = 시계 미동기화 */
    int64_t  now_ms;        /* 깜빡임·애니메이션용 (부팅 후 ms) */
    int16_t  tz_min;        /* UTC 대비 분 */
    uint8_t  page;          /* 지금 위젯이 몇 번째인지 (0부터) */
    uint8_t  pages;         /* 표시할 위젯 수 */
    bool     connected;     /* 폰과 BLE 연결 */
} display_ctx_t;

void display_init(void);
uint8_t display_type(void);

void display_widget(const widget_t *w, const display_ctx_t *c);

/* 폰 알림. index/total = 대기열에서 몇 번째 / 모두 몇 개 */
void display_alert(const alert_t *a, int index, int total, const display_ctx_t *c);

/* 표시할 위젯이 없을 때: 시계(동기화됨) 또는 처음 화면 */
void display_idle(const display_ctx_t *c);

/* 등록 중: 폰과 같은 숫자인지 확인 (BLE Numeric Comparison) */
void display_pair_code(uint32_t code);

/* 등록 대기 (버튼 짧게 누름): serial을 보여 줘 앱 목록에서 이 키링을 고르게 한다 */
void display_pairing_ready(const char *serial, int secs_left);

/* 버튼을 길게 누르는 중: secs_left초 더 누르면 공장 초기화. 0 = 초기화 중 */
void display_factory_reset(int secs_left);

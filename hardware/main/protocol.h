#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* MOIDA KEY BLE 프로토콜 v1 — 규격은 docs/ARCHITECTURE.md §5, 기준 코드 moida_web/shared/src/protocol.ts
 * v0 → v1: 필드 6~14, 템플릿 5(TRACK)·6(DDAY), WIDGET_PUT flags, ALERT에 LABEL */

#define PROTO_VERSION 1

/* 앱 → 기기 */
#define MSG_TIME_SYNC   0x01
#define MSG_WIDGET_PUT  0x10
#define MSG_WIDGET_DEL  0x11
#define MSG_ALERT       0x20

/* 기기 → 앱 */
#define MSG_ACK         0x81
#define MSG_HELLO       0x82

/* 필드 키 */
#define FIELD_TITLE   1
#define FIELD_VALUE   2
#define FIELD_SUB     3
#define FIELD_TARGET  4
#define FIELD_ROW     5
#define FIELD_LABEL        6
#define FIELD_ICON         7
#define FIELD_NEXT_TARGET  8
#define FIELD_STOPS_LEFT   9
#define FIELD_KIND        10
#define FIELD_LINE        11
#define FIELD_NOW_AT      12
#define FIELD_UPDATED_AT  13
#define FIELD_REFRESH     14

/* ACK 상태 */
#define ST_OK          0
#define ST_BAD_FORMAT  1
#define ST_STORE_FULL  2
#define ST_TOO_LARGE   3
#define ST_UNKNOWN     4

/* 조립이 끝난 메시지 하나를 처리하고 ACK 상태 코드를 돌려준다. */
uint8_t protocol_handle(const uint8_t *msg, size_t len);

/* 현재 시각(epoch). 앱이 TIME_SYNC를 보내기 전이면 0. */
uint32_t protocol_now(void);

/* 폰의 시간대 (UTC 대비 분, 한국 540). TIME_SYNC 전에는 540 */
int16_t protocol_tz_offset_min(void);

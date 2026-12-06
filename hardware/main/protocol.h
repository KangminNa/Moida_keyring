#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* MOIDA KEY BLE 프로토콜 v0 — 규격은 docs/ARCHITECTURE.md §5 */

#define PROTO_VERSION 0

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

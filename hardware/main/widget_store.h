#pragma once

#include <stdbool.h>
#include <stdint.h>

/* 위젯 저장소.
 * 앱이 보낸 위젯(화면 하나 분량의 데이터)을 보관하고 NVS에 저장해
 * 재부팅되거나 폰과 연결이 끊겨도 계속 표시할 수 있게 한다.
 * 기기는 위젯이 "버스"인지 "날씨"인지 모르고, 템플릿과 필드만 안다. */

#define WIDGET_MAX       8
#define WIDGET_ROWS_MAX  4
#define WIDGET_TEXT_LEN  40   /* UTF-8 바이트 기준, NUL 포함 */

typedef enum {
    TPL_TEXT      = 1,  /* TITLE, VALUE */
    TPL_BIG       = 2,  /* TITLE, VALUE, SUB */
    TPL_COUNTDOWN = 3,  /* TITLE, TARGET, SUB — 남은 시간은 기기가 계산 */
    TPL_LIST      = 4,  /* TITLE, ROW x N */
} widget_template_t;

typedef struct {
    uint8_t  used;
    uint8_t  id;
    uint8_t  tpl;
    uint8_t  dwell_s;       /* 이 위젯을 보여줄 시간(초) */
    uint8_t  flags;
    uint8_t  row_count;
    uint8_t  _pad[2];
    uint32_t expires_at;    /* epoch, 0 = 만료 없음 */
    uint32_t target;        /* COUNTDOWN 목표 시각 (epoch) */
    char title[WIDGET_TEXT_LEN];
    char value[WIDGET_TEXT_LEN];
    char sub[WIDGET_TEXT_LEN];
    char rows[WIDGET_ROWS_MAX][WIDGET_TEXT_LEN];
} widget_t;

void widget_store_init(void);

/* 같은 id가 있으면 덮어쓰고, 없으면 빈 칸에 넣는다. 가득 차면 false. */
bool widget_store_put(const widget_t *w);

/* id == 0xFF 이면 전체 삭제 */
void widget_store_del(uint8_t id);

/* slot 위치의 위젯을 꺼낸다. 비었거나 만료됐으면 false. */
bool widget_store_get(int slot, uint32_t now, widget_t *out);

/* after 다음 칸부터 순환하며 표시 가능한 위젯을 찾는다. 찾은 칸 번호를 *slot에 넣는다. */
bool widget_store_next(int after, uint32_t now, widget_t *out, int *slot);

/* ALERT: 순환을 끊고 dwell_s 동안 우선 표시. 저장하지 않는다. */
void widget_store_set_alert(const widget_t *w);
bool widget_store_get_alert(widget_t *out);

uint8_t widget_store_count(void);

#pragma once

#include <stdbool.h>
#include <stdint.h>

/* 위젯 저장소.
 * 앱이 보낸 위젯(화면 하나 분량의 데이터)을 보관하고 NVS에 저장해
 * 재부팅되거나 폰과 연결이 끊겨도 계속 표시할 수 있게 한다.
 * 기기는 위젯이 "버스"인지 "날씨"인지 모르고, 템플릿과 필드만 안다.
 * 필드 규격: docs/ARCHITECTURE.md §5 (v1: moida_web/shared/src/protocol.ts) */

#define WIDGET_MAX       8
#define WIDGET_ROWS_MAX  4
#define ALERT_QUEUE_MAX  5

typedef enum {
    TPL_TEXT      = 1,  /* TITLE, VALUE, SUB */
    TPL_BIG       = 2,  /* VALUE(크게), TITLE, SUB, ICON */
    TPL_COUNTDOWN = 3,  /* TARGET, NEXT_TARGET, SUB — 남은 시간은 기기가 계산 */
    TPL_LIST      = 4,  /* ROW x N ("이름\t값\t위치") */
    TPL_TRACK     = 5,  /* 버스·지하철이 오는 모양: KIND, TARGET, STOPS_LEFT, LINE, NOW_AT, NEXT_TARGET */
    TPL_DDAY      = 6,  /* TARGET = 그날 현지 0시. D-n은 기기가 계산 */
} widget_template_t;

#define TPL_LAST TPL_DDAY

/* flags */
#define WFLAG_ERROR  1   /* 마지막 갱신 실패: 값은 유지하고 상태줄에 "!" */
#define WFLAG_CENTER 2   /* TEXT·BIG 가운데 정렬 */

/* ICON (BIG의 날씨 그림) */
#define ICON_NONE   0
#define ICON_CLEAR  1
#define ICON_CLOUDY 2
#define ICON_RAIN   3
#define ICON_SNOW   4
#define ICON_FOG    5
#define ICON_STORM  6

/* KIND (TRACK) */
#define KIND_BUS    1
#define KIND_SUBWAY 2

#define STOPS_UNKNOWN 0xFF

typedef struct {
    uint8_t  used;
    uint8_t  id;
    uint8_t  tpl;
    uint8_t  dwell_s;       /* 이 위젯을 보여줄 시간(초) */
    uint8_t  flags;
    uint8_t  row_count;
    uint8_t  icon;
    uint8_t  stops_left;    /* STOPS_UNKNOWN = 모름 */
    uint8_t  kind;
    uint8_t  _pad[3];
    uint32_t expires_at;    /* epoch, 0 = 만료 없음 */
    uint32_t target;        /* 도착 시각 / 디데이 그날 0시 (epoch) */
    uint32_t next_target;   /* 다음 차 도착 시각 */
    uint32_t updated_at;    /* 데이터 갱신 시각 — "N분 전" 판단 */
    uint32_t refresh_s;     /* 갱신 주기 */
    char label[40];         /* 상태줄 */
    char title[48];
    char value[96];
    char sub[64];           /* 하단줄 */
    char line[8];           /* 지하철 호선 */
    char now_at[32];        /* 열차 현재 위치 역 */
    char rows[WIDGET_ROWS_MAX][48];
} widget_t;

/* 폰 알림 (ALERT). 저장하지 않고 대기열에서 차례로 보여 준다 */
typedef struct {
    uint8_t dwell_s;
    char label[40];         /* 앱 이름 */
    char title[64];         /* 보낸 사람 */
    char value[256];        /* 내용 */
} alert_t;

void widget_store_init(void);

/* 플래시(NVS) 쓰기와 화면 전송이 겹치지 않게 하는 잠금.
 * 플래시에 쓰는 동안 ESP32는 일반 인터럽트를 멈추므로 그때 I2C(OLED) 전송이 끊긴다. 화면을 보내는 쪽이 이것으로 감싼다. */
void flash_guard_take(void);
void flash_guard_give(void);

/* 같은 id가 있으면 덮어쓰고, 없으면 빈 칸에 넣는다. 가득 차면 false. */
bool widget_store_put(const widget_t *w);

/* id == 0xFF 이면 전체 삭제 */
void widget_store_del(uint8_t id);

/* slot 위치의 위젯을 꺼낸다. 비었거나 만료됐으면 false. */
bool widget_store_get(int slot, uint32_t now, widget_t *out);

/* after 다음 칸부터 순환하며 표시 가능한 위젯을 찾는다. 찾은 칸 번호를 *slot에 넣는다. */
bool widget_store_next(int after, uint32_t now, widget_t *out, int *slot);

/* 표시 가능한 위젯 중 slot이 몇 번째인지(*page)와 모두 몇 개인지(*pages) — 상태줄 페이지 점 */
void widget_store_position(int slot, uint32_t now, uint8_t *page, uint8_t *pages);

uint8_t widget_store_count(void);

/* ---- 알림 대기열 (최대 ALERT_QUEUE_MAX개, 넘치면 가장 오래된 것을 버림) ----
 * 하나만 있으면 dwell_s 동안, 여러 개면 하나당 4초씩 보여 준다. */
void alert_push(const alert_t *a);

/* 지금 보여 줄 알림. *index = 이번 묶음에서 몇 번째(0부터), *total = 모두 몇 개 */
bool alert_current(alert_t *out, int *index, int *total);

/* 지금 알림을 닫는다 (버튼). 남은 게 있으면 다음 알림 */
bool alert_dismiss(void);

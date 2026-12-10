#include "protocol.h"

#include <string.h>
#include <sys/time.h>
#include <time.h>
#include "esp_log.h"
#include "widget_store.h"

static const char *TAG = "proto";

/* 이보다 이전 시각이면 아직 동기화되지 않은 것으로 본다 (2023-11-14). */
#define EPOCH_VALID_MIN 1700000000u

static uint32_t rd_u32(const uint8_t *p)
{
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static int16_t s_tz_min = 540;

int16_t protocol_tz_offset_min(void)
{
    return s_tz_min;
}

uint32_t protocol_now(void)
{
    time_t t = time(NULL);
    return (t >= (time_t)EPOCH_VALID_MIN) ? (uint32_t)t : 0;
}

/* UTF-8 문자열을 dst에 복사한다. 잘라야 하면 글자 중간에서 끊지 않는다. */
static void copy_utf8(char *dst, size_t cap, const uint8_t *src, size_t len)
{
    if (len > cap - 1) {
        len = cap - 1;
        while (len > 0 && (src[len] & 0xC0) == 0x80) {
            len--;  /* src[len]이 이어지는 바이트면 그 글자 시작 전까지 물러남 */
        }
    }
    memcpy(dst, src, len);
    dst[len] = '\0';
}

#define COPY(dst) copy_utf8((dst), sizeof(dst), v, flen)

/* [key][len][bytes] 반복을 읽는다. w 또는 a 중 하나에 채운다 (알림은 LABEL·TITLE·VALUE만). */
static bool parse_fields(const uint8_t *p, size_t len, widget_t *w, alert_t *a)
{
    size_t i = 0;
    while (i < len) {
        if (i + 2 > len) {
            return false;
        }
        uint8_t key = p[i];
        uint8_t flen = p[i + 1];
        const uint8_t *v = &p[i + 2];
        if (i + 2 + flen > len) {
            return false;
        }
        /* 숫자 필드는 길이가 맞아야 한다 */
        bool is_u32 = key == FIELD_TARGET || key == FIELD_NEXT_TARGET || key == FIELD_UPDATED_AT || key == FIELD_REFRESH;
        bool is_u8 = key == FIELD_ICON || key == FIELD_STOPS_LEFT || key == FIELD_KIND;
        if ((is_u32 && flen != 4) || (is_u8 && flen != 1)) {
            return false;
        }
        if (a) {
            switch (key) {
            case FIELD_LABEL: COPY(a->label); break;
            case FIELD_TITLE: COPY(a->title); break;
            case FIELD_VALUE: COPY(a->value); break;
            default: break;
            }
        } else {
            switch (key) {
            case FIELD_TITLE:       COPY(w->title); break;
            case FIELD_VALUE:       COPY(w->value); break;
            case FIELD_SUB:         COPY(w->sub); break;
            case FIELD_LABEL:       COPY(w->label); break;
            case FIELD_LINE:        COPY(w->line); break;
            case FIELD_NOW_AT:      COPY(w->now_at); break;
            case FIELD_TARGET:      w->target = rd_u32(v); break;
            case FIELD_NEXT_TARGET: w->next_target = rd_u32(v); break;
            case FIELD_UPDATED_AT:  w->updated_at = rd_u32(v); break;
            case FIELD_REFRESH:     w->refresh_s = rd_u32(v); break;
            case FIELD_ICON:        w->icon = v[0]; break;
            case FIELD_STOPS_LEFT:  w->stops_left = v[0]; break;
            case FIELD_KIND:        w->kind = v[0]; break;
            case FIELD_ROW:
                if (w->row_count < WIDGET_ROWS_MAX) {
                    COPY(w->rows[w->row_count]);
                    w->row_count++;
                }
                break;
            default:
                break;  /* 모르는 필드는 무시 (앞으로 추가될 필드와 호환) */
            }
        }
        i += 2 + flen;
    }
    return true;
}

static uint8_t handle_time_sync(const uint8_t *p, size_t len)
{
    if (len < 4) {
        return ST_BAD_FORMAT;
    }
    struct timeval tv = { .tv_sec = (time_t)rd_u32(p), .tv_usec = 0 };
    settimeofday(&tv, NULL);
    if (len >= 6) {
        s_tz_min = (int16_t)(p[4] | (p[5] << 8));
    }
    ESP_LOGI(TAG, "time synced: %lu (tz %d)", (unsigned long)tv.tv_sec, s_tz_min);
    return ST_OK;
}

static uint8_t handle_widget_put(const uint8_t *p, size_t len)
{
    if (len < 8) {
        return ST_BAD_FORMAT;
    }
    widget_t w = {0};
    w.id = p[0];
    w.tpl = p[1];
    w.dwell_s = p[2];
    w.flags = p[3];
    w.expires_at = rd_u32(&p[4]);
    w.stops_left = STOPS_UNKNOWN;
    if (w.id == 0xFF || w.tpl < TPL_TEXT || w.tpl > TPL_LAST) {
        return ST_BAD_FORMAT;
    }
    if (!parse_fields(&p[8], len - 8, &w, NULL)) {
        return ST_BAD_FORMAT;
    }
    if (!widget_store_put(&w)) {
        return ST_STORE_FULL;
    }
    ESP_LOGI(TAG, "widget %u put (tpl=%u, label=%s)", w.id, w.tpl, w.label);
    return ST_OK;
}

static uint8_t handle_alert(const uint8_t *p, size_t len)
{
    if (len < 1) {
        return ST_BAD_FORMAT;
    }
    alert_t a = {0};
    a.dwell_s = p[0];
    if (!parse_fields(&p[1], len - 1, NULL, &a)) {
        return ST_BAD_FORMAT;
    }
    alert_push(&a);
    ESP_LOGI(TAG, "alert: %s / %s", a.label, a.title);
    return ST_OK;
}

uint8_t protocol_handle(const uint8_t *msg, size_t len)
{
    if (len < 1) {
        return ST_BAD_FORMAT;
    }
    const uint8_t *body = msg + 1;
    size_t blen = len - 1;

    switch (msg[0]) {
    case MSG_TIME_SYNC:  return handle_time_sync(body, blen);
    case MSG_WIDGET_PUT: return handle_widget_put(body, blen);
    case MSG_WIDGET_DEL:
        if (blen < 1) {
            return ST_BAD_FORMAT;
        }
        widget_store_del(body[0]);
        ESP_LOGI(TAG, "widget %u deleted", body[0]);
        return ST_OK;
    case MSG_ALERT:      return handle_alert(body, blen);
    default:
        ESP_LOGW(TAG, "unknown message 0x%02x", msg[0]);
        return ST_UNKNOWN;
    }
}

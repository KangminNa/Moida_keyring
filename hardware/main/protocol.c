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

/* [key][len][bytes] 반복을 읽어 위젯 필드에 채운다. */
static bool parse_fields(const uint8_t *p, size_t len, widget_t *w)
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
        switch (key) {
        case FIELD_TITLE: copy_utf8(w->title, sizeof(w->title), v, flen); break;
        case FIELD_VALUE: copy_utf8(w->value, sizeof(w->value), v, flen); break;
        case FIELD_SUB:   copy_utf8(w->sub, sizeof(w->sub), v, flen); break;
        case FIELD_TARGET:
            if (flen != 4) {
                return false;
            }
            w->target = rd_u32(v);
            break;
        case FIELD_ROW:
            if (w->row_count < WIDGET_ROWS_MAX) {
                copy_utf8(w->rows[w->row_count], WIDGET_TEXT_LEN, v, flen);
                w->row_count++;
            }
            break;
        default:
            break;  /* 모르는 필드는 무시 (앞으로 추가될 필드와 호환) */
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
    /* tz_offset(len >= 6)은 시계 화면을 만들 때 사용 예정 */
    ESP_LOGI(TAG, "time synced: %lu", (unsigned long)tv.tv_sec);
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
    if (w.id == 0xFF || w.tpl < TPL_TEXT || w.tpl > TPL_LIST) {
        return ST_BAD_FORMAT;
    }
    if (!parse_fields(&p[8], len - 8, &w)) {
        return ST_BAD_FORMAT;
    }
    if (!widget_store_put(&w)) {
        return ST_STORE_FULL;
    }
    ESP_LOGI(TAG, "widget %u put (tpl=%u, title=%s)", w.id, w.tpl, w.title);
    return ST_OK;
}

static uint8_t handle_alert(const uint8_t *p, size_t len)
{
    if (len < 1) {
        return ST_BAD_FORMAT;
    }
    widget_t w = {0};
    w.tpl = TPL_TEXT;
    w.dwell_s = p[0];
    if (!parse_fields(&p[1], len - 1, &w)) {
        return ST_BAD_FORMAT;
    }
    widget_store_set_alert(&w);
    ESP_LOGI(TAG, "alert: %s", w.title);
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

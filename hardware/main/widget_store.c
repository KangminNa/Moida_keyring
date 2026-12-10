#include "widget_store.h"

#include <string.h>
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "nvs.h"

static const char *TAG = "widgets";

#define NVS_NS   "moida"
#define NVS_KEY  "widgets"
#define NVS_VER_KEY "widgets_v"
#define STORE_VERSION 2     /* widget_t 구조가 바뀌면 올린다 (이전 저장값은 버림). 2 = 프로토콜 v1 필드 */

static widget_t s_slots[WIDGET_MAX];

/* 알림 대기열 (원형 아님: 앞에서 꺼내고 뒤로 당긴다. 최대 5개라 충분) */
#define ALERT_MULTI_S 4
static alert_t s_alerts[ALERT_QUEUE_MAX];
static int     s_alert_n;
static int     s_alert_seen;        /* 이번 묶음에서 이미 보여 주고 넘긴 수 ("2/3") */
static int64_t s_alert_since_us;    /* 맨 앞 알림을 보여 주기 시작한 때 (esp_timer 기준, 시계 동기화와 무관) */
static SemaphoreHandle_t s_lock;
static SemaphoreHandle_t s_flash;   /* NVS 쓰기 ↔ 화면 전송 */

void flash_guard_take(void)
{
    xSemaphoreTake(s_flash, portMAX_DELAY);
}

void flash_guard_give(void)
{
    xSemaphoreGive(s_flash);
}

static void save_locked(void)
{
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) {
        ESP_LOGW(TAG, "nvs open failed");
        return;
    }
    flash_guard_take();
    nvs_set_u8(h, NVS_VER_KEY, STORE_VERSION);
    esp_err_t err = nvs_set_blob(h, NVS_KEY, s_slots, sizeof(s_slots));
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    flash_guard_give();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "save failed: %s", esp_err_to_name(err));
    }
    nvs_close(h);
}

void widget_store_init(void)
{
    s_lock = xSemaphoreCreateMutex();
    s_flash = xSemaphoreCreateMutex();
    memset(s_slots, 0, sizeof(s_slots));

    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READONLY, &h) != ESP_OK) {
        return;     /* 처음 부팅: 저장된 값 없음 */
    }
    uint8_t ver = 0;
    size_t len = sizeof(s_slots);
    if (nvs_get_u8(h, NVS_VER_KEY, &ver) == ESP_OK && ver == STORE_VERSION &&
        nvs_get_blob(h, NVS_KEY, s_slots, &len) == ESP_OK && len == sizeof(s_slots)) {
        ESP_LOGI(TAG, "restored %u widgets", widget_store_count());
    } else {
        memset(s_slots, 0, sizeof(s_slots));
    }
    nvs_close(h);
}

static bool is_visible(const widget_t *w, uint32_t now)
{
    if (!w->used) {
        return false;
    }
    /* now == 0 이면 시계가 아직 동기화되지 않은 것. 만료 판단을 하지 않는다. */
    if (w->expires_at != 0 && now != 0 && now >= w->expires_at) {
        return false;
    }
    return true;
}

bool widget_store_put(const widget_t *w)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    int slot = -1;
    for (int i = 0; i < WIDGET_MAX; i++) {
        if (s_slots[i].used && s_slots[i].id == w->id) {
            slot = i;
            break;
        }
        if (slot < 0 && !s_slots[i].used) {
            slot = i;   /* 첫 빈 칸을 후보로 두되, 뒤에 같은 id가 있으면 그 칸을 쓴다 */
        }
    }
    if (slot >= 0) {
        s_slots[slot] = *w;
        s_slots[slot].used = 1;
        save_locked();
    }
    xSemaphoreGive(s_lock);
    return slot >= 0;
}

void widget_store_del(uint8_t id)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    for (int i = 0; i < WIDGET_MAX; i++) {
        if (id == 0xFF || (s_slots[i].used && s_slots[i].id == id)) {
            memset(&s_slots[i], 0, sizeof(widget_t));
        }
    }
    save_locked();
    xSemaphoreGive(s_lock);
}

bool widget_store_get(int slot, uint32_t now, widget_t *out)
{
    if (slot < 0 || slot >= WIDGET_MAX) {
        return false;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool ok = is_visible(&s_slots[slot], now);
    if (ok) {
        *out = s_slots[slot];
    }
    xSemaphoreGive(s_lock);
    return ok;
}

bool widget_store_next(int after, uint32_t now, widget_t *out, int *slot)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool found = false;
    for (int n = 1; n <= WIDGET_MAX; n++) {
        int i = ((after < 0 ? -1 : after) + n) % WIDGET_MAX;
        if (is_visible(&s_slots[i], now)) {
            *out = s_slots[i];
            *slot = i;
            found = true;
            break;
        }
    }
    xSemaphoreGive(s_lock);
    return found;
}

void widget_store_position(int slot, uint32_t now, uint8_t *page, uint8_t *pages)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    uint8_t n = 0, p = 0;
    for (int i = 0; i < WIDGET_MAX; i++) {
        if (is_visible(&s_slots[i], now)) {
            if (i == slot) {
                p = n;
            }
            n++;
        }
    }
    xSemaphoreGive(s_lock);
    *page = p;
    *pages = n;
}

/* ---------------------------------------------------------------- 알림 */

static void alert_pop_locked(void)
{
    if (s_alert_n == 0) {
        return;
    }
    memmove(&s_alerts[0], &s_alerts[1], sizeof(alert_t) * (s_alert_n - 1));
    s_alert_n--;
    s_alert_seen = s_alert_n ? s_alert_seen + 1 : 0;
    s_alert_since_us = esp_timer_get_time();
}

void alert_push(const alert_t *a)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    if (s_alert_n == ALERT_QUEUE_MAX) {
        alert_pop_locked();     /* 가장 오래된 것을 버림 */
    }
    if (s_alert_n == 0) {
        s_alert_seen = 0;
        s_alert_since_us = esp_timer_get_time();
    }
    s_alerts[s_alert_n++] = *a;
    xSemaphoreGive(s_lock);
}

bool alert_current(alert_t *out, int *index, int *total)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    int64_t now = esp_timer_get_time();
    while (s_alert_n > 0) {
        int dwell = s_alert_n > 1 ? ALERT_MULTI_S : (s_alerts[0].dwell_s ? s_alerts[0].dwell_s : 5);
        if (now - s_alert_since_us < (int64_t)dwell * 1000000) {
            break;
        }
        alert_pop_locked();
    }
    bool ok = s_alert_n > 0;
    if (ok) {
        *out = s_alerts[0];
        *index = s_alert_seen;
        *total = s_alert_seen + s_alert_n;
    }
    xSemaphoreGive(s_lock);
    return ok;
}

bool alert_dismiss(void)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool had = s_alert_n > 0;
    alert_pop_locked();
    xSemaphoreGive(s_lock);
    return had;
}

uint8_t widget_store_count(void)
{
    uint8_t n = 0;
    for (int i = 0; i < WIDGET_MAX; i++) {
        n += s_slots[i].used ? 1 : 0;
    }
    return n;
}

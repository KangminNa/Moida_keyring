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
#define STORE_VERSION 1     /* widget_t 구조가 바뀌면 올린다 (이전 저장값은 버림) */

static widget_t s_slots[WIDGET_MAX];
static widget_t s_alert;
static int64_t  s_alert_until_us;   /* esp_timer 기준. 시계 동기화와 무관하게 동작 */
static SemaphoreHandle_t s_lock;

static void save_locked(void)
{
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) {
        ESP_LOGW(TAG, "nvs open failed");
        return;
    }
    nvs_set_u8(h, NVS_VER_KEY, STORE_VERSION);
    esp_err_t err = nvs_set_blob(h, NVS_KEY, s_slots, sizeof(s_slots));
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "save failed: %s", esp_err_to_name(err));
    }
    nvs_close(h);
}

void widget_store_init(void)
{
    s_lock = xSemaphoreCreateMutex();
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

void widget_store_set_alert(const widget_t *w)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_alert = *w;
    s_alert.used = 1;
    uint8_t dwell = w->dwell_s ? w->dwell_s : 5;
    s_alert_until_us = esp_timer_get_time() + (int64_t)dwell * 1000000;
    xSemaphoreGive(s_lock);
}

bool widget_store_get_alert(widget_t *out)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool active = s_alert.used && esp_timer_get_time() < s_alert_until_us;
    if (active) {
        *out = s_alert;
    } else {
        s_alert.used = 0;
    }
    xSemaphoreGive(s_lock);
    return active;
}

uint8_t widget_store_count(void)
{
    uint8_t n = 0;
    for (int i = 0; i < WIDGET_MAX; i++) {
        n += s_slots[i].used ? 1 : 0;
    }
    return n;
}

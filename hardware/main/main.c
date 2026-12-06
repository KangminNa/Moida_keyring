#include <stdio.h>
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs_flash.h"

#include "ble_link.h"
#include "display.h"
#include "protocol.h"
#include "widget_store.h"

/* MOIDA KEY 펌웨어 진입점.
 * 앱이 BLE로 보낸 위젯을 저장해 두고, 각 위젯의 dwell_s(초)마다 다음 위젯으로 넘기며 표시한다.
 * 폰과 연결이 끊겨도 저장된 위젯을 계속 보여 주고, COUNTDOWN은 기기 시계로 계속 줄어든다.
 * 설계: docs/ARCHITECTURE.md */

/* 이전 Wi-Fi 설정 페이지(wifi_setup.c). BLE 구조에서는 쓰지 않으므로 기본은 꺼 둔다. */
#define ENABLE_WIFI_SETUP 0
#if ENABLE_WIFI_SETUP
#include "wifi_setup.h"
#endif

#define TICK_MS        250  /* 화면 갱신 주기 (ALERT 반응 속도) */
#define DEFAULT_DWELL  5    /* dwell_s가 0일 때 */

static void init_nvs(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);
}

void app_main(void)
{
    init_nvs();                 /* BLE 스택과 위젯 저장소가 모두 NVS를 씀 */
    widget_store_init();
    display_init();
    display_idle(false);
    ble_link_init();

#if ENABLE_WIFI_SETUP
    wifi_setup_start();
#endif

    int slot = -1;              /* 지금 보여 주는 위젯의 칸 번호, -1 = 없음 */
    int64_t shown_since_ms = 0;
    widget_t w;

    while (1) {
        uint32_t now = protocol_now();
        int64_t now_ms = esp_timer_get_time() / 1000;

        if (widget_store_get_alert(&w)) {
            display_render(&w, now);
        } else {
            /* 현재 위젯이 사라졌거나(삭제·만료) 표시 시간이 지났으면 다음 위젯으로 */
            bool have = widget_store_get(slot, now, &w);
            uint8_t dwell = (have && w.dwell_s) ? w.dwell_s : DEFAULT_DWELL;
            if (!have || now_ms - shown_since_ms >= (int64_t)dwell * 1000) {
                int next;
                if (widget_store_next(slot, now, &w, &next)) {
                    slot = next;
                    have = true;
                } else {
                    slot = -1;
                    have = false;
                }
                shown_since_ms = now_ms;
            }
            if (have) {
                display_render(&w, now);    /* 같은 위젯도 매번 다시 그림: 카운트다운·내용 갱신 반영 */
            } else {
                display_idle(ble_link_connected());
            }
        }
        vTaskDelay(pdMS_TO_TICKS(TICK_MS));
    }
}

#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs_flash.h"

#include "ble_link.h"
#include "dev_reset.h"
#include "display.h"
#include "identity.h"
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

/* 버튼: 개발 보드의 BOOT 버튼(GPIO0). 실제 키링 버튼을 달면 핀만 바꾼다.
 *  - 짧게 누르기: 등록 대기 (새 폰 본딩 허용, ble_link.c)
 *  - 10초 누르기: 공장 초기화 (claim secret 재생성 + 위젯·본딩 삭제) */
#define BUTTON_GPIO        GPIO_NUM_0
#define FACTORY_RESET_MS   10000

static void button_init(void)
{
    gpio_config_t c = {
        .pin_bit_mask = 1ULL << BUTTON_GPIO,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    gpio_config(&c);
}

/* 버튼 상태를 보고 처리한다. 화면을 직접 썼으면 true (이번 틱에는 위젯을 그리지 않음)
 * 알림이 떠 있을 때 짧게 누르면 그 알림을 닫는다 (등록 대기로 바꾸지 않음). */
static bool handle_button(int64_t now_ms)
{
    static int64_t pressed_since = -1;
    bool down = gpio_get_level(BUTTON_GPIO) == 0;
    if (down) {
        if (pressed_since < 0) {
            pressed_since = now_ms;
        }
        int64_t held = now_ms - pressed_since;
        if (held >= FACTORY_RESET_MS) {
            display_factory_reset(0);
            identity_factory_reset();      /* 재시작하므로 돌아오지 않음 */
        }
        if (held >= 2000) {
            display_factory_reset((int)((FACTORY_RESET_MS - held) / 1000) + 1);
            return true;
        }
        return false;
    }
    if (pressed_since >= 0) {
        if (now_ms - pressed_since < 2000 && !alert_dismiss()) {
            ble_link_open_pairing();       /* 짧게 눌렀다 뗌 */
        }
        pressed_since = -1;
    }
    return false;
}

/* 등록 중 안내. 화면을 썼으면 true */
static bool show_pairing(void)
{
    uint32_t code;
    if (ble_link_pair_code(&code)) {
        display_pair_code(code);
        return true;
    }
    int left = ble_link_pairing_seconds_left();
    if (left > 0) {
        display_pairing_ready(identity_serial(), left);
        return true;
    }
    return false;
}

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
    dev_reset_check();          /* ⚠ 임시(개발용): 새 펌웨어면 초기화 — NVS를 읽는 모듈보다 먼저 */
    widget_store_init();
    identity_init();            /* 광고(serial 뒷자리)에 쓰므로 BLE보다 먼저 */
    display_init();
    button_init();
    ble_link_init();

#if ENABLE_WIFI_SETUP
    wifi_setup_start();
#endif

    int slot = -1;              /* 지금 보여 주는 위젯의 칸 번호, -1 = 없음 */
    int64_t shown_since_ms = 0;
    widget_t w;
    alert_t a;

    while (1) {
        int64_t now_ms = esp_timer_get_time() / 1000;
        display_ctx_t ctx = {
            .now = protocol_now(),
            .now_ms = now_ms,
            .tz_min = protocol_tz_offset_min(),
            .connected = ble_link_connected(),
        };
        int a_index, a_total;

        if (handle_button(now_ms) || show_pairing()) {
            /* 버튼·등록 안내가 화면을 차지함 */
        } else if (alert_current(&a, &a_index, &a_total)) {
            display_alert(&a, a_index, a_total, &ctx);
        } else {
            /* 현재 위젯이 사라졌거나(삭제·만료) 표시 시간이 지났으면 다음 위젯으로 */
            bool have = widget_store_get(slot, ctx.now, &w);
            uint8_t dwell = (have && w.dwell_s) ? w.dwell_s : DEFAULT_DWELL;
            if (!have || now_ms - shown_since_ms >= (int64_t)dwell * 1000) {
                int next;
                if (widget_store_next(slot, ctx.now, &w, &next)) {
                    slot = next;
                    have = true;
                } else {
                    slot = -1;
                    have = false;
                }
                shown_since_ms = now_ms;
            }
            if (have) {
                widget_store_position(slot, ctx.now, &ctx.page, &ctx.pages);
                display_widget(&w, &ctx);   /* 같은 위젯도 매번 다시 그림: 카운트다운·애니메이션 반영 */
            } else {
                display_idle(&ctx);
            }
        }
        vTaskDelay(pdMS_TO_TICKS(TICK_MS));
    }
}

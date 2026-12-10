#include "sdkconfig.h"

#include "oled_panel.h"

#include <string.h>
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "esp_log.h"
#include "esp_rom_sys.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "widget_store.h"

static const char *TAG = "oled";

#if CONFIG_MOIDA_DISPLAY_SH1106
#define COL_OFFSET 2    /* SH1106 메모리는 132열: 화면은 2열부터 */
#else
#define COL_OFFSET 0
#endif

#define I2C_TIMEOUT_MS 200   /* 한 page 129바이트 ≈ 3ms. 넉넉히 */
#define RETRY_US   2000000   /* 패널이 대답하지 않을 때 다시 해 보는 간격 */
#define REFRESH_US 5000000   /* 설정·화면 전체를 다시 보내는 간격 */

static i2c_master_bus_handle_t s_bus;
static i2c_master_dev_handle_t s_dev;
static uint8_t s_shown[GFX_W * GFX_H / 8];
static bool s_ready, s_valid;
static int64_t s_retry_at_us, s_refresh_at_us;

/* 명령 여러 개: [0x00][cmd...] */
static esp_err_t cmd(const uint8_t *c, size_t n)
{
    uint8_t b[32];
    b[0] = 0x00;
    memcpy(b + 1, c, n);
    return i2c_master_transmit(s_dev, b, n + 1, I2C_TIMEOUT_MS);
}

/* 패널 초기화 명령. 성공하면 true */
static bool panel_start(void)
{
    static const uint8_t init[] = {
        0xAE,             /* 끄기 */
        0xD5, 0x80,       /* 클럭 */
        0xA8, 0x3F,       /* 64줄 */
        0xD3, 0x00,       /* 세로 오프셋 0 */
        0x40,             /* 시작 줄 0 */
#if CONFIG_MOIDA_DISPLAY_SH1106
        0xAD, 0x8B,       /* DC-DC 켜기 */
#else
        0x8D, 0x14,       /* 차지 펌프 켜기 */
        0x20, 0x02,       /* page 주소 방식 (SH1106과 같게) */
#endif
        0xA1,             /* 좌우 뒤집기: 핀이 위쪽인 모듈 기준 */
        0xC8,             /* 상하 뒤집기 */
        0xDA, 0x12,
        0x81, 0xCF,       /* 밝기 */
        0xD9, 0xF1,
        0xDB, 0x40,
        0xA4,             /* 메모리 내용대로 표시 */
        0xA6,             /* 반전 안 함 */
        0xAF,             /* 켜기 */
    };
    esp_err_t err = cmd(init, sizeof(init));
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "init failed: %s", esp_err_to_name(err));
        return false;
    }
    s_valid = false;   /* 패널 메모리 내용을 모르니 다음 flush에서 전체를 보낸다 */
    s_refresh_at_us = esp_timer_get_time() + REFRESH_US;
    ESP_LOGI(TAG, "panel ready");
    return true;
}

/* 켜진 채로 다시 보내도 되는 설정. 전원이 흔들려 패널이 혼자 리셋되면 화면이 꺼지고(리셋 기본값 = 끔)
 * 좌우·상하 방향도 처음으로 돌아가는데, 이것을 주기적으로 보내 몇 초 안에 되살린다.
 * SH1106의 DC-DC 명령(0xAD)은 화면이 꺼져 있을 때만 보내야 해서 뺐다 (리셋 기본값이 '켬'이라 괜찮다). */
static esp_err_t panel_refresh(void)
{
    static const uint8_t keep[] = {
#if !CONFIG_MOIDA_DISPLAY_SH1106
        0x8D, 0x14,       /* 차지 펌프 켜기 (SSD1306은 리셋 기본값이 '끔') */
#endif
        0xA1, 0xC8,       /* 방향 */
        0x81, 0xCF,       /* 밝기 */
        0xA4, 0xA6,
        0xAF,             /* 켜기 */
    };
    return cmd(keep, sizeof(keep));
}

/* 전송 실패: 다음 flush에서 버스를 풀고 패널을 처음부터 다시 켠다 */
static void panel_lost(esp_err_t err)
{
    static uint32_t s_fails;
    if (s_fails++ % 50 == 0) {
        ESP_LOGW(TAG, "write failed: %s (%lu times) — re-initializing panel", esp_err_to_name(err), (unsigned long)s_fails);
    }
    s_ready = false;
    s_valid = false;
    s_retry_at_us = 0;   /* 첫 재시도는 바로 (다음 화면 갱신 때) */
}

bool oled_panel_init(void)
{
    /* 배선 확인: I2C 선은 쉬는 동안 1(풀업)이어야 한다. 0이면 선이 GND에 붙었거나 모듈이 선을 잡고 있다 */
    gpio_config_t probe = {
        .pin_bit_mask = (1ULL << CONFIG_MOIDA_OLED_SDA) | (1ULL << CONFIG_MOIDA_OLED_SCL),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    gpio_config(&probe);
    esp_rom_delay_us(50);
    ESP_LOGI(TAG, "idle lines: SDA(GPIO%d)=%d SCL(GPIO%d)=%d (both should be 1)", CONFIG_MOIDA_OLED_SDA,
             gpio_get_level(CONFIG_MOIDA_OLED_SDA), CONFIG_MOIDA_OLED_SCL, gpio_get_level(CONFIG_MOIDA_OLED_SCL));
    gpio_reset_pin(CONFIG_MOIDA_OLED_SDA);
    gpio_reset_pin(CONFIG_MOIDA_OLED_SCL);

    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = CONFIG_MOIDA_OLED_SDA,
        .scl_io_num = CONFIG_MOIDA_OLED_SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,   /* 모듈에 풀업 저항이 있으면 그것이 쓰인다 */
    };
    if (i2c_new_master_bus(&bus_cfg, &s_bus) != ESP_OK) {
        ESP_LOGE(TAG, "i2c bus init failed");
        return false;
    }
    i2c_device_config_t dev_cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = CONFIG_MOIDA_OLED_ADDR,
        /* 100kHz: 풀업 저항이 약한 모듈도 안정적으로 (전체 화면 1KB ≈ 95ms, 보통은 바뀐 page만 보낸다) */
        .scl_speed_hz = 100000,
    };
    if (i2c_master_bus_add_device(s_bus, &dev_cfg, &s_dev) != ESP_OK) {
        ESP_LOGE(TAG, "i2c device add failed");
        return false;
    }

    s_ready = panel_start();
    for (int i = 1; i < 5 && !s_ready; i++) {
        vTaskDelay(pdMS_TO_TICKS(100));     /* 켜진 직후에는 대답하지 않는 모듈이 있다 */
        s_ready = panel_start();
    }
    if (!s_ready) {
        ESP_LOGE(TAG, "panel not responding at 0x%02x (SDA %d, SCL %d) — will keep retrying", CONFIG_MOIDA_OLED_ADDR, CONFIG_MOIDA_OLED_SDA, CONFIG_MOIDA_OLED_SCL);
        for (uint16_t a = 0x3C; a <= 0x3D; a++) {
            ESP_LOGE(TAG, "  probe 0x%02x: %s", a, esp_err_to_name(i2c_master_probe(s_bus, a, I2C_TIMEOUT_MS)));
        }
    }
    return s_ready;
}

void oled_panel_flush(const gfx_t *g)
{
    int64_t now = esp_timer_get_time();
    if (!s_ready) {
        /* 처음에 실패했거나 전송이 끊겼으면 다시 켠다. 그래도 안 되면 2초마다 (선을 다시 꽂은 경우) */
        if (!s_dev || now < s_retry_at_us) {
            return;
        }
        s_retry_at_us = now + RETRY_US;
        flash_guard_take();
        i2c_master_bus_reset(s_bus);   /* 패널이 SDA를 잡고 있으면 클럭을 보내 놓아 준다 */
        s_ready = panel_start();
        flash_guard_give();
        if (!s_ready) {
            return;
        }
    } else if (now >= s_refresh_at_us) {
        s_refresh_at_us = now + REFRESH_US;
        flash_guard_take();
        esp_err_t err = panel_refresh();
        flash_guard_give();
        if (err != ESP_OK) {
            panel_lost(err);
            return;
        }
        s_valid = false;   /* 패널이 리셋됐다면 메모리도 지워졌으니 전체를 다시 보낸다 (≈95ms) */
    }
    /* 플래시(NVS) 쓰기 중에는 I2C 인터럽트가 멈춰 전송이 끊긴다: 쓰기가 끝날 때까지 기다린다 */
    flash_guard_take();
    for (int page = 0; page < GFX_H / 8; page++) {
        const uint8_t *row = &g->buf[page * GFX_W];
        uint8_t *shown = &s_shown[page * GFX_W];
        if (s_valid && memcmp(row, shown, GFX_W) == 0) {
            continue;
        }
        uint8_t addr[] = { (uint8_t)(0xB0 + page), (uint8_t)(0x00 + (COL_OFFSET & 0x0F)), (uint8_t)(0x10 + (COL_OFFSET >> 4)) };
        uint8_t data[1 + GFX_W];
        data[0] = 0x40;
        memcpy(data + 1, row, GFX_W);
        esp_err_t err = cmd(addr, sizeof(addr));
        if (err == ESP_OK) {
            err = i2c_master_transmit(s_dev, data, sizeof(data), I2C_TIMEOUT_MS);
        }
        if (err != ESP_OK) {
            flash_guard_give();
            panel_lost(err);
            return;
        }
        memcpy(shown, row, GFX_W);
    }
    s_valid = true;
    flash_guard_give();
}

#include "sdkconfig.h"
#if !CONFIG_MOIDA_DISPLAY_LCD1602

#include "oled_panel.h"

#include <string.h>
#include "driver/i2c_master.h"
#include "esp_log.h"

static const char *TAG = "oled";

#if CONFIG_MOIDA_DISPLAY_SH1106
#define COL_OFFSET 2    /* SH1106 메모리는 132열: 화면은 2열부터 */
#else
#define COL_OFFSET 0
#endif

#define I2C_TIMEOUT_MS 50

static i2c_master_dev_handle_t s_dev;
static uint8_t s_shown[GFX_W * GFX_H / 8];
static bool s_ready, s_valid;

/* 명령 여러 개: [0x00][cmd...] */
static esp_err_t cmd(const uint8_t *c, size_t n)
{
    uint8_t b[32];
    b[0] = 0x00;
    memcpy(b + 1, c, n);
    return i2c_master_transmit(s_dev, b, n + 1, I2C_TIMEOUT_MS);
}

bool oled_panel_init(void)
{
    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = CONFIG_MOIDA_OLED_SDA,
        .scl_io_num = CONFIG_MOIDA_OLED_SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,   /* 모듈에 풀업 저항이 있으면 그것이 쓰인다 */
    };
    i2c_master_bus_handle_t bus;
    if (i2c_new_master_bus(&bus_cfg, &bus) != ESP_OK) {
        ESP_LOGE(TAG, "i2c bus init failed");
        return false;
    }
    i2c_device_config_t dev_cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = CONFIG_MOIDA_OLED_ADDR,
        .scl_speed_hz = 400000,
    };
    if (i2c_master_bus_add_device(bus, &dev_cfg, &s_dev) != ESP_OK) {
        ESP_LOGE(TAG, "i2c device add failed");
        return false;
    }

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
    if (cmd(init, sizeof(init)) != ESP_OK) {
        ESP_LOGE(TAG, "panel not responding at 0x%02x (SDA %d, SCL %d)", CONFIG_MOIDA_OLED_ADDR, CONFIG_MOIDA_OLED_SDA, CONFIG_MOIDA_OLED_SCL);
        return false;
    }
    s_ready = true;
    s_valid = false;
    ESP_LOGI(TAG, "panel ready");
    return true;
}

void oled_panel_flush(const gfx_t *g)
{
    if (!s_ready) {
        return;
    }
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
        if (cmd(addr, sizeof(addr)) != ESP_OK || i2c_master_transmit(s_dev, data, sizeof(data), I2C_TIMEOUT_MS) != ESP_OK) {
            s_valid = false;     /* 다음에 전체를 다시 */
            return;
        }
        memcpy(shown, row, GFX_W);
    }
    s_valid = true;
}

#endif /* !CONFIG_MOIDA_DISPLAY_LCD1602 */

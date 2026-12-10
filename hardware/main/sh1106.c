#include "sh1106.h"

#include <string.h>
#include "driver/i2c_master.h"
#include "esp_log.h"

static const char *TAG = "sh1106";

#define W      128
#define PAGES  8
#define I2C_TIMEOUT_MS 50

/* 첫 바이트(control byte): 0x00 = 뒤따르는 것이 명령, 0x40 = 화면 데이터 */
#define CTRL_CMD  0x00
#define CTRL_DATA 0x40

static i2c_master_bus_handle_t s_bus;
static i2c_master_dev_handle_t s_dev;
static bool s_ready;

static esp_err_t send(uint8_t ctrl, const uint8_t *buf, size_t len)
{
    uint8_t tx[1 + W];
    tx[0] = ctrl;
    memcpy(tx + 1, buf, len);
    return i2c_master_transmit(s_dev, tx, len + 1, I2C_TIMEOUT_MS);
}

bool sh1106_init(void)
{
    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = -1,                         /* 빈 포트 자동 선택 */
        .sda_io_num = SH1106_SDA_GPIO,
        .scl_io_num = SH1106_SCL_GPIO,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,   /* 모듈에 풀업 저항이 있어도 문제없음 */
    };
    if (i2c_new_master_bus(&bus_cfg, &s_bus) != ESP_OK) {
        ESP_LOGE(TAG, "I2C bus init failed");
        return false;
    }

    uint16_t addr = 0;
    const uint16_t candidates[] = { 0x3C, 0x3D };
    for (size_t i = 0; i < sizeof(candidates) / sizeof(candidates[0]); i++) {
        if (i2c_master_probe(s_bus, candidates[i], I2C_TIMEOUT_MS) == ESP_OK) {
            addr = candidates[i];
            break;
        }
    }
    if (!addr) {
        ESP_LOGE(TAG, "OLED not found at 0x3C/0x3D: check VCC->3V3, GND, SDA->GPIO%d, SCK->GPIO%d",
                 SH1106_SDA_GPIO, SH1106_SCL_GPIO);
        return false;
    }

    i2c_device_config_t dev_cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = addr,
        .scl_speed_hz = SH1106_I2C_HZ,
    };
    if (i2c_master_bus_add_device(s_bus, &dev_cfg, &s_dev) != ESP_OK) {
        ESP_LOGE(TAG, "I2C add device failed");
        return false;
    }

    /* SH1106 초기화 명령 (데이터시트 권장값) */
    static const uint8_t init_cmds[] = {
        0xAE,         /* 화면 끄기 */
        0xD5, 0x80,   /* 클럭 */
        0xA8, 0x3F,   /* 멀티플렉스 64줄 */
        0xD3, 0x00,   /* 세로 오프셋 0 */
        0x40,         /* 시작 줄 0 */
        0xAD, 0x8B,   /* 내장 DC-DC 켜기 */
        0xA1,         /* 좌우 반전 (모듈 방향에 맞춤) */
        0xC8,         /* 상하 반전 */
        0xDA, 0x12,   /* COM 핀 배치 */
        0x81, 0xCF,   /* 밝기 */
        0xD9, 0x22,   /* 프리차지 */
        0xDB, 0x35,   /* VCOMH */
        0xA4,         /* 메모리 내용대로 표시 */
        0xA6,         /* 반전 없음 (흰 글씨, 검은 바탕) */
    };
    if (send(CTRL_CMD, init_cmds, sizeof(init_cmds)) != ESP_OK) {
        ESP_LOGE(TAG, "init commands failed");
        return false;
    }

    /* 켜기 전에 화면 메모리를 비워 이전 잔상을 없앤다 */
    static const uint8_t zero[PAGES * W] = { 0 };
    s_ready = true;
    sh1106_flush(zero);
    static const uint8_t on[] = { 0xAF };
    send(CTRL_CMD, on, sizeof(on));

    ESP_LOGI(TAG, "OLED ready at 0x%02X", addr);
    return true;
}

void sh1106_flush(const uint8_t *fb)
{
    if (!s_ready) {
        return;
    }
    for (int page = 0; page < PAGES; page++) {
        const uint8_t cmd[] = {
            (uint8_t)(0xB0 | page),                          /* 페이지(가로 8줄 묶음) 선택 */
            (uint8_t)(0x00 | (SH1106_COL_OFFSET & 0x0F)),     /* 시작 칸 하위 4비트 */
            (uint8_t)(0x10 | (SH1106_COL_OFFSET >> 4)),       /* 시작 칸 상위 4비트 */
        };
        if (send(CTRL_CMD, cmd, sizeof(cmd)) != ESP_OK ||
            send(CTRL_DATA, fb + page * W, W) != ESP_OK) {
            ESP_LOGW(TAG, "flush failed at page %d", page);
            return;
        }
    }
}

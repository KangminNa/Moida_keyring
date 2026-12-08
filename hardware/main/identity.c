#include "identity.h"

#include <stdio.h>
#include <string.h>
#include "bootloader_random.h"
#include "esp_app_desc.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_random.h"
#include "esp_system.h"
#include "host/ble_store.h"
#include "nvs.h"

#include "widget_store.h"

static const char *TAG = "identity";

#define NVS_NS      "identity"
#define NVS_SECRET  "secret"
#define SECRET_LEN  32

static char s_serial[16];
static char s_secret[48];   /* base64url(32바이트) = 43자 */

static void base64url(const uint8_t *in, size_t len, char *out)
{
    static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    size_t o = 0;
    for (size_t i = 0; i < len; i += 3) {
        uint32_t v = (uint32_t)in[i] << 16;
        if (i + 1 < len) v |= (uint32_t)in[i + 1] << 8;
        if (i + 2 < len) v |= in[i + 2];
        out[o++] = T[(v >> 18) & 63];
        out[o++] = T[(v >> 12) & 63];
        if (i + 1 < len) out[o++] = T[(v >> 6) & 63];
        if (i + 2 < len) out[o++] = T[v & 63];
    }
    out[o] = '\0';
}

/* 새 secret을 만들어 저장한다. 무선이 켜지기 전에도 진짜 난수가 나오도록 하드웨어 난수원을 잠깐 켠다 */
static void new_secret(uint8_t raw[SECRET_LEN])
{
    bootloader_random_enable();
    esp_fill_random(raw, SECRET_LEN);
    bootloader_random_disable();

    nvs_handle_t h;
    ESP_ERROR_CHECK(nvs_open(NVS_NS, NVS_READWRITE, &h));
    ESP_ERROR_CHECK(nvs_set_blob(h, NVS_SECRET, raw, SECRET_LEN));
    ESP_ERROR_CHECK(nvs_commit(h));
    nvs_close(h);
}

void identity_init(void)
{
    uint8_t mac[6];
    esp_efuse_mac_get_default(mac);
    snprintf(s_serial, sizeof(s_serial), "MK1-%02X%02X%02X", mac[3], mac[4], mac[5]);

    uint8_t raw[SECRET_LEN];
    size_t len = sizeof(raw);
    nvs_handle_t h;
    bool have = false;
    if (nvs_open(NVS_NS, NVS_READONLY, &h) == ESP_OK) {
        have = nvs_get_blob(h, NVS_SECRET, raw, &len) == ESP_OK && len == SECRET_LEN;
        nvs_close(h);
    }
    if (!have) {
        new_secret(raw);
        ESP_LOGI(TAG, "new claim secret created");
    }
    base64url(raw, SECRET_LEN, s_secret);
    memset(raw, 0, sizeof(raw));
    ESP_LOGI(TAG, "serial %s, fw %s", s_serial, esp_app_get_description()->version);
}

const char *identity_serial(void)
{
    return s_serial;
}

const char *identity_secret(void)
{
    return s_secret;
}

size_t identity_json(char *out, size_t cap)
{
    int n = snprintf(out, cap,
                     "{\"serial\":\"%s\",\"claimSecret\":\"%s\",\"hwModel\":\"%s\",\"fwVersion\":\"%s\",\"display\":\"%s\"}",
                     s_serial, s_secret, IDENTITY_HW_MODEL, esp_app_get_description()->version, IDENTITY_DISPLAY);
    return (n < 0 || (size_t)n >= cap) ? 0 : (size_t)n;
}

void identity_factory_reset(void)
{
    ESP_LOGW(TAG, "factory reset: new secret, widgets and bonds cleared");
    uint8_t raw[SECRET_LEN];
    new_secret(raw);
    memset(raw, 0, sizeof(raw));
    widget_store_del(0xFF);
    ble_store_clear();
    esp_restart();
}

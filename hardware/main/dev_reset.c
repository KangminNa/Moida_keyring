/* ⚠ 임시: 개발용 자동 초기화 — 출시 전에 menuconfig에서 "그대로 두기"로 바꾸거나 걷어 낸다.
 * 걷어 내는 법: 이 파일과 dev_reset.h, main.c의 dev_reset_check() 호출, main/CMakeLists.txt의 "dev_reset.c",
 *              Kconfig.projbuild의 MOIDA_DEV_RESET 선택을 지운다.
 *
 * 새 펌웨어를 올린 뒤 처음 켤 때 키링을 초기화한다. 개발 중 빌드할 때마다 폰 등록 흐름부터 다시 시험하려는 것이다.
 * "새 펌웨어" = 앱 ELF의 SHA-256이 지난번 켰을 때와 다름. 같은 바이너리를 다시 올리거나 그냥 재부팅하면 그대로 둔다.
 * 무엇을 지울지: menuconfig > MOIDA KEY > 개발용: 새 펌웨어를 올린 뒤 처음 켤 때 */

#include "dev_reset.h"

#include "sdkconfig.h"

#if !CONFIG_MOIDA_DEV_RESET_NONE

#include <string.h>
#include "esp_app_desc.h"
#include "esp_log.h"
#include "nvs.h"
#include "nvs_flash.h"

static const char *TAG = "dev_reset";

#define NVS_NS  "dev"
#define NVS_KEY "fw_sha"

static bool same_firmware(const uint8_t sha[32])
{
    uint8_t saved[32];
    size_t len = sizeof(saved);
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READONLY, &h) != ESP_OK) {
        return false;   /* 기록이 없음: 이 기능을 처음 넣은 펌웨어 */
    }
    bool same = nvs_get_blob(h, NVS_KEY, saved, &len) == ESP_OK && len == sizeof(saved) && memcmp(saved, sha, sizeof(saved)) == 0;
    nvs_close(h);
    return same;
}

static void remember(const uint8_t sha[32])
{
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) {
        return;
    }
    nvs_set_blob(h, NVS_KEY, sha, 32);
    nvs_commit(h);
    nvs_close(h);
}

#if CONFIG_MOIDA_DEV_RESET_PAIRING
static void erase_namespace(const char *ns)
{
    nvs_handle_t h;
    if (nvs_open(ns, NVS_READWRITE, &h) != ESP_OK) {
        return;
    }
    nvs_erase_all(h);
    nvs_commit(h);
    nvs_close(h);
}
#endif

void dev_reset_check(void)
{
    const uint8_t *sha = esp_app_get_description()->app_elf_sha256;
    if (same_firmware(sha)) {
        return;
    }
#if CONFIG_MOIDA_DEV_RESET_FACTORY
    /* NVS 전체: claim secret(identity), 폰 본딩(nimble_bond), 위젯(moida) — 버튼 10초 공장 초기화와 같은 결과 */
    ESP_LOGW(TAG, "new firmware: factory reset (claim secret, phone bonds, widgets)");
    ESP_ERROR_CHECK(nvs_flash_erase());
    ESP_ERROR_CHECK(nvs_flash_init());
#else
    /* claim secret은 남긴다: 다시 등록하면 서버가 "같은 키링"으로 보고 설정을 복원한다 */
    ESP_LOGW(TAG, "new firmware: clearing phone bonds and widgets (claim secret kept)");
    erase_namespace("nimble_bond");   /* NimBLE 본딩 (ESP-IDF ble_store_nvs.c NIMBLE_NVS_NAMESPACE) */
    erase_namespace("moida");         /* 위젯 (widget_store.c NVS_NS) */
#endif
    remember(sha);
}

#else

void dev_reset_check(void)
{
}

#endif

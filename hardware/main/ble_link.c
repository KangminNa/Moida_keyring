#include "ble_link.h"

#include <inttypes.h>
#include <string.h>
#include "esp_log.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"

#include "esp_timer.h"
#include "host/ble_store.h"

#include "display.h"
#include "identity.h"
#include "protocol.h"
#include "widget_store.h"

/* NimBLE 본딩 정보를 NVS에 저장 (CONFIG_BT_NIMBLE_NVS_PERSIST). 헤더가 없어 직접 선언 */
void ble_store_config_init(void);

static const char *TAG = "ble";

#define MSG_MAX       1024   /* 조립된 메시지 최대 크기 */
#define FRAME_HDR     3      /* seq, index, count */
#define FRAME_MAX     512    /* ATT 값 최대 길이 */

/* UUID 4d4f4944-4100-4b45-5900-00000000000X (NimBLE은 바이트를 역순으로 적는다) */
#define MOIDA_UUID(last) BLE_UUID128_INIT(last, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x59, \
                                          0x45, 0x4b, 0x00, 0x41, 0x44, 0x49, 0x4f, 0x4d)

static const ble_uuid128_t s_svc_uuid = MOIDA_UUID(0x00);
static const ble_uuid128_t s_rx_uuid  = MOIDA_UUID(0x01);
static const ble_uuid128_t s_tx_uuid  = MOIDA_UUID(0x02);
static const ble_uuid128_t s_id_uuid  = MOIDA_UUID(0x03);   /* IDENTITY: 보안 연결에서만 읽힘 */

static uint16_t s_tx_handle;
static uint16_t s_conn = BLE_HS_CONN_HANDLE_NONE;
static bool     s_tx_subscribed;
static uint8_t  s_own_addr_type;

/* ---- 프레임 조립 상태 (NimBLE 호스트 태스크에서만 접근) ---- */
static uint8_t  s_msg[MSG_MAX];
static size_t   s_msg_len;
static int      s_msg_seq = -1;     /* 조립 중인 seq, -1 = 없음 */
static uint8_t  s_next_index;

static void advertise(void);

/* ---- 등록(보안 연결) ----
 * 아무나 근처에서 본딩해 claim secret을 읽어 가지 못하도록, 새 본딩은 "등록 대기" 중에만 받는다.
 *  - 본딩된 폰이 하나도 없을 때(처음·공장 초기화 뒤)는 항상 받는다
 *  - 그 밖에는 BOOT 버튼을 짧게 눌러 PAIRING_WINDOW_S초 동안만 받는다 (폰 교체 등)
 * 이미 본딩된 폰은 등록 대기와 상관없이 다시 연결·암호화된다.
 * 숫자 확인: 키링에는 아직 확인 버튼이 없어 키링 쪽은 자동으로 "같음"을 보내고,
 * 사용자는 폰의 숫자와 키링 화면(지금은 시리얼 로그)의 숫자를 비교해 폰에서 확인한다. */
#define PAIRING_WINDOW_S 120

static int64_t  s_pairing_until_us;          /* 이 시각까지 새 본딩 허용 */
static uint32_t s_pair_code;                 /* 화면에 띄울 확인 숫자 */
static bool     s_pair_code_on;

static bool has_bonds(void)
{
    int n = 0;
    ble_store_util_count(BLE_STORE_OBJ_TYPE_OUR_SEC, &n);
    return n > 0;
}

static bool pairing_allowed(void)
{
    return !has_bonds() || esp_timer_get_time() < s_pairing_until_us;
}

/* ---------------------------------------------------------------- TX */

static void tx_send(const uint8_t *data, size_t len)
{
    if (s_conn == BLE_HS_CONN_HANDLE_NONE || !s_tx_subscribed) {
        return;
    }
    struct os_mbuf *om = ble_hs_mbuf_from_flat(data, len);
    if (om == NULL) {
        return;
    }
    int rc = ble_gatts_notify_custom(s_conn, s_tx_handle, om);   /* om은 스택이 해제 */
    if (rc != 0) {
        ESP_LOGW(TAG, "notify failed: %d", rc);
    }
}

static void send_ack(uint8_t seq, uint8_t status)
{
    uint8_t m[3] = {MSG_ACK, seq, status};
    tx_send(m, sizeof(m));
}

static void send_hello(void)
{
    uint8_t m[5] = {
        MSG_HELLO,
        PROTO_VERSION,
        display_type(),
        WIDGET_MAX,
        protocol_now() != 0 ? 1 : 0,
    };
    tx_send(m, sizeof(m));
}

/* ---------------------------------------------------------------- RX */

static void reset_assembly(void)
{
    s_msg_seq = -1;
    s_msg_len = 0;
    s_next_index = 0;
}

static void on_frame(const uint8_t *f, size_t len)
{
    if (len < FRAME_HDR) {
        return;
    }
    uint8_t seq = f[0], index = f[1], count = f[2];
    const uint8_t *chunk = f + FRAME_HDR;
    size_t clen = len - FRAME_HDR;

    if (count == 0) {
        send_ack(seq, ST_BAD_FORMAT);
        return;
    }
    if (index == 0) {
        reset_assembly();           /* 새 메시지 시작: 이전에 끊긴 조립은 버림 */
        s_msg_seq = seq;
    } else if (s_msg_seq != seq || index != s_next_index) {
        ESP_LOGW(TAG, "frame out of order (seq %u idx %u)", seq, index);
        reset_assembly();
        send_ack(seq, ST_BAD_FORMAT);
        return;
    }
    if (s_msg_len + clen > MSG_MAX) {
        reset_assembly();
        send_ack(seq, ST_TOO_LARGE);
        return;
    }
    memcpy(s_msg + s_msg_len, chunk, clen);
    s_msg_len += clen;
    s_next_index = index + 1;

    if (s_next_index == count) {
        uint8_t status = protocol_handle(s_msg, s_msg_len);
        reset_assembly();
        send_ack(seq, status);
    }
}

static int gatt_access(uint16_t conn_handle, uint16_t attr_handle,
                       struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    if (ctxt->op != BLE_GATT_ACCESS_OP_WRITE_CHR) {
        return BLE_ATT_ERR_UNLIKELY;
    }
    static uint8_t buf[FRAME_MAX];
    uint16_t len = 0;
    if (OS_MBUF_PKTLEN(ctxt->om) > sizeof(buf)) {
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    if (ble_hs_mbuf_to_flat(ctxt->om, buf, sizeof(buf), &len) != 0) {
        return BLE_ATT_ERR_UNLIKELY;
    }
    on_frame(buf, len);
    return 0;
}

/* IDENTITY 읽기: 스택이 READ_ENC|READ_AUTHEN을 검사하므로 여기까지 오면 숫자 확인을 거친 암호화 연결이다.
 * 긴 값은 스택이 offset에 맞춰 잘라 보낸다 (read blob) */
static int identity_access(uint16_t conn_handle, uint16_t attr_handle,
                           struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    if (ctxt->op != BLE_GATT_ACCESS_OP_READ_CHR) {
        return BLE_ATT_ERR_UNLIKELY;
    }
    char json[256];
    size_t n = identity_json(json, sizeof(json));
    if (n == 0) {
        return BLE_ATT_ERR_UNLIKELY;
    }
    ESP_LOGI(TAG, "identity read");
    return os_mbuf_append(ctxt->om, json, n) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
}

static const struct ble_gatt_svc_def s_services[] = {
    {
        .type = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid = &s_svc_uuid.u,
        .characteristics = (struct ble_gatt_chr_def[]) {
            {
                .uuid = &s_rx_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_NO_RSP,
            },
            {
                .uuid = &s_tx_uuid.u,
                .access_cb = gatt_access,
                .val_handle = &s_tx_handle,
                .flags = BLE_GATT_CHR_F_NOTIFY,
            },
            {
                .uuid = &s_id_uuid.u,
                .access_cb = identity_access,
                /* 읽으려 하면 폰 OS가 알아서 보안 연결(숫자 확인)을 시작한다 */
                .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_READ_ENC | BLE_GATT_CHR_F_READ_AUTHEN,
            },
            { 0 },
        },
    },
    { 0 },
};

/* ---------------------------------------------------------------- GAP */

static int gap_event(struct ble_gap_event *event, void *arg)
{
    switch (event->type) {
    case BLE_GAP_EVENT_CONNECT:
        if (event->connect.status == 0) {
            s_conn = event->connect.conn_handle;
            reset_assembly();
            ESP_LOGI(TAG, "connected");
        } else {
            advertise();
        }
        return 0;

    case BLE_GAP_EVENT_DISCONNECT:
        ESP_LOGI(TAG, "disconnected (reason %d)", event->disconnect.reason);
        s_conn = BLE_HS_CONN_HANDLE_NONE;
        s_tx_subscribed = false;
        s_pair_code_on = false;
        reset_assembly();
        advertise();
        return 0;

    case BLE_GAP_EVENT_PASSKEY_ACTION: {
        if (event->passkey.params.action != BLE_SM_IOACT_NUMCMP) {
            ESP_LOGW(TAG, "unsupported pairing action %d", event->passkey.params.action);
            return 0;
        }
        struct ble_sm_io io = {.action = BLE_SM_IOACT_NUMCMP, .numcmp_accept = 0};
        if (pairing_allowed()) {
            s_pair_code = event->passkey.params.numcmp;
            s_pair_code_on = true;
            io.numcmp_accept = 1;
            ESP_LOGI(TAG, "PAIRING CODE %06" PRIu32 " (check it matches the phone)", s_pair_code);
        } else {
            ESP_LOGW(TAG, "pairing refused: press BOOT briefly to allow a new phone");
        }
        ble_sm_inject_io(event->passkey.conn_handle, &io);
        return 0;
    }

    case BLE_GAP_EVENT_ENC_CHANGE: {
        s_pair_code_on = false;
        struct ble_gap_conn_desc d;
        if (ble_gap_conn_find(event->enc_change.conn_handle, &d) == 0) {
            ESP_LOGI(TAG, "encryption %s (authenticated %d, bonded %d)",
                     event->enc_change.status == 0 ? "on" : "failed", d.sec_state.authenticated, d.sec_state.bonded);
        }
        if (event->enc_change.status == 0) {
            s_pairing_until_us = 0;     /* 한 대 등록했으면 대기 끝 */
        }
        return 0;
    }

    case BLE_GAP_EVENT_REPEAT_PAIRING: {
        /* 폰이 본딩을 지우고 다시 페어링하려 함: 예전 본딩을 지우고 다시 받는다 (허용될 때만) */
        if (!pairing_allowed()) {
            return BLE_GAP_REPEAT_PAIRING_IGNORE;
        }
        struct ble_gap_conn_desc d;
        if (ble_gap_conn_find(event->repeat_pairing.conn_handle, &d) == 0) {
            ble_store_util_delete_peer(&d.peer_id_addr);
        }
        return BLE_GAP_REPEAT_PAIRING_RETRY;
    }

    case BLE_GAP_EVENT_ADV_COMPLETE:
        advertise();
        return 0;

    case BLE_GAP_EVENT_SUBSCRIBE:
        if (event->subscribe.attr_handle == s_tx_handle) {
            s_tx_subscribed = event->subscribe.cur_notify;
            if (s_tx_subscribed) {
                send_hello();
            }
        }
        return 0;

    case BLE_GAP_EVENT_MTU:
        ESP_LOGI(TAG, "mtu %d", event->mtu.value);
        return 0;

    default:
        return 0;
    }
}

static void advertise(void)
{
    /* 광고 패킷(31바이트)에 이름과 128비트 UUID가 함께 들어가지 않아
     * 이름은 광고에, 서비스 UUID는 스캔 응답에 넣는다. */
    struct ble_hs_adv_fields adv = {0};
    adv.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    adv.name = (uint8_t *)BLE_DEVICE_NAME;
    adv.name_len = strlen(BLE_DEVICE_NAME);
    adv.name_is_complete = 1;
    /* serial 뒷자리 6글자: 앱 찾기 화면에서 여러 키링을 구분 (회사 ID 0xFFFF = 시험용) */
    static uint8_t mfg[2 + 6];
    mfg[0] = 0xFF;
    mfg[1] = 0xFF;
    memcpy(mfg + 2, identity_serial() + 4, 6);
    adv.mfg_data = mfg;
    adv.mfg_data_len = sizeof(mfg);
    int rc = ble_gap_adv_set_fields(&adv);
    if (rc != 0) {
        ESP_LOGE(TAG, "adv fields: %d", rc);
        return;
    }

    struct ble_hs_adv_fields rsp = {0};
    rsp.uuids128 = (ble_uuid128_t *)&s_svc_uuid;
    rsp.num_uuids128 = 1;
    rsp.uuids128_is_complete = 1;
    rc = ble_gap_adv_rsp_set_fields(&rsp);
    if (rc != 0) {
        ESP_LOGE(TAG, "scan rsp fields: %d", rc);
        return;
    }

    struct ble_gap_adv_params params = {0};
    params.conn_mode = BLE_GAP_CONN_MODE_UND;
    params.disc_mode = BLE_GAP_DISC_MODE_GEN;
    rc = ble_gap_adv_start(s_own_addr_type, NULL, BLE_HS_FOREVER, &params, gap_event, NULL);
    if (rc != 0 && rc != BLE_HS_EALREADY) {
        ESP_LOGE(TAG, "adv start: %d", rc);
    }
}

static void on_sync(void)
{
    ble_hs_util_ensure_addr(0);
    ble_hs_id_infer_auto(0, &s_own_addr_type);
    advertise();
    ESP_LOGI(TAG, "advertising as %s", BLE_DEVICE_NAME);
}

static void on_reset(int reason)
{
    ESP_LOGW(TAG, "host reset: %d", reason);
}

static void host_task(void *param)
{
    nimble_port_run();              /* nimble_port_stop()이 불릴 때까지 반환하지 않음 */
    nimble_port_freertos_deinit();
}

void ble_link_init(void)
{
    ESP_ERROR_CHECK(nimble_port_init());

    ble_hs_cfg.sync_cb = on_sync;
    ble_hs_cfg.reset_cb = on_reset;
    ble_hs_cfg.store_status_cb = ble_store_util_status_rr;   /* 본딩 칸이 차면 가장 오래된 것부터 지움 */

    /* 보안 연결: LE Secure Connections + 숫자 확인(MITM 방지) + 본딩 */
    ble_hs_cfg.sm_io_cap = BLE_SM_IO_CAP_DISP_YES_NO;
    ble_hs_cfg.sm_sc = 1;
    ble_hs_cfg.sm_mitm = 1;
    ble_hs_cfg.sm_bonding = 1;
    ble_hs_cfg.sm_our_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_hs_cfg.sm_their_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_store_config_init();

    ble_svc_gap_init();
    ble_svc_gatt_init();
    ESP_ERROR_CHECK(ble_gatts_count_cfg(s_services));
    ESP_ERROR_CHECK(ble_gatts_add_svcs(s_services));
    ble_svc_gap_device_name_set(BLE_DEVICE_NAME);

    nimble_port_freertos_init(host_task);
}

bool ble_link_connected(void)
{
    return s_conn != BLE_HS_CONN_HANDLE_NONE;
}

void ble_link_open_pairing(void)
{
    s_pairing_until_us = esp_timer_get_time() + (int64_t)PAIRING_WINDOW_S * 1000000;
    ESP_LOGI(TAG, "pairing open for %d s", PAIRING_WINDOW_S);
}

int ble_link_pairing_seconds_left(void)
{
    int64_t left = s_pairing_until_us - esp_timer_get_time();
    return left > 0 ? (int)(left / 1000000) + 1 : 0;
}

bool ble_link_pair_code(uint32_t *code)
{
    if (!s_pair_code_on) {
        return false;
    }
    *code = s_pair_code;
    return true;
}

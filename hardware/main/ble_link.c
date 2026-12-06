#include "ble_link.h"

#include <string.h>
#include "esp_log.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"

#include "display.h"
#include "protocol.h"
#include "widget_store.h"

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
        reset_assembly();
        advertise();
        return 0;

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

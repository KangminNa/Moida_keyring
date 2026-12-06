#include "wifi_setup.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_event.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "nvs_flash.h"

#define AP_SSID        "ESP32-Setup"   /* 설정용 AP 이름 (비밀번호 없음) */
#define MAX_RETRY      3               /* 접속 실패 시 재시도 횟수 */
#define MAX_SCAN_ITEMS 20

static const char *TAG = "wifi_setup";

/* CMake의 EMBED_TXTFILES "index.html" 로 펌웨어에 포함된 HTML */
extern const char index_html_start[] asm("_binary_index_html_start");

typedef enum { ST_IDLE, ST_CONNECTING, ST_CONNECTED, ST_FAILED } wifi_state_t;

static volatile wifi_state_t s_state = ST_IDLE;
static int  s_retry = 0;
static char s_ssid[33] = "";
static char s_ip[16]   = "";

/* ---------------------------------------------------------------
 * 접속 성공 시 콘솔에 연결 정보를 출력한다.
 * --------------------------------------------------------------- */
static void print_connection_info(void)
{
    esp_netif_t *netif = esp_netif_get_handle_from_ifkey("WIFI_STA_DEF");
    esp_netif_ip_info_t ip;
    esp_netif_dns_info_t dns;
    wifi_ap_record_t ap;
    uint8_t mac[6];

    esp_netif_get_ip_info(netif, &ip);
    esp_netif_get_dns_info(netif, ESP_NETIF_DNS_MAIN, &dns);
    esp_wifi_sta_get_ap_info(&ap);
    esp_wifi_get_mac(WIFI_IF_STA, mac);

    printf("\n========== Wi-Fi 연결됨 ==========\n");
    printf(" SSID     : %s\n", (char *)ap.ssid);
    printf(" BSSID    : %02x:%02x:%02x:%02x:%02x:%02x\n",
           ap.bssid[0], ap.bssid[1], ap.bssid[2], ap.bssid[3], ap.bssid[4], ap.bssid[5]);
    printf(" 채널     : %d\n", ap.primary);
    printf(" 신호세기 : %d dBm\n", ap.rssi);
    printf(" IP 주소  : " IPSTR "\n", IP2STR(&ip.ip));
    printf(" 서브넷   : " IPSTR "\n", IP2STR(&ip.netmask));
    printf(" 게이트웨이: " IPSTR "\n", IP2STR(&ip.gw));
    printf(" DNS      : " IPSTR "\n", IP2STR(&dns.ip.u_addr.ip4));
    printf(" MAC 주소 : %02x:%02x:%02x:%02x:%02x:%02x\n",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    printf("==================================\n\n");

    snprintf(s_ssid, sizeof(s_ssid), "%s", (char *)ap.ssid);
    snprintf(s_ip, sizeof(s_ip), IPSTR, IP2STR(&ip.ip));
}

/* ---------------------------------------------------------------
 * Wi-Fi / IP 이벤트 처리
 * --------------------------------------------------------------- */
static void event_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
        /* 이전에 저장된 접속 정보가 있으면 자동으로 접속 */
        wifi_config_t cfg;
        if (esp_wifi_get_config(WIFI_IF_STA, &cfg) == ESP_OK && cfg.sta.ssid[0]) {
            ESP_LOGI(TAG, "저장된 네트워크 '%s' 에 접속 시도", (char *)cfg.sta.ssid);
            s_state = ST_CONNECTING;
            esp_wifi_connect();
        }
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        wifi_event_sta_disconnected_t *e = data;
        if (s_state == ST_CONNECTED) {
            ESP_LOGW(TAG, "연결이 끊어졌습니다 (reason=%d)", e->reason);
        }
        if (s_retry < MAX_RETRY) {
            s_retry++;
            s_state = ST_CONNECTING;
            ESP_LOGW(TAG, "접속 실패 (reason=%d), 재시도 %d/%d", e->reason, s_retry, MAX_RETRY);
            esp_wifi_connect();
        } else {
            s_state = ST_FAILED;
            ESP_LOGE(TAG, "접속 실패. SSID/비밀번호를 확인하세요. (reason=%d)", e->reason);
        }
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        s_retry = 0;
        print_connection_info();
        s_state = ST_CONNECTED;
    }
}

/* ---------------------------------------------------------------
 * HTTP 핸들러
 * --------------------------------------------------------------- */

/* GET /  → 설정 페이지 */
static esp_err_t index_get(httpd_req_t *req)
{
    httpd_resp_set_type(req, "text/html; charset=utf-8");
    return httpd_resp_send(req, index_html_start, HTTPD_RESP_USE_STRLEN);
}

/* JSON 문자열용 이스케이프 (", \ 와 제어문자 처리) */
static void json_escape(const char *in, char *out, size_t out_size)
{
    size_t n = 0;
    for (; *in && n + 7 < out_size; in++) {
        unsigned char c = (unsigned char)*in;
        if (c == '"' || c == '\\') { out[n++] = '\\'; out[n++] = c; }
        else if (c < 0x20)         { out[n++] = '?'; }
        else                       { out[n++] = c; }
    }
    out[n] = '\0';
}

/* GET /scan  → 주변 AP 목록 JSON: [{"ssid":"..","rssi":-50,"secure":true}, ...] */
static esp_err_t scan_get(httpd_req_t *req)
{
    wifi_scan_config_t sc = { 0 };
    uint16_t num = MAX_SCAN_ITEMS;
    wifi_ap_record_t *aps = calloc(MAX_SCAN_ITEMS, sizeof(wifi_ap_record_t));
    if (!aps) return httpd_resp_send_500(req);

    esp_wifi_scan_start(&sc, true);           /* 블로킹 스캔 */
    esp_wifi_scan_get_ap_records(&num, aps);

    httpd_resp_set_type(req, "application/json");
    httpd_resp_sendstr_chunk(req, "[");
    for (int i = 0; i < num; i++) {
        if (!aps[i].ssid[0]) continue;        /* 숨김 네트워크 제외 */
        char esc[80], item[160];
        json_escape((char *)aps[i].ssid, esc, sizeof(esc));
        snprintf(item, sizeof(item), "%s{\"ssid\":\"%s\",\"rssi\":%d,\"secure\":%s}",
                 i ? "," : "", esc, aps[i].rssi,
                 aps[i].authmode == WIFI_AUTH_OPEN ? "false" : "true");
        httpd_resp_sendstr_chunk(req, item);
    }
    httpd_resp_sendstr_chunk(req, "]");
    httpd_resp_sendstr_chunk(req, NULL);
    free(aps);
    return ESP_OK;
}

/* application/x-www-form-urlencoded 값 디코딩 (+ → 공백, %XX → 바이트) */
static void url_decode(char *s)
{
    char *o = s;
    while (*s) {
        if (*s == '+') { *o++ = ' '; s++; }
        else if (*s == '%' && isxdigit((unsigned char)s[1]) && isxdigit((unsigned char)s[2])) {
            char h[3] = { s[1], s[2], 0 };
            *o++ = (char)strtol(h, NULL, 16);
            s += 3;
        } else *o++ = *s++;
    }
    *o = '\0';
}

/* POST /connect  body: ssid=..&pass=..  → 접속 시도 시작 */
static esp_err_t connect_post(httpd_req_t *req)
{
    char body[256];
    if (req->content_len == 0 || req->content_len >= sizeof(body)) {
        return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "bad body");
    }
    int got = 0;
    while (got < (int)req->content_len) {
        int r = httpd_req_recv(req, body + got, req->content_len - got);
        if (r <= 0) return ESP_FAIL;
        got += r;
    }
    body[got] = '\0';

    char ssid[33] = "", pass[65] = "";
    httpd_query_key_value(body, "ssid", ssid, sizeof(ssid));
    httpd_query_key_value(body, "pass", pass, sizeof(pass));
    url_decode(ssid);
    url_decode(pass);
    if (!ssid[0]) return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "ssid required");

    ESP_LOGI(TAG, "웹에서 접속 요청: SSID='%s'", ssid);

    wifi_config_t cfg = { 0 };
    /* SSID는 최대 32바이트, 비밀번호는 최대 63바이트 (잘림 방지를 위해 memcpy 사용) */
    memcpy(cfg.sta.ssid, ssid, strnlen(ssid, sizeof(cfg.sta.ssid)));
    memcpy(cfg.sta.password, pass, strnlen(pass, sizeof(cfg.sta.password) - 1));
    cfg.sta.pmf_cfg.capable = true;

    s_retry = 0;
    s_state = ST_CONNECTING;
    esp_wifi_disconnect();
    esp_wifi_set_config(WIFI_IF_STA, &cfg);   /* NVS에 저장되어 다음 부팅 때 자동 접속 */
    esp_wifi_connect();

    return httpd_resp_sendstr(req, "OK");
}

/* GET /status  → {"state":"connecting|connected|failed|idle","ssid":"..","ip":".."} */
static esp_err_t status_get(httpd_req_t *req)
{
    static const char *names[] = { "idle", "connecting", "connected", "failed" };
    char esc[80], out[200];
    json_escape(s_ssid, esc, sizeof(esc));
    snprintf(out, sizeof(out), "{\"state\":\"%s\",\"ssid\":\"%s\",\"ip\":\"%s\"}",
             names[s_state], esc, s_ip);
    httpd_resp_set_type(req, "application/json");
    return httpd_resp_sendstr(req, out);
}

static void start_webserver(void)
{
    httpd_config_t cfg = HTTPD_DEFAULT_CONFIG();
    cfg.stack_size = 8192;
    httpd_handle_t server = NULL;
    if (httpd_start(&server, &cfg) != ESP_OK) {
        ESP_LOGE(TAG, "웹서버 시작 실패");
        return;
    }
    const httpd_uri_t uris[] = {
        { .uri = "/",        .method = HTTP_GET,  .handler = index_get },
        { .uri = "/scan",    .method = HTTP_GET,  .handler = scan_get },
        { .uri = "/status",  .method = HTTP_GET,  .handler = status_get },
        { .uri = "/connect", .method = HTTP_POST, .handler = connect_post },
    };
    for (int i = 0; i < sizeof(uris) / sizeof(uris[0]); i++) {
        httpd_register_uri_handler(server, &uris[i]);
    }
}

/* ---------------------------------------------------------------
 * 시작점
 * --------------------------------------------------------------- */
void wifi_setup_start(void)
{
    /* Wi-Fi 접속 정보는 NVS에 저장되므로 NVS 초기화가 필요하다 */
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        nvs_flash_erase();
        nvs_flash_init();
    }

    esp_netif_init();
    esp_event_loop_create_default();
    esp_netif_create_default_wifi_sta();
    esp_netif_create_default_wifi_ap();

    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    esp_wifi_init(&init);

    esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, event_handler, NULL);
    esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, event_handler, NULL);

    /* AP(설정용) + STA(공유기 접속용) 동시 사용 */
    wifi_config_t ap = { 0 };
    snprintf((char *)ap.ap.ssid, sizeof(ap.ap.ssid), "%s", AP_SSID);
    ap.ap.ssid_len = strlen(AP_SSID);
    ap.ap.channel = 1;
    ap.ap.max_connection = 4;
    ap.ap.authmode = WIFI_AUTH_OPEN;

    esp_wifi_set_mode(WIFI_MODE_APSTA);
    esp_wifi_set_config(WIFI_IF_AP, &ap);
    esp_wifi_start();

    start_webserver();
    ESP_LOGI(TAG, "Wi-Fi '%s' 에 접속한 뒤 http://192.168.4.1 을 여세요", AP_SSID);
}

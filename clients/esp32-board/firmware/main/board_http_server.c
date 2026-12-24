#include "board_http_server.h"
#include "audio.h"
#include "board_config.h"
#include "board_provisioning.h"
#include "board_ui.h"
#include "cJSON.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "wifi_comm.h"
#include "wifi_store.h"
#include "esp_netif.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *TAG = "board_http";

#define BOARD_HTTP_PORT 9876
#define MAX_JSON_BODY   1024

static int hex_value(char ch)
{
    if (ch >= '0' && ch <= '9') {
        return ch - '0';
    }
    if (ch >= 'a' && ch <= 'f') {
        return ch - 'a' + 10;
    }
    if (ch >= 'A' && ch <= 'F') {
        return ch - 'A' + 10;
    }
    return -1;
}

static void url_decode_in_place(char *value)
{
    char *src = value;
    char *dst = value;

    while (*src) {
        if (*src == '+') {
            *dst++ = ' ';
            src++;
        } else if (*src == '%' && hex_value(src[1]) >= 0 && hex_value(src[2]) >= 0) {
            *dst++ = (char)((hex_value(src[1]) << 4) | hex_value(src[2]));
            src += 3;
        } else {
            *dst++ = *src++;
        }
    }
    *dst = '\0';
}

static bool query_value(httpd_req_t *req, const char *key, char *out, size_t out_len)
{
    char query[256] = {0};

    if (!out || out_len == 0) {
        return false;
    }
    out[0] = '\0';

    if (httpd_req_get_url_query_str(req, query, sizeof(query)) != ESP_OK) {
        return false;
    }
    if (httpd_query_key_value(query, key, out, out_len) != ESP_OK) {
        return false;
    }
    url_decode_in_place(out);
    return out[0] != '\0';
}

static char *read_body(httpd_req_t *req)
{
    int len = req->content_len;
    char *body;
    int received;

    if (len <= 0 || len > MAX_JSON_BODY) {
        return NULL;
    }

    body = malloc(len + 1);
    if (!body) {
        return NULL;
    }

    received = httpd_req_recv(req, body, len);
    if (received <= 0) {
        free(body);
        return NULL;
    }
    body[received] = '\0';
    return body;
}

static const char *json_str(cJSON *obj, const char *key)
{
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return (node && cJSON_IsString(node)) ? node->valuestring : "";
}

static void build_board_url(char *buf, size_t buf_len)
{
    const char *ip = wifi_comm_get_ip();

    if (!ip || !ip[0] || strcmp(ip, "0.0.0.0") == 0) {
        if (buf_len > 0) {
            buf[0] = '\0';
        }
        return;
    }

    snprintf(buf, buf_len, "http://%s:%d", ip, BOARD_HTTP_PORT);
}

static void build_pairing_uri(char *buf, size_t buf_len)
{
    char board_id[BOARD_CONFIG_ID_LEN] = {0};

    board_config_get_device_id(board_id, sizeof(board_id));
    if (!wifi_comm_is_connected()) {
        snprintf(buf, buf_len, "rcodex-board://pair?boardId=%s", board_id);
        return;
    }

    /* boardUrl 只包含固定格式 http://IP:9876，手工百分号编码更清晰。 */
    snprintf(buf, buf_len,
             "rcodex-board://pair?boardId=%s&boardUrl=http%%3A%%2F%%2F%s%%3A%d&name=rCodex%%20Board",
             board_id, wifi_comm_get_ip(), BOARD_HTTP_PORT);
}

static esp_err_t status_handler(httpd_req_t *req)
{
    char board_id[BOARD_CONFIG_ID_LEN] = {0};
    char board_url[80] = {0};
    char response[384];

    board_config_get_device_id(board_id, sizeof(board_id));
    build_board_url(board_url, sizeof(board_url));

    httpd_resp_set_type(req, "application/json");
    snprintf(response, sizeof(response),
             "{\"ready\":true,\"device\":\"rCodex Board\",\"name\":\"rCodex Board\",\"boardId\":\"%s\",\"boardUrl\":\"%s\",\"paired\":%s,\"ip\":\"%s\"}",
             board_id,
             board_url,
             board_config_has_gateway() ? "true" : "false",
             wifi_comm_get_ip());
    httpd_resp_sendstr(req, response);
    return ESP_OK;
}

static esp_err_t root_handler(httpd_req_t *req)
{
    const char *html =
        "<!doctype html><html><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        "<title>rCodex Board</title>"
        "<style>body{font-family:system-ui,sans-serif;margin:28px;background:#f8fbff;color:#172033}"
        "input,button{font-size:18px;padding:12px;margin:8px 0;width:100%;box-sizing:border-box}"
        "button{background:#14b8a6;color:white;border:0;border-radius:8px}</style></head>"
        "<body><h1>rCodex 小看板</h1><p>先把小看板连到和手机同一个 WiFi。</p>"
        "<form action=\"/wifi/configure\" method=\"get\">"
        "<input name=\"ssid\" placeholder=\"WiFi 名称\" required>"
        "<input name=\"password\" placeholder=\"WiFi 密码\" type=\"password\">"
        "<button type=\"submit\">连接 WiFi</button></form>"
        "<p>连上后，小屏会显示二维码，再回到 rCodex App 扫码绑定 Gateway。</p>"
        "</body></html>";

    httpd_resp_set_type(req, "text/html; charset=utf-8");
    httpd_resp_sendstr(req, html);
    return ESP_OK;
}

static esp_err_t wifi_status_handler(httpd_req_t *req)
{
    char response[180];

    httpd_resp_set_type(req, "application/json");
    snprintf(response, sizeof(response),
             "{\"connected\":%s,\"ssid\":\"%s\",\"ip\":\"%s\",\"setupUrl\":\"http://192.168.4.1:%d\"}",
             wifi_comm_is_connected() ? "true" : "false",
             wifi_comm_get_ssid(),
             wifi_comm_get_ip(),
             BOARD_HTTP_PORT);
    httpd_resp_sendstr(req, response);
    return ESP_OK;
}

static esp_err_t wifi_configure_handler(httpd_req_t *req)
{
    char ssid[33] = {0};
    char password[65] = {0};
    esp_err_t ret;

    if (!query_value(req, "ssid", ssid, sizeof(ssid))) {
        httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Missing ssid");
        return ESP_FAIL;
    }
    query_value(req, "password", password, sizeof(password));

    ret = board_provisioning_submit_wifi(ssid, password);
    if (ret != ESP_OK) {
        httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "WiFi setup is not active");
        return ESP_FAIL;
    }

    httpd_resp_set_type(req, "text/html; charset=utf-8");
    httpd_resp_sendstr(req,
                       "<!doctype html><meta charset=\"utf-8\">"
                       "<body style=\"font-family:system-ui,sans-serif;margin:28px\">"
                       "<h1>已收到 WiFi</h1><p>正在验证新网络，请查看小屏状态。</p></body>");
    return ESP_OK;
}

static esp_err_t pairing_info_handler(httpd_req_t *req)
{
    char board_id[BOARD_CONFIG_ID_LEN] = {0};
    char board_url[80] = {0};
    char pairing_uri[260] = {0};
    char response[680];
    bool switch_active;

    board_config_get_device_id(board_id, sizeof(board_id));
    build_board_url(board_url, sizeof(board_url));
    build_pairing_uri(pairing_uri, sizeof(pairing_uri));
    switch_active = board_provisioning_gateway_switch_active();
    /* 已绑定设备的普通状态查询不能把二维码页永久置顶；只有首次绑定或
     * 用户从 CFG 主动发起切换时，才展示绑定界面。 */
    if (!board_config_has_gateway() || switch_active) {
        board_ui_show_pairing_mode(pairing_uri, board_url, switch_active);
    }

    httpd_resp_set_type(req, "application/json");
    snprintf(response, sizeof(response),
             "{\"boardId\":\"%s\",\"boardUrl\":\"%s\",\"pairingUri\":\"%s\",\"name\":\"rCodex Board\",\"paired\":%s,\"ip\":\"%s\"}",
             board_id,
             board_url,
             pairing_uri,
             board_config_has_gateway() ? "true" : "false",
             wifi_comm_get_ip());
    httpd_resp_sendstr(req, response);
    return ESP_OK;
}

static void show_gateway_configured(void)
{
    /* 避免在 HTTP 任务栈上分配完整看板快照。 */
    board_ui_show_status(BOARD_UI_STATE_DONE, "绑定成功", "正在同步网关", 28);
}

static esp_err_t configure_handler(httpd_req_t *req)
{
    char *body = read_body(req);
    cJSON *root;
    esp_err_t ret;

    if (!body) {
        httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid body");
        return ESP_FAIL;
    }

    root = cJSON_Parse(body);
    free(body);
    if (!root) {
        httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid json");
        return ESP_FAIL;
    }

    ret = board_config_save_gateway(
        json_str(root, "gatewayUrl"),
        json_str(root, "token"),
        json_str(root, "deviceName"));
    cJSON_Delete(root);

    if (ret != ESP_OK) {
        httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Missing gatewayUrl or token");
        return ESP_FAIL;
    }

    audio_play(AUDIO_CONFIRM);
    show_gateway_configured();
    board_provisioning_gateway_configured();
    httpd_resp_set_type(req, "application/json");
    httpd_resp_sendstr(req, "{\"ok\":true}");
    return ESP_OK;
}

esp_err_t board_http_server_start(void)
{
    httpd_config_t config = HTTPD_DEFAULT_CONFIG();
    httpd_handle_t server = NULL;

    config.server_port = BOARD_HTTP_PORT;
    config.stack_size = 8192;
    config.max_uri_handlers = 6;
    config.lru_purge_enable = true;

    esp_err_t ret = httpd_start(&server, &config);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "HTTP 服务启动失败: %s", esp_err_to_name(ret));
        return ret;
    }

    httpd_uri_t root_uri = {.uri = "/", .method = HTTP_GET, .handler = root_handler};
    httpd_register_uri_handler(server, &root_uri);

    httpd_uri_t status_uri = {.uri = "/status", .method = HTTP_GET, .handler = status_handler};
    httpd_register_uri_handler(server, &status_uri);

    httpd_uri_t wifi_status_uri = {.uri = "/wifi/status", .method = HTTP_GET, .handler = wifi_status_handler};
    httpd_register_uri_handler(server, &wifi_status_uri);

    httpd_uri_t wifi_configure_uri = {.uri = "/wifi/configure", .method = HTTP_GET, .handler = wifi_configure_handler};
    httpd_register_uri_handler(server, &wifi_configure_uri);

    httpd_uri_t pairing_uri = {.uri = "/pairing-info", .method = HTTP_GET, .handler = pairing_info_handler};
    httpd_register_uri_handler(server, &pairing_uri);

    httpd_uri_t configure_uri = {.uri = "/pairing/configure", .method = HTTP_POST, .handler = configure_handler};
    httpd_register_uri_handler(server, &configure_uri);

    ESP_LOGI(TAG, "看板 HTTP 服务已启动: %d", BOARD_HTTP_PORT);
    return ESP_OK;
}

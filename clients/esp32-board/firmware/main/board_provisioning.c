#include "board_provisioning.h"

#include "board_config.h"
#include "board_gateway_client.h"
#include "board_ui.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "wifi_comm.h"
#include "wifi_store.h"
#include <stdio.h>
#include <string.h>

static const char *TAG = "board_provision";

#define PROVISION_QUEUE_LEN       6
#define PROVISION_TASK_STACK      6144
#define WIFI_SWITCH_TIMEOUT_MS    60000
#define WIFI_RESTORE_TIMEOUT_MS   60000
#define WIFI_WAIT_STEP_MS         250
#define WIFI_DISCONNECT_SETTLE_MS 500
#define BOARD_HTTP_PORT           9876
#define SETUP_URL                 "http://192.168.4.1:9876"

typedef enum {
    PROVISION_STATE_IDLE = 0,
    PROVISION_STATE_STARTING_WIFI,
    PROVISION_STATE_WIFI_SETUP,
    PROVISION_STATE_WIFI_CONNECTING,
    PROVISION_STATE_STARTING_GATEWAY,
    PROVISION_STATE_GATEWAY_PAIRING,
} provision_state_t;

typedef enum {
    PROVISION_MSG_START_INITIAL_WIFI = 1,
    PROVISION_MSG_START_WIFI_SWITCH,
    PROVISION_MSG_START_GATEWAY_SWITCH,
    PROVISION_MSG_WIFI_CREDENTIALS,
    PROVISION_MSG_GATEWAY_CONFIGURED,
    PROVISION_MSG_CANCEL,
} provision_message_type_t;

typedef struct {
    provision_message_type_t type;
    char ssid[33];
    char password[65];
} provision_message_t;

static QueueHandle_t s_queue;
static TaskHandle_t s_task;
static volatile provision_state_t s_state = PROVISION_STATE_IDLE;
static bool s_wifi_allow_cancel = false;
static wifi_network_t s_old_networks[WIFI_STORE_MAX_NETWORKS];
static int s_old_network_count = 0;
static char s_old_connected_ssid[33];
static char s_setup_ssid[32];

static void copy_text(char *dst, size_t dst_len, const char *src)
{
    if (!dst || dst_len == 0) {
        return;
    }
    snprintf(dst, dst_len, "%s", src ? src : "");
}

static void build_setup_ssid(char *buf, size_t buf_len)
{
    uint8_t mac[6] = {0};

    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(buf, buf_len, "rCodex-Board-%02X%02X", mac[4], mac[5]);
}

static void build_pairing_info(char *board_url,
                               size_t board_url_len,
                               char *pairing_uri,
                               size_t pairing_uri_len)
{
    char board_id[BOARD_CONFIG_ID_LEN] = {0};
    const char *ip = wifi_comm_get_ip();

    board_config_get_device_id(board_id, sizeof(board_id));
    snprintf(board_url, board_url_len, "http://%s:%d", ip, BOARD_HTTP_PORT);
    snprintf(pairing_uri, pairing_uri_len,
             "rcodex-board://pair?boardId=%s&boardUrl=http%%3A%%2F%%2F%s%%3A%d&name=rCodex%%20Board",
             board_id, ip, BOARD_HTTP_PORT);
}

static esp_err_t enqueue_message(const provision_message_t *message)
{
    if (!s_queue || !message) {
        return ESP_ERR_INVALID_STATE;
    }
    return xQueueSend(s_queue, message, 0) == pdTRUE ? ESP_OK : ESP_ERR_TIMEOUT;
}

static bool wait_for_connected_ssid(const char *ssid, int timeout_ms)
{
    int waited = 0;

    while (waited < timeout_ms) {
        if (wifi_comm_is_connected() && strcmp(wifi_comm_get_ssid(), ssid) == 0) {
            return true;
        }
        vTaskDelay(pdMS_TO_TICKS(WIFI_WAIT_STEP_MS));
        waited += WIFI_WAIT_STEP_MS;
    }
    return false;
}

static const wifi_network_t *find_old_network(const char *ssid)
{
    for (int i = 0; i < s_old_network_count; i++) {
        if (ssid && ssid[0] && strcmp(s_old_networks[i].ssid, ssid) == 0) {
            return &s_old_networks[i];
        }
    }
    return s_old_network_count > 0 ? &s_old_networks[0] : NULL;
}

static esp_err_t connect_wifi_cleanly(const char *ssid, const char *password)
{
    esp_err_t disconnect_ret;

    /* ESP-IDF 要求切换已连接 AP 前先断开。Hosted 断开事件是异步的，
     * 留出短暂释放窗口，避免旧连接或旧重试占用 STA 控制块。 */
    disconnect_ret = wifi_comm_disconnect();
    if (disconnect_ret != ESP_OK) {
        ESP_LOGW(TAG, "停止当前 WiFi 连接返回: %s", esp_err_to_name(disconnect_ret));
    }
    vTaskDelay(pdMS_TO_TICKS(WIFI_DISCONNECT_SETTLE_MS));
    return wifi_comm_connect(ssid, password);
}

static void restore_old_wifi(void)
{
    const wifi_network_t *old = find_old_network(s_old_connected_ssid);

    if (!old || !old->ssid[0]) {
        return;
    }

    ESP_LOGI(TAG, "恢复旧 WiFi: %s", old->ssid);
    if (connect_wifi_cleanly(old->ssid, old->password) == ESP_OK) {
        wait_for_connected_ssid(old->ssid, WIFI_RESTORE_TIMEOUT_MS);
    }
}

static void start_wifi_setup(bool initial)
{
    esp_err_t ret;

    s_old_network_count = wifi_store_get_list(s_old_networks, WIFI_STORE_MAX_NETWORKS);
    copy_text(s_old_connected_ssid, sizeof(s_old_connected_ssid), wifi_comm_get_ssid());
    s_wifi_allow_cancel = !initial;
    build_setup_ssid(s_setup_ssid, sizeof(s_setup_ssid));

    if (!initial) {
        /* 若开机自动连接仍在尝试旧列表，先请求它退出，避免与手动切换竞争。 */
        wifi_store_cancel_connect();
    }

    ret = wifi_comm_start_softap(s_setup_ssid, "");
    if (ret != ESP_OK) {
        s_state = PROVISION_STATE_IDLE;
        board_ui_show_status(BOARD_UI_STATE_ERROR, "配网热点启动失败",
                             esp_err_to_name(ret), 6);
        ESP_LOGE(TAG, "启动配网热点失败: %s", esp_err_to_name(ret));
        return;
    }

    s_state = PROVISION_STATE_WIFI_SETUP;
    board_ui_show_wifi_setup_mode(
        s_setup_ssid,
        SETUP_URL,
        initial
            ? "联网后将显示网关配对码。"
            : "输入新 WiFi；连接成功后才会删除旧 WiFi。",
        s_wifi_allow_cancel);
}

static void handle_wifi_credentials(const provision_message_t *message)
{
    esp_err_t ret;

    if (s_state != PROVISION_STATE_WIFI_CONNECTING) {
        return;
    }

    board_ui_show_wifi_connecting(message->ssid);
    ret = connect_wifi_cleanly(message->ssid, message->password);
    if (ret == ESP_OK && wait_for_connected_ssid(message->ssid, WIFI_SWITCH_TIMEOUT_MS)) {
        ret = wifi_store_replace_all(message->ssid, message->password);
        if (ret == ESP_OK) {
            wifi_comm_stop_softap();
            s_state = PROVISION_STATE_IDLE;
            board_ui_close_pairing();
            board_ui_show_status(BOARD_UI_STATE_DONE, "WiFi 已更换", message->ssid, 20);
            board_gateway_client_request_refresh();
            ESP_LOGI(TAG, "新 WiFi 已验证并替换旧配置: %s", message->ssid);
            return;
        }
    }

    ESP_LOGW(TAG, "新 WiFi 连接失败，保留旧配置: %s", message->ssid);
    restore_old_wifi();
    s_state = PROVISION_STATE_WIFI_SETUP;
    board_ui_show_wifi_setup_mode(
        s_setup_ssid,
        SETUP_URL,
        s_old_network_count > 0
            ? "连接失败，旧 WiFi 已保留。请检查名称和密码后重试。"
            : "连接失败，请检查 WiFi 名称和密码后重试。",
        s_wifi_allow_cancel);
}

static void start_gateway_pairing(void)
{
    char board_url[80] = {0};
    char pairing_uri[260] = {0};

    if (!wifi_comm_is_connected()) {
        s_state = PROVISION_STATE_IDLE;
        board_ui_show_status(BOARD_UI_STATE_ERROR, "还没联网",
                             "请先在设置中更换 WiFi", 6);
        return;
    }

    build_pairing_info(board_url, sizeof(board_url), pairing_uri, sizeof(pairing_uri));
    s_state = PROVISION_STATE_GATEWAY_PAIRING;
    board_ui_show_pairing_mode(pairing_uri, board_url, true);
}

static void cancel_active(void)
{
    provision_state_t previous = s_state;

    s_state = PROVISION_STATE_IDLE;
    if (previous == PROVISION_STATE_WIFI_SETUP || previous == PROVISION_STATE_WIFI_CONNECTING) {
        wifi_comm_stop_softap();
        if (!wifi_comm_is_connected()) {
            restore_old_wifi();
        }
    }
    board_ui_close_pairing();
    board_gateway_client_request_refresh();
}

static void provision_task(void *arg)
{
    provision_message_t message;
    (void)arg;

    while (true) {
        if (xQueueReceive(s_queue, &message, portMAX_DELAY) != pdTRUE) {
            continue;
        }

        switch (message.type) {
        case PROVISION_MSG_START_INITIAL_WIFI:
            start_wifi_setup(true);
            break;
        case PROVISION_MSG_START_WIFI_SWITCH:
            start_wifi_setup(false);
            break;
        case PROVISION_MSG_START_GATEWAY_SWITCH:
            start_gateway_pairing();
            break;
        case PROVISION_MSG_WIFI_CREDENTIALS:
            handle_wifi_credentials(&message);
            break;
        case PROVISION_MSG_GATEWAY_CONFIGURED:
            s_state = PROVISION_STATE_IDLE;
            board_ui_close_pairing();
            board_gateway_client_request_refresh();
            break;
        case PROVISION_MSG_CANCEL:
            cancel_active();
            break;
        default:
            break;
        }
    }
}

esp_err_t board_provisioning_init(void)
{
    if (s_queue) {
        return ESP_OK;
    }

    s_queue = xQueueCreate(PROVISION_QUEUE_LEN, sizeof(provision_message_t));
    if (!s_queue) {
        return ESP_ERR_NO_MEM;
    }
    if (xTaskCreatePinnedToCore(provision_task, "board_provision", PROVISION_TASK_STACK,
                                NULL, 4, &s_task, 1) != pdPASS) {
        vQueueDelete(s_queue);
        s_queue = NULL;
        return ESP_ERR_NO_MEM;
    }
    return ESP_OK;
}

esp_err_t board_provisioning_start_initial_wifi_setup(void)
{
    provision_message_t message = {.type = PROVISION_MSG_START_INITIAL_WIFI};
    esp_err_t ret;

    if (s_state != PROVISION_STATE_IDLE) {
        return ESP_ERR_INVALID_STATE;
    }
    s_state = PROVISION_STATE_STARTING_WIFI;
    ret = enqueue_message(&message);
    if (ret != ESP_OK) {
        s_state = PROVISION_STATE_IDLE;
    }
    return ret;
}

esp_err_t board_provisioning_request_wifi_switch(void)
{
    provision_message_t message = {.type = PROVISION_MSG_START_WIFI_SWITCH};
    if (s_state != PROVISION_STATE_IDLE) {
        return ESP_ERR_INVALID_STATE;
    }
    s_state = PROVISION_STATE_STARTING_WIFI;
    esp_err_t ret = enqueue_message(&message);
    if (ret != ESP_OK) {
        s_state = PROVISION_STATE_IDLE;
    }
    return ret;
}

esp_err_t board_provisioning_request_gateway_switch(void)
{
    provision_message_t message = {.type = PROVISION_MSG_START_GATEWAY_SWITCH};
    if (s_state != PROVISION_STATE_IDLE) {
        return ESP_ERR_INVALID_STATE;
    }
    s_state = PROVISION_STATE_STARTING_GATEWAY;
    esp_err_t ret = enqueue_message(&message);
    if (ret != ESP_OK) {
        s_state = PROVISION_STATE_IDLE;
    }
    return ret;
}

esp_err_t board_provisioning_submit_wifi(const char *ssid, const char *password)
{
    provision_message_t message = {.type = PROVISION_MSG_WIFI_CREDENTIALS};

    if (!ssid || !ssid[0] || s_state != PROVISION_STATE_WIFI_SETUP) {
        return ESP_ERR_INVALID_STATE;
    }
    copy_text(message.ssid, sizeof(message.ssid), ssid);
    copy_text(message.password, sizeof(message.password), password);
    s_state = PROVISION_STATE_WIFI_CONNECTING;
    esp_err_t ret = enqueue_message(&message);
    if (ret != ESP_OK) {
        s_state = PROVISION_STATE_WIFI_SETUP;
    }
    return ret;
}

void board_provisioning_gateway_configured(void)
{
    provision_message_t message = {.type = PROVISION_MSG_GATEWAY_CONFIGURED};
    ESP_ERROR_CHECK_WITHOUT_ABORT(enqueue_message(&message));
}

void board_provisioning_cancel_active(void)
{
    provision_message_t message = {.type = PROVISION_MSG_CANCEL};
    ESP_ERROR_CHECK_WITHOUT_ABORT(enqueue_message(&message));
}

bool board_provisioning_gateway_switch_active(void)
{
    return s_state == PROVISION_STATE_GATEWAY_PAIRING;
}

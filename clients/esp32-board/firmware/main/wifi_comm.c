/**
 * WiFi 通信模块
 *
 * 目标：
 * 1. 在 ESP32-P4 主控上通过板载 ESP32-C6（ESP-Hosted / Wi-Fi Remote）恢复真实 WiFi 能力
 * 2. 提供统一的 STA 连接、SoftAP 配网热点、状态回调与 mDNS 能力
 * 3. 保持现有业务接口不变，让设置页和启动器默认地址可以直接复用
 */

#include "wifi_comm.h"
#include "wifi_store.h"
#include "esp_check.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
/* 这里直接依赖最终 sdkconfig 生成出的 Hosted WiFi 宏。
 * 当板级配置正确落在 “ESP32-C6 + SDIO” 组合后，esp_wifi_remote 会通过
 * 注入版 esp_wifi.h 提供完整的 WIFI_INIT_CONFIG_DEFAULT()，无需再在应用层兜底。 */
#include "esp_wifi.h"
#include "mdns.h"
#include "lwip/inet.h"
#include <stdio.h>
#include <string.h>

static const char *TAG = "wifi_comm";

#define WIFI_MAX_RETRY          5
#define WIFI_SOFTAP_CHANNEL     6
#define WIFI_SOFTAP_MAX_CONN    4
#define WIFI_SOFTAP_SSID        "rCodex-Board"
#define WIFI_MDNS_HOSTNAME      "rcodex-board"
#define WIFI_MDNS_INSTANCE      "rCodex Board"

static wifi_msg_cb_t s_msg_callback = NULL;
static wifi_link_cb_t s_link_callback = NULL;
static esp_netif_t *s_sta_netif = NULL;
#if defined(CONFIG_ESP_WIFI_SOFTAP_SUPPORT)
static esp_netif_t *s_ap_netif = NULL;
#endif
static bool s_stack_ready = false;
static bool s_wifi_ready = false;
static bool s_ap_running = false;
static bool s_sta_should_connect = false;
static bool s_mdns_ready = false;
static int s_retry_num = 0;
static char s_ip_addr[16] = {0};
static char s_connected_ssid[33] = {0};

static void notify_link_event(wifi_link_event_t event)
{
    if (s_link_callback) {
        s_link_callback(event);
    }
}

static esp_err_t ensure_mdns_started(void)
{
    if (s_mdns_ready) {
        return ESP_OK;
    }

    esp_err_t ret = mdns_init();
    if (ret != ESP_OK && ret != ESP_ERR_INVALID_STATE) {
        ESP_LOGE(TAG, "mDNS 初始化失败: %s", esp_err_to_name(ret));
        return ret;
    }

    mdns_hostname_set(WIFI_MDNS_HOSTNAME);
    mdns_instance_name_set(WIFI_MDNS_INSTANCE);
    mdns_service_add(NULL, "_http", "_tcp", 9876, NULL, 0);
    s_mdns_ready = true;
    ESP_LOGI(TAG, "mDNS 已启动: http://%s.local:9876", WIFI_MDNS_HOSTNAME);
    return ESP_OK;
}

static void clear_sta_state(void)
{
    s_ip_addr[0] = '\0';
    s_connected_ssid[0] = '\0';
}

static void wifi_event_handler(void *arg, esp_event_base_t event_base,
                               int32_t event_id, void *event_data)
{
    if (event_base == WIFI_EVENT && event_id == WIFI_EVENT_STA_START) {
        if (s_sta_should_connect) {
            esp_wifi_connect();
            notify_link_event(WIFI_LINK_EVENT_CONNECTING);
        }
        return;
    }

    if (event_base == WIFI_EVENT && event_id == WIFI_EVENT_STA_DISCONNECTED) {
        wifi_event_sta_disconnected_t *disconn = (wifi_event_sta_disconnected_t *)event_data;

        ESP_LOGW(TAG, "STA 断开: reason=%d, retry=%d/%d",
                 disconn ? disconn->reason : -1, s_retry_num, WIFI_MAX_RETRY);

        clear_sta_state();
        notify_link_event(WIFI_LINK_EVENT_DISCONNECTED);

        if (s_sta_should_connect && s_retry_num < WIFI_MAX_RETRY) {
            s_retry_num++;
            esp_wifi_connect();
            notify_link_event(WIFI_LINK_EVENT_CONNECTING);
        } else if (s_sta_should_connect) {
            notify_link_event(WIFI_LINK_EVENT_CONNECT_FAILED);
        }
        return;
    }

    if (event_base == IP_EVENT && event_id == IP_EVENT_STA_GOT_IP) {
        ip_event_got_ip_t *event = (ip_event_got_ip_t *)event_data;
        wifi_config_t cfg = {0};

        s_retry_num = 0;
        snprintf(s_ip_addr, sizeof(s_ip_addr), IPSTR, IP2STR(&event->ip_info.ip));

        if (esp_wifi_get_config(WIFI_IF_STA, &cfg) == ESP_OK) {
            strncpy(s_connected_ssid, (const char *)cfg.sta.ssid, sizeof(s_connected_ssid) - 1);
        }

        ensure_mdns_started();
        ESP_LOGI(TAG, "WiFi 已连接: ssid=%s ip=%s", s_connected_ssid, s_ip_addr);
        notify_link_event(WIFI_LINK_EVENT_CONNECTED);
    }
}

static void ensure_stack_ready(void)
{
    if (!s_stack_ready) {
        ESP_ERROR_CHECK(esp_netif_init());
        esp_err_t loop_ret = esp_event_loop_create_default();
        if (loop_ret != ESP_OK && loop_ret != ESP_ERR_INVALID_STATE) {
            ESP_ERROR_CHECK(loop_ret);
        }
        s_stack_ready = true;
    }

    if (!s_sta_netif) {
        s_sta_netif = esp_netif_create_default_wifi_sta();
    }
}

static void ensure_wifi_ready(void)
{
    if (s_wifi_ready) {
        return;
    }

    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&cfg));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &wifi_event_handler, NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, &wifi_event_handler, NULL));
    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
    s_wifi_ready = true;
}

static wifi_mode_t current_mode(void)
{
    wifi_mode_t mode = WIFI_MODE_NULL;
    if (esp_wifi_get_mode(&mode) != ESP_OK) {
        return WIFI_MODE_NULL;
    }
    return mode;
}

static esp_err_t ensure_mode_started(wifi_mode_t mode)
{
    wifi_mode_t existing = current_mode();

    if (existing != mode) {
        ESP_RETURN_ON_ERROR(esp_wifi_set_mode(mode), TAG, "设置 WiFi 模式失败");
    }

    esp_err_t ret = esp_wifi_start();
    if (ret != ESP_OK && ret != ESP_ERR_WIFI_CONN) {
        return ret;
    }
    return ESP_OK;
}

void wifi_comm_init(wifi_msg_cb_t callback)
{
    s_msg_callback = callback;
    (void)s_msg_callback;

    ensure_stack_ready();
    ensure_wifi_ready();

    /*
     * 无论是否已有凭据，都先把 STA 模式拉起。
     * 这样后续扫描、APSTA 配网和真正连接路由器都走同一套底座。
     */
    ESP_ERROR_CHECK(ensure_mode_started(WIFI_MODE_STA));

    /* 使用多网络存储模块按优先级自动连接 */
    if (wifi_store_get_count() > 0) {
        ESP_LOGI(TAG, "检测到 %d 个已保存网络，启动自动连接", wifi_store_get_count());
        wifi_store_auto_connect(NULL);
    } else {
        ESP_LOGW(TAG, "当前没有已保存 WiFi 凭据");
        notify_link_event(WIFI_LINK_EVENT_IDLE);
    }
}

void wifi_comm_set_link_callback(wifi_link_cb_t callback)
{
    s_link_callback = callback;
}

bool wifi_comm_is_connected(void)
{
    return s_ip_addr[0] != '\0';
}

esp_err_t wifi_comm_connect(const char *ssid, const char *password)
{
    wifi_config_t wifi_cfg = {0};
    wifi_mode_t mode = s_ap_running ? WIFI_MODE_APSTA : WIFI_MODE_STA;

    if (!ssid || !ssid[0]) {
        return ESP_ERR_INVALID_ARG;
    }

    ensure_stack_ready();
    ensure_wifi_ready();

    strncpy((char *)wifi_cfg.sta.ssid, ssid, sizeof(wifi_cfg.sta.ssid) - 1);
    if (password) {
        strncpy((char *)wifi_cfg.sta.password, password, sizeof(wifi_cfg.sta.password) - 1);
    }
    wifi_cfg.sta.scan_method = WIFI_ALL_CHANNEL_SCAN;
    wifi_cfg.sta.failure_retry_cnt = WIFI_MAX_RETRY;
    wifi_cfg.sta.threshold.authmode = WIFI_AUTH_OPEN;
    wifi_cfg.sta.pmf_cfg.capable = true;
    wifi_cfg.sta.pmf_cfg.required = false;

    s_sta_should_connect = true;
    s_retry_num = 0;
    clear_sta_state();

    ESP_RETURN_ON_ERROR(ensure_mode_started(mode), TAG, "启动 STA 模式失败");
    ESP_RETURN_ON_ERROR(esp_wifi_set_config(WIFI_IF_STA, &wifi_cfg), TAG, "设置 STA 配置失败");
    esp_err_t connect_ret = esp_wifi_connect();
    if (connect_ret != ESP_OK && connect_ret != ESP_ERR_WIFI_CONN) {
        ESP_RETURN_ON_ERROR(connect_ret, TAG, "发起 WiFi 连接失败");
    }

    /* STA_START 事件可能已经先发起连接，此时 ESP_ERR_WIFI_CONN 表示“连接进行中”，
     * 不能误判为失败并立刻切换到下一组凭据。 */
    if (connect_ret == ESP_ERR_WIFI_CONN) {
        ESP_LOGI(TAG, "WiFi 连接已在进行: %s", ssid);
    }

    ESP_LOGI(TAG, "开始连接路由器: %s", ssid);
    notify_link_event(WIFI_LINK_EVENT_CONNECTING);
    return ESP_OK;
}

esp_err_t wifi_comm_disconnect(void)
{
    s_sta_should_connect = false;
    s_retry_num = 0;
    clear_sta_state();
    return esp_wifi_disconnect();
}

esp_err_t wifi_comm_start_softap(const char *ssid, const char *password)
{
#if !defined(CONFIG_ESP_WIFI_SOFTAP_SUPPORT)
    /*
     * 当前这轮优先目标是“设备已经联网后，launcher 能否继续通过 /event 推送普通消息到 Board”。
     * 在 esp_hosted / wifi_remote 这套组合下，SoftAP 默认网卡创建符号暂时没有被正确链接进来，
     * 因此这里先做能力降级：明确返回“不支持”，避免整个固件因为配网页入口而构建失败。
     *
     * 后续如果要恢复手机配网页，只需要回到这里补真正的 AP netif 创建路径即可。
     */
    (void)ssid;
    (void)password;
    ESP_LOGW(TAG, "当前构建未启用 SoftAP，已跳过配网热点启动");
    return ESP_ERR_NOT_SUPPORTED;
#else
    wifi_config_t ap_cfg = {0};
    const char *ap_ssid = (ssid && ssid[0]) ? ssid : WIFI_SOFTAP_SSID;
    const char *ap_pass = password ? password : "";
    wifi_mode_t mode = s_sta_should_connect ? WIFI_MODE_APSTA : WIFI_MODE_AP;

    ensure_stack_ready();
    ensure_wifi_ready();

    if (!s_ap_netif) {
        s_ap_netif = esp_netif_create_default_wifi_ap();
    }

    strncpy((char *)ap_cfg.ap.ssid, ap_ssid, sizeof(ap_cfg.ap.ssid) - 1);
    strncpy((char *)ap_cfg.ap.password, ap_pass, sizeof(ap_cfg.ap.password) - 1);
    ap_cfg.ap.ssid_len = strlen(ap_ssid);
    ap_cfg.ap.channel = WIFI_SOFTAP_CHANNEL;
    ap_cfg.ap.max_connection = WIFI_SOFTAP_MAX_CONN;
    ap_cfg.ap.authmode = strlen(ap_pass) >= 8 ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;
    ap_cfg.ap.pmf_cfg.required = false;

    ESP_RETURN_ON_ERROR(ensure_mode_started(mode), TAG, "启动 AP 模式失败");
    ESP_RETURN_ON_ERROR(esp_wifi_set_config(WIFI_IF_AP, &ap_cfg), TAG, "设置 AP 配置失败");

    s_ap_running = true;
    ESP_LOGI(TAG, "配网热点已启动: ssid=%s", ap_ssid);
    return ESP_OK;
#endif
}

esp_err_t wifi_comm_stop_softap(void)
{
#if !defined(CONFIG_ESP_WIFI_SOFTAP_SUPPORT)
    return ESP_OK;
#else
    wifi_mode_t mode = s_sta_should_connect ? WIFI_MODE_STA : WIFI_MODE_NULL;

    if (!s_ap_running) {
        return ESP_OK;
    }

    if (mode == WIFI_MODE_NULL) {
        ESP_RETURN_ON_ERROR(esp_wifi_stop(), TAG, "停止 WiFi 失败");
    } else {
        ESP_RETURN_ON_ERROR(esp_wifi_set_mode(mode), TAG, "切回 STA 模式失败");
    }

    s_ap_running = false;
    ESP_LOGI(TAG, "配网热点已关闭");
    return ESP_OK;
#endif
}

const char *wifi_comm_get_ip(void)
{
    return s_ip_addr[0] ? s_ip_addr : "0.0.0.0";
}

const char *wifi_comm_get_ssid(void)
{
    return s_connected_ssid[0] ? s_connected_ssid : "";
}

void wifi_comm_send_decision(void *msg)
{
    /*
     * 当前主链路已经迁移到设备端 HTTP Server：
     * 启动器通过局域网直接请求 Board 的 /hook /register /heartbeat。
     * 因此这里保留接口，但暂不额外发起旧 TCP 决策通道。
     */
    (void)msg;
}

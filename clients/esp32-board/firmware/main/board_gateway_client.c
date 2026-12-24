#include "board_gateway_client.h"
#include "audio.h"
#include "board_power.h"
#include <math.h>
#include "board_config.h"
#include "board_ui.h"
#include "cJSON.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_crt_bundle.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "wifi_comm.h"
#include "wifi_store.h"
#include <stdio.h>
#include <string.h>

static const char *TAG = "board_gateway";

#define POLL_INTERVAL_MS 45000
#define BUSY_INTERVAL_MS 15000
#define GATEWAY_HTTP_TIMEOUT_MS 20000
#define HTTP_BODY_CAP 12288
#define WIFI_WAIT_INTERVAL_MS 2000

static const uint32_t RETRY_DELAYS_MS[] = {2000, 5000, 15000, 30000, 60000};

typedef enum {
    GATEWAY_POLL_OK = 0,
    GATEWAY_POLL_NO_WIFI,
    GATEWAY_POLL_NO_CONFIG,
    GATEWAY_POLL_TRANSIENT,
    GATEWAY_POLL_AUTH,
    GATEWAY_POLL_NOT_FOUND,
    GATEWAY_POLL_PROTOCOL,
} gateway_poll_result_t;

typedef struct {
    char *buf;
    int len;
    int cap;
    bool overflow;
} http_capture_t;

static bool s_started = false;
static TaskHandle_t s_poll_task = NULL;
static char s_http_body[HTTP_BODY_CAP];
static bool s_sound_has_snapshot = false;
static bool s_gateway_online = false;
static bool s_auth_expired;
static bool s_has_good_snapshot = false;
static board_ui_snapshot_t s_last_good_snapshot;
static board_ui_state_t s_last_state = BOARD_UI_STATE_BOOT;
static int s_last_pending = 0;
static int s_last_running = 0;
static int s_last_completed = 0;
static int s_last_failed = 0;

static esp_err_t capture_http_event(esp_http_client_event_t *evt)
{
    http_capture_t *capture = (http_capture_t *)evt->user_data;

    if (evt->event_id != HTTP_EVENT_ON_DATA || !capture || !evt->data || evt->data_len <= 0) {
        return ESP_OK;
    }

    int remaining = capture->cap - capture->len - 1;
    int copy_len = evt->data_len < remaining ? evt->data_len : remaining;
    if (copy_len <= 0) {
        capture->overflow = true;
        return ESP_OK;
    }

    memcpy(capture->buf + capture->len, evt->data, copy_len);
    capture->len += copy_len;
    capture->buf[capture->len] = '\0';
    if (copy_len < evt->data_len) {
        capture->overflow = true;
    }
    return ESP_OK;
}

static int json_int(cJSON *obj, const char *key)
{
    if (!obj) {
        return 0;
    }
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return (node && cJSON_IsNumber(node)) ? node->valueint : 0;
}

static const char *json_str(cJSON *obj, const char *key)
{
    if (!obj) {
        return "";
    }
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return (node && cJSON_IsString(node)) ? node->valuestring : "";
}

static bool json_bool(cJSON *obj, const char *key)
{
    if (!obj) {
        return false;
    }
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return node && cJSON_IsTrue(node);
}

static cJSON *json_obj(cJSON *obj, const char *key)
{
    if (!obj) {
        return NULL;
    }
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return (node && cJSON_IsObject(node)) ? node : NULL;
}

static void fill_hourly_tokens(board_ui_snapshot_t *snapshot, cJSON *trend)
{
    cJSON *points = cJSON_GetObjectItem(trend, "points");
    int size;
    int count;
    int start;
    int offset;

    if (!snapshot || !points || !cJSON_IsArray(points)) {
        return;
    }

    size = cJSON_GetArraySize(points);
    count = size < BOARD_UI_TOKEN_HOURS ? size : BOARD_UI_TOKEN_HOURS;
    start = size > BOARD_UI_TOKEN_HOURS ? size - BOARD_UI_TOKEN_HOURS : 0;
    offset = BOARD_UI_TOKEN_HOURS - count;

    for (int i = 0; i < count; i++) {
        cJSON *point = cJSON_GetArrayItem(points, start + i);
        snapshot->hourly_tokens[offset + i] = json_int(point, "tokens");
    }
}

static void copy_text(char *dst, size_t dst_len, const char *src)
{
    if (!dst || dst_len == 0) {
        return;
    }
    // 摘要按字符截取，固件按字节存储，不能留下半个 UTF-8 字符。
    if (!src)
        src = "";
    size_t n = strnlen(src, dst_len - 1);
    while (n && ((unsigned char)src[n] & 0xc0) == 0x80)
        --n;
    memcpy(dst, src, n);
    dst[n] = 0;
}

static void fill_local_info(board_ui_snapshot_t *snapshot)
{
    const board_config_t *config = board_config_get();

    if (!snapshot) {
        return;
    }

    copy_text(snapshot->gateway_url, sizeof(snapshot->gateway_url), config->gateway_url);
    copy_text(snapshot->wifi_ssid, sizeof(snapshot->wifi_ssid), wifi_comm_get_ssid());
    copy_text(snapshot->ip, sizeof(snapshot->ip), wifi_comm_get_ip());

    /*
     * Gateway 摘要成功时会返回真实 gatewayName。
     * 离线/请求失败时仍显示本地已保存的设备名，避免配置页退回“未命名”。
     */
    if (!snapshot->gateway_name[0]) {
        copy_text(snapshot->gateway_name, sizeof(snapshot->gateway_name),
                  config->device_name[0] ? config->device_name : "rCodex Board");
    }
}

static void mark_gateway_offline(void)
{
    if (s_gateway_online) {
        audio_play(AUDIO_DISCONNECTED);
    }
    s_gateway_online = false;
}

static void show_connection_issue(const char *title, const char *subtitle)
{
    board_ui_snapshot_t snapshot = {0};

    if (s_has_good_snapshot) {
        snapshot = s_last_good_snapshot;
    }
    snapshot.gateway_online = false;
    snapshot.auth_expired = s_auth_expired;
    snapshot.state = BOARD_UI_STATE_ERROR;
    copy_text(snapshot.title, sizeof(snapshot.title), title);
    copy_text(snapshot.subtitle, sizeof(snapshot.subtitle), subtitle);
    copy_text(snapshot.activity, sizeof(snapshot.activity), subtitle);
    fill_local_info(&snapshot);
    board_ui_show_snapshot(&snapshot);
}

static void play_state_change_sound(const board_ui_snapshot_t *snapshot)
{
    int pending;
    int running_total;

    if (!snapshot) {
        return;
    }

    pending = snapshot->waiting_approval + snapshot->pending_input + snapshot->groups_pending_ask +
              snapshot->groups_waiting_approval;
    running_total = snapshot->running + snapshot->groups_active + snapshot->bots_running;
    if (!s_sound_has_snapshot) {
        audio_play(AUDIO_CONNECTED);
        s_sound_has_snapshot = true;
        s_gateway_online = true;
    } else if (!s_gateway_online) {
        audio_play(AUDIO_CONNECTED);
        s_gateway_online = true;
    } else if (snapshot->failed > s_last_failed ||
               (snapshot->state == BOARD_UI_STATE_ERROR && snapshot->state != s_last_state)) {
        audio_play(AUDIO_DANGER);
    } else if (pending > s_last_pending ||
               (snapshot->state == BOARD_UI_STATE_WAITING && snapshot->state != s_last_state)) {
        audio_play(AUDIO_NEW_ACTION);
    } else if (s_last_running > 0 && running_total == 0 && snapshot->completed > s_last_completed) {
        audio_play(AUDIO_CONFIRM);
    } else if (snapshot->state != s_last_state) {
        if (snapshot->state == BOARD_UI_STATE_DONE) {
            audio_play(AUDIO_CONFIRM);
        } else if (snapshot->state == BOARD_UI_STATE_RUNNING) {
            audio_play(AUDIO_CONNECTED);
        }
    }

    s_last_state = snapshot->state;
    s_last_pending = pending;
    s_last_running = running_total;
    s_last_completed = snapshot->completed;
    s_last_failed = snapshot->failed;
}

static esp_http_client_handle_t create_http_client(const char *url, http_capture_t *capture)
{
    esp_http_client_config_t http_config = {
        .url = url,
        .event_handler = capture_http_event,
        .user_data = capture,
        /*
         * 公网 Gateway 偶尔会在 Cloudflare/TLS 后超过 5 秒才返回摘要。
         * 这里给小看板更长等待时间，避免把慢响应误判成 Gateway 失联。
         */
        .timeout_ms = GATEWAY_HTTP_TIMEOUT_MS,
        .buffer_size = 1024,
        .buffer_size_tx = 512,
        .crt_bundle_attach = esp_crt_bundle_attach,
    };

    return esp_http_client_init(&http_config);
}

static int item_kind(const char *kind)
{
    return !strcmp(kind, "botgroup") ? 1 : !strcmp(kind, "taskbot") ? 2 : 0;
}

static void read_dashboard(board_ui_snapshot_t *s, cJSON *root, cJSON *bots, cJSON *trend)
{
    cJSON *clock = json_obj(root, "clock");
    copy_text(s->clock_time, sizeof s->clock_time, json_str(clock, "localTime"));
    copy_text(s->clock_date, sizeof s->clock_date, json_str(clock, "dateLabel"));
    copy_text(s->clock_weekday, sizeof s->clock_weekday, json_str(clock, "weekdayLabel"));
    const char *stamp = json_str(clock, "timestamp");
    if (strlen(stamp) >= 19 && stamp[16] == ':' && stamp[17] >= '0' && stamp[17] <= '5' &&
        stamp[18] >= '0' && stamp[18] <= '9')
        s->clock_second = (stamp[17] - '0') * 10 + stamp[18] - '0';
    cJSON *cost = cJSON_GetObjectItem(trend, "todayEstimatedCostUsd");
    if (cJSON_IsNumber(cost) && isfinite(cost->valuedouble) && cost->valuedouble >= 0) {
        s->has_today_cost = true;
        s->today_estimated_cost_usd = cost->valuedouble;
    }
    cJSON *item;
    cJSON *focus = json_obj(root, "primaryFocus");
    const char *focus_id = json_str(focus, "id");
    const char *status = json_str(focus, "status");
    cJSON *overlay = cJSON_GetObjectItem(root, "overlaySessions");
    if (cJSON_IsArray(overlay))
        cJSON_ArrayForEach(item, overlay)
        {
            if (s->overlay_count >= BOARD_UI_OVERLAY_MAX)
                break;
            if (!json_str(item, "title")[0])
                continue;
            board_ui_overlay_item_t *o = &s->overlay_items[s->overlay_count++];
            o->kind = item_kind(json_str(item, "kind"));
            // 群审批与拍板共用 waiting-approval，仅按类型和 ID 匹配主焦点。
            bool focused = *focus_id && !strcmp(focus_id, json_str(item, "id")) &&
                           o->kind == item_kind(json_str(focus, "kind")) &&
                           (!strcmp(status, "ask_user") || !strcmp(status, "pending_input"));
            copy_text(o->status, sizeof o->status, focused ? status : json_str(item, "status"));
            copy_text(o->title, sizeof o->title, json_str(item, "title"));
            copy_text(o->summary, sizeof o->summary, json_str(item, "summary"));
            copy_text(o->badge, sizeof o->badge, json_str(item, "badgeText"));
        }
    cJSON *active = cJSON_GetObjectItem(bots, "activeBots");
    if (cJSON_IsArray(active))
        cJSON_ArrayForEach(item, active)
        {
            if (s->active_bot_count >= BOARD_UI_ACTIVE_BOT_MAX)
                break;
            if (!json_str(item, "name")[0])
                continue;
            board_ui_active_bot_t *bot = &s->active_bots[s->active_bot_count++];
            copy_text(bot->name, sizeof bot->name, json_str(item, "name"));
            copy_text(bot->action, sizeof bot->action, json_str(item, "action"));
            bot->running = json_bool(item, "running");
            bot->today_tasks = json_int(item, "todayTasks");
            bot->today_failed = json_int(item, "todayFailed");
        }
    if (!active && s->bot_top_name[0]) {
        board_ui_active_bot_t *bot = &s->active_bots[s->active_bot_count++];
        copy_text(bot->name, sizeof bot->name, s->bot_top_name);
        copy_text(bot->action, sizeof bot->action, s->bot_top_action);
        bot->running = s->bots_running > 0;
    }
}

static bool apply_summary(const char *body)
{
    cJSON *root = cJSON_Parse(body);
    cJSON *counts;
    cJSON *trend;
    cJSON *primary;
    cJSON *primary_usage;
    cJSON *primary_focus;
    cJSON *group_summary;
    cJSON *bot_summary;
    cJSON *highlights;
    board_ui_snapshot_t snapshot = {0};
    const char *focus_kind_str;
    const char *focus_title;
    const char *focus_summary;
    int sess_waiting;
    int team_waiting;
    int total_waiting;
    int total_running;

    if (!root) {
        ESP_LOGW(TAG, "Gateway 摘要 JSON 解析失败");
        return false;
    }

    counts = cJSON_GetObjectItem(root, "counts");
    trend = cJSON_GetObjectItem(root, "tokenTrend");
    primary = cJSON_GetObjectItem(root, "primarySession");
    primary_usage = primary ? json_obj(primary, "tokenUsage") : NULL;
    primary_focus = json_obj(root, "primaryFocus");
    group_summary = json_obj(root, "groupSummary");
    bot_summary = json_obj(root, "botSummary");

    if (!cJSON_IsObject(counts)) {
        cJSON_Delete(root);
        return false;
    }
    snapshot.gateway_online = true;
    s_auth_expired = false;
    snapshot.sessions = json_int(counts, "sessions");
    snapshot.running = json_int(counts, "running");
    snapshot.waiting_approval = json_int(counts, "waitingApproval");
    snapshot.pending_input = json_int(counts, "pendingInput");
    snapshot.completed = json_int(counts, "completed");
    snapshot.failed = json_int(counts, "failed");
    snapshot.cancelled = json_int(counts, "cancelled");
    snapshot.resumable = json_int(counts, "resumable");
    snapshot.today_tokens = json_int(trend, "todayTokens");
    snapshot.seven_day_tokens = json_int(trend, "sevenDayTokens");
    snapshot.last_hour_tokens = json_int(trend, "lastHourTokens");
    snapshot.peak_hourly_tokens = json_int(trend, "peakHourlyTokens");
    snapshot.total_tokens = json_int(trend, "totalTokens");
    snapshot.current_session_tokens = json_int(primary_usage, "totalTokens");
    snapshot.last_turn_tokens = json_int(primary_usage, "lastTokens");
    snapshot.state = BOARD_UI_STATE_IDLE;
    snapshot.energy_percent = 6;
    fill_hourly_tokens(&snapshot, trend);

    /* 解析协作群与智能体摘要 */
    snapshot.groups_total = json_int(group_summary, "total");
    snapshot.groups_active = json_int(group_summary, "activeGroups");
    snapshot.groups_workers = json_int(group_summary, "activeWorkers");
    snapshot.groups_pending_ask = json_int(group_summary, "pendingAskCount");
    snapshot.groups_waiting_approval = json_int(group_summary, "waitingApprovalCount");

    highlights = group_summary ? cJSON_GetObjectItem(group_summary, "highlights") : NULL;
    if (highlights && cJSON_IsArray(highlights)) {
        int count = cJSON_GetArraySize(highlights);
        if (count > BOARD_UI_TEAM_HIGHLIGHT_MAX) {
            count = BOARD_UI_TEAM_HIGHLIGHT_MAX;
        }
        snapshot.team_highlight_count = count;
        for (int i = 0; i < count; i++) {
            cJSON *item = cJSON_GetArrayItem(highlights, i);
            board_ui_team_highlight_t *hl = &snapshot.team_highlights[i];
            copy_text(hl->name, sizeof(hl->name), json_str(item, "name"));
            copy_text(hl->summary, sizeof(hl->summary), json_str(item, "summary"));
            hl->active_count = json_int(item, "activeCount");
            hl->waiting_approval_count = json_int(item, "waitingApprovalCount");
            hl->pending_ask = json_bool(item, "pendingAsk");
        }
    }

    snapshot.bots_total = json_int(bot_summary, "total");
    snapshot.bots_running = json_int(bot_summary, "running");
    snapshot.bots_active_today = json_int(bot_summary, "activeToday");
    snapshot.bots_today_tasks = json_int(bot_summary, "todayTasks");
    snapshot.bots_today_failed = json_int(bot_summary, "todayFailed");
    copy_text(snapshot.bot_top_name, sizeof(snapshot.bot_top_name), json_str(bot_summary, "topActiveName"));
    copy_text(snapshot.bot_top_action, sizeof(snapshot.bot_top_action),
              json_str(bot_summary, "topActiveAction"));

    read_dashboard(&snapshot, root, bot_summary, trend);
    copy_text(snapshot.gateway_name, sizeof(snapshot.gateway_name), json_str(root, "gatewayName"));
    copy_text(snapshot.gateway_version, sizeof(snapshot.gateway_version), json_str(root, "gatewayVersion"));
    fill_local_info(&snapshot);

    focus_kind_str = json_str(primary_focus, "kind");
    snapshot.focus_kind = item_kind(focus_kind_str);
    copy_text(snapshot.focus_status, sizeof(snapshot.focus_status), json_str(primary_focus, "status"));
    focus_title = json_str(primary_focus, "title");
    focus_summary = json_str(primary_focus, "summary");

    if (primary) {
        copy_text(snapshot.workspace, sizeof(snapshot.workspace), json_str(primary, "workspaceName"));
        copy_text(snapshot.activity, sizeof(snapshot.activity), json_str(primary, "activitySummary"));
    }
    if (focus_summary[0]) {
        copy_text(snapshot.activity, sizeof(snapshot.activity), focus_summary);
    }

    sess_waiting = snapshot.waiting_approval + snapshot.pending_input;
    team_waiting = snapshot.groups_pending_ask + snapshot.groups_waiting_approval;
    total_waiting = sess_waiting + team_waiting;
    total_running = snapshot.running + snapshot.groups_active + snapshot.bots_running;

    copy_text(snapshot.title, sizeof snapshot.title,
              focus_title[0] ? focus_title : json_str(primary, "title"));
    copy_text(snapshot.subtitle, sizeof snapshot.subtitle, snapshot.activity);
    if (total_waiting > 0 || !strcmp(snapshot.focus_status, "ask_user") ||
        !strcmp(snapshot.focus_status, "waiting_approval") ||
        !strcmp(snapshot.focus_status, "pending_input")) {
        snapshot.state = BOARD_UI_STATE_WAITING;
        if (!snapshot.subtitle[0])
            copy_text(snapshot.subtitle, sizeof snapshot.subtitle, json_str(primary, "pendingSummary"));
    } else if (!strcmp(snapshot.focus_status, "failed") ||
               (!focus_title[0] && !strcmp(json_str(primary, "status"), "failed"))) {
        snapshot.state = BOARD_UI_STATE_ERROR;
    } else if (total_running > 0 || !strcmp(snapshot.focus_status, "running")) {
        snapshot.state = BOARD_UI_STATE_RUNNING;
    } else if (!strcmp(json_str(primary, "status"), "completed")) {
        snapshot.state = BOARD_UI_STATE_DONE;
    }
    play_state_change_sound(&snapshot);
    s_last_good_snapshot = snapshot;
    s_has_good_snapshot = true;
    board_ui_show_snapshot(&snapshot);
    ESP_LOGI(TAG, "Gateway 摘要已更新: running=%d grp=%d/%d bot=%d/%d waiting=%d ip=%s", snapshot.running,
             snapshot.groups_active, snapshot.groups_total, snapshot.bots_running, snapshot.bots_total,
             total_waiting, snapshot.ip);
    cJSON_Delete(root);
    return true;
}

static void build_board_url(char *buf, size_t buf_len)
{
    snprintf(buf, buf_len, "http://%s:9876", wifi_comm_get_ip());
}

static void build_pairing_uri(char *buf, size_t buf_len)
{
    char board_id[BOARD_CONFIG_ID_LEN] = {0};

    board_config_get_device_id(board_id, sizeof(board_id));
    snprintf(buf, buf_len,
             "rcodex-board://pair?boardId=%s&boardUrl=http%%3A%%2F%%2F%s%%3A9876&name=rCodex%%20Board",
             board_id, wifi_comm_get_ip());
}

static const char *reconnect_title(int failure_number)
{
    return failure_number >= 3 ? "Gateway 重连中" : "Gateway 暂时失联";
}

static gateway_poll_result_t poll_once(int failure_number)
{
    const board_config_t *config = board_config_get();
    char url[BOARD_CONFIG_URL_LEN + 24];
    char auth[BOARD_CONFIG_TOKEN_LEN + 16];
    http_capture_t capture = {
        .buf = s_http_body,
        .len = 0,
        .cap = sizeof(s_http_body),
        .overflow = false,
    };
    esp_http_client_handle_t client;
    esp_err_t ret;
    int status;

    // 切换网关后不能用原地址的缓存冒充新网关数据。
    static char bound_url[BOARD_CONFIG_URL_LEN];
    static char bound_token[BOARD_CONFIG_TOKEN_LEN];
    if (strcmp(config->gateway_url, bound_url) || strcmp(config->gateway_token, bound_token)) {
        copy_text(bound_url, sizeof bound_url, config->gateway_url);
        copy_text(bound_token, sizeof bound_token, config->gateway_token);
        s_has_good_snapshot = false;
        s_sound_has_snapshot = false;
        s_auth_expired = false;
    }
    s_http_body[0] = '\0';

    if (!wifi_comm_is_connected()) {
        if (wifi_store_get_count() == 0) {
            return GATEWAY_POLL_NO_WIFI;
        } else {
            mark_gateway_offline();
            show_connection_issue("还没联网", "等待 WiFi 连接，联网后自动恢复");
        }
        return GATEWAY_POLL_NO_WIFI;
    }

    if (!board_config_has_gateway()) {
        char board_url[80];
        char pairing_uri[260];
        build_board_url(board_url, sizeof(board_url));
        build_pairing_uri(pairing_uri, sizeof(pairing_uri));
        board_ui_show_pairing(pairing_uri, board_url);
        return GATEWAY_POLL_NO_CONFIG;
    }

    snprintf(url, sizeof(url), "%.*s/widget/summary", BOARD_CONFIG_URL_LEN - 1, bound_url);
    snprintf(auth, sizeof(auth), "Bearer %.*s", BOARD_CONFIG_TOKEN_LEN - 1, bound_token);
    client = create_http_client(url, &capture);
    if (!client) {
        mark_gateway_offline();
        show_connection_issue(reconnect_title(failure_number), "网络请求暂时无法启动");
        return GATEWAY_POLL_TRANSIENT;
    }

    esp_http_client_set_header(client, "Authorization", auth);
    esp_http_client_set_header(client, "Accept", "application/json");
    esp_http_client_set_header(client, "Connection", "close");
    ret = esp_http_client_perform(client);
    status = esp_http_client_get_status_code(client);

    if (strcmp(bound_url, config->gateway_url) || strcmp(bound_token, config->gateway_token)) {
        esp_http_client_cleanup(client);
        return GATEWAY_POLL_NO_CONFIG;
    }
    if (ret != ESP_OK) {
        ESP_LOGW(TAG, "Gateway 请求失败: ret=%s status=%d", esp_err_to_name(ret), status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue(reconnect_title(failure_number), "网络暂时不可用，正在自动重试");
        return GATEWAY_POLL_TRANSIENT;
    }

    if (status == 401 || status == 403) {
        ESP_LOGW(TAG, "Gateway 认证失败: HTTP %d", status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        s_auth_expired = true;
        show_connection_issue("网关授权已失效", "请使用手机重新配对");
        return GATEWAY_POLL_AUTH;
    }

    if (status == 404) {
        ESP_LOGW(TAG, "Gateway 摘要接口不存在: HTTP 404 url=%s", url);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 地址不匹配", "请检查地址或升级 Gateway");
        return GATEWAY_POLL_NOT_FOUND;
    }

    if (status >= 500) {
        ESP_LOGW(TAG, "Gateway 服务暂时不可用: HTTP %d", status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue(reconnect_title(failure_number), "Gateway 暂时忙碌，正在自动重试");
        return GATEWAY_POLL_TRANSIENT;
    }

    if (status != 200) {
        ESP_LOGW(TAG, "Gateway 返回未支持状态: HTTP %d", status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 配置异常", "请在设置中重新绑定网关");
        return GATEWAY_POLL_PROTOCOL;
    }

    if (capture.overflow) {
        ESP_LOGW(TAG, "Gateway 摘要超过缓冲上限: cap=%d", capture.cap);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 数据过大", "请升级 Gateway 后重试");
        return GATEWAY_POLL_PROTOCOL;
    }

    if (!apply_summary(s_http_body)) {
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 数据异常", "收到的数据无法识别，正在重试");
        return GATEWAY_POLL_PROTOCOL;
    }

    esp_http_client_cleanup(client);
    return GATEWAY_POLL_OK;
}

static uint32_t retry_delay_ms(int failure_count)
{
    size_t count = sizeof(RETRY_DELAYS_MS) / sizeof(RETRY_DELAYS_MS[0]);
    size_t index = failure_count > 0 ? (size_t)(failure_count - 1) : 0;

    if (index >= count) {
        index = count - 1;
    }
    return RETRY_DELAYS_MS[index];
}

static void poll_task(void *arg)
{
    int failure_count = 0;
    uint32_t delay_ms;
    (void)arg;

    while (true) {
        if (board_power_get_level() == BOARD_POWER_SCREEN_OFF) {
            ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
            continue;
        }
        gateway_poll_result_t result = poll_once(failure_count + 1);

        switch (result) {
        case GATEWAY_POLL_OK:
            failure_count = 0;
            delay_ms = (s_last_running > 0 || s_last_pending > 0 ||
                        s_last_state == BOARD_UI_STATE_WAITING || s_last_state == BOARD_UI_STATE_RUNNING)
                           ? BUSY_INTERVAL_MS
                           : POLL_INTERVAL_MS;
            break;
        case GATEWAY_POLL_TRANSIENT:
        case GATEWAY_POLL_PROTOCOL:
            failure_count++;
            delay_ms = retry_delay_ms(failure_count);
            break;
        case GATEWAY_POLL_NO_WIFI:
            delay_ms = WIFI_WAIT_INTERVAL_MS;
            break;
        case GATEWAY_POLL_NO_CONFIG:
        case GATEWAY_POLL_AUTH:
        case GATEWAY_POLL_NOT_FOUND:
        default:
            failure_count = 0;
            delay_ms = POLL_INTERVAL_MS;
            break;
        }

        /* 配网或绑定成功会发送任务通知，立即打断等待并刷新。 */
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(delay_ms));
    }
}

void board_gateway_client_start(void)
{
    if (s_started) {
        return;
    }
    s_started = true;
    if (xTaskCreatePinnedToCore(poll_task, "board_gateway", 12288, NULL, 3, &s_poll_task, 1) != pdPASS) {
        s_started = false;
        s_poll_task = NULL;
        ESP_LOGE(TAG, "创建 Gateway 轮询任务失败");
    }
}

void board_gateway_client_request_refresh(void)
{
    if (s_poll_task) {
        xTaskNotifyGive(s_poll_task);
    }
}

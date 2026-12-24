#include "board_ui_pixel.h"
#include "board_power.h"
#include "board_provisioning.h"
#include "board_settings.h"
#include "audio.h"
#include "bsp/esp32_p4_wifi6_touch_lcd_4b.h"
#include <string.h>
#include <stdio.h>

static lv_obj_t *root;
static board_ui_snapshot_t snapshot;
static void clicked(lv_event_t *e);
static px_view_t view = {.data = &snapshot, .click = clicked};
static bool pinned, dirty;
static int confirm;
static uint32_t sync_tick;
static int sync_minute;
static bool syncing;
static const char *notice;

static void clear(void)
{
    view.clock = NULL;
    view.led = NULL;
    dirty = false;
    lv_obj_clean(root);
}
static void modal(void)
{
    lv_obj_t *shade = px_box(root, 0, 0, 720, 720, 0, 0);
    lv_obj_set_style_bg_opa(shade, LV_OPA_50, 0);
    lv_obj_add_flag(shade, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(shade, clicked, LV_EVENT_CLICKED, (void *)(intptr_t)-1);
    lv_obj_t *o = px_card(shade, 80, 220, 560, 280, PX_CARD, PX_BORDER_HI);
    px_label(o, 16, 35, 524, 38, TITLE, PX_TEXT_1, true, "%s",
             confirm == WIFI ? "切换 WiFi？" : "更换网关？");
    px_label(o, 24, 99, 508, 60, TEXT, PX_TEXT_2, true, "%s",
             confirm == WIFI ? "新网络连接成功后将替换原网络。" : "扫码绑定新网关后将替换当前连接。");
    px_button(o, &view, CANCEL, 28, 192, 240, 52, PX_ELEV, "取消");
    px_button(o, &view, ACCEPT, 288, 192, 240, 52, PX_BRAND, "继续");
}
static void render(void)
{
    if (syncing)
        return;
    clear();
    px_pages(root, &view);
    if (confirm)
        modal();
    if (notice) {
        lv_obj_t *bar = px_box(root, 0, 0, 720, 56, PX_RED_BG, 0);
        px_label(bar, 12, 15, 696, 26, TEXT, PX_RED, true, "%s", notice);
    }
}
static void clicked(lv_event_t *e)
{
    if (board_power_consume_wake())
        return;
    int action = (intptr_t)lv_event_get_user_data(e);
    if (action < 0)
        return;
    if (action == BACK) {
        audio_play(AUDIO_CANCEL);
        board_provisioning_cancel_active();
        return;
    }
    if (pinned || dirty)
        return;
    notice = NULL;
    if (action <= SETTINGS) {
        view.page = action;
        view.filter = 0;
    } else if (action >= BRIGHT) {
        board_settings_set_brightness(action - BRIGHT);
    } else if (action >= SLEEP) {
        board_settings_set_screen_off(action - SLEEP);
    } else if (action == WIFI || action == GATEWAY)
        confirm = action;
    else if (action == CANCEL)
        confirm = 0;
    else if (action == ACCEPT || action == REPAIR) {
        esp_err_t ret = confirm == WIFI ? board_provisioning_request_wifi_switch()
                                        : board_provisioning_request_gateway_switch();
        confirm = 0;
        if (ret != ESP_OK)
            notice = "暂时无法切换，请稍后重试";
    } else
        view.filter = action - FILTER;
    audio_play(notice || action == CANCEL ? AUDIO_CANCEL : AUDIO_CONFIRM);
    // 等 LVGL 分发完点击事件再释放当前控件，避免在回调内删除事件目标。
    dirty = true;
}
static void tick(lv_timer_t *timer)
{
    (void)timer;
    if (pinned || board_power_get_level() == BOARD_POWER_SCREEN_OFF)
        return;
    // 网关以分钟显示当地时间，依据 UTC 时间戳的秒数补足两次轮询间隔。
    if (!syncing && snapshot.gateway_online && sync_minute >= 0 && !confirm) {
        unsigned m = (sync_minute + (lv_tick_elaps(sync_tick) / 1000 + snapshot.clock_second) / 60) % 1440;
        char value[8];
        snprintf(value, sizeof value, "%02u:%02u", m / 60, m % 60);
        if (strcmp(value, snapshot.clock_time)) {
            strcpy(snapshot.clock_time, value);
            dirty = true;
        }
    }
    if (dirty && !syncing)
        render();
    static uint32_t phase;
    if (phase != lv_tick_get() / 500) {
        phase = lv_tick_get() / 500;
        if (view.clock)
            lv_obj_invalidate(view.clock);
        if (view.led)
            lv_obj_set_style_bg_opa(view.led, phase % 2 ? LV_OPA_COVER : LV_OPA_40, 0);
    }
}
static void progress(const char *title, const char *hint, int percent)
{
    clear();
    px_mark(root, 304, 118, 14);
    px_label(root, 40, 250, 640, 44, TITLE, PX_TEXT_1, true, "rCodex");
    px_label(root, 40, 330, 640, 46, TITLE, PX_TEXT_1, true, "%s", title);
    px_label(root, 40, 400, 640, 60, TEXT, PX_TEXT_2, true, "%s", hint);
    px_box(root, 140, 490, 440, 10, PX_ELEV, 0);
    if (percent > 0)
        px_box(root, 140, 490, 440 * (percent > 100 ? 100 : percent) / 100, 10, PX_GREEN, 0);
}
void board_ui_init(void)
{
    if (!bsp_display_lock(1000))
        return;
    root = px_box(lv_screen_active(), 0, 0, 720, 720, PX_BG, 0);
    lv_obj_add_flag(root, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(root, clicked, LV_EVENT_CLICKED, (void *)(intptr_t)-1);
    progress("正在启动", "正在连接网络", 12);
    lv_timer_create(tick, 40, NULL);
    bsp_display_unlock();
}
void board_ui_show_boot(const char *title, const char *subtitle)
{
    board_ui_show_status(BOARD_UI_STATE_BOOT, title, subtitle, 12);
}
static void qr_page(bool wifi, const char *code, const char *addr, const char *ssid, const char *msg,
                    bool cancel)
{
    pinned = true;
    confirm = 0;
    notice = NULL;
    clear();
    px_mark(root, 26, 19, 5);
    px_label(root, 84, 28, 590, 26, TEXT, PX_GREEN, false, "%s",
             wifi ? (cancel ? "更换 WiFi" : "步骤 1 / 2 · 连接网络")
                  : (cancel ? "更换网关" : "步骤 2 / 2 · 绑定网关"));
    px_label(root, 20, 85, 680, 42, TITLE, PX_TEXT_1, true, "%s", wifi ? "配置网络" : "扫码绑定网关");
    if (wifi)
        px_label(root, 20, 140, 680, 28, TEXT, PX_TEXT_2, true, "手机连接热点 %s", ssid);
    else
        px_label(root, 20, 140, 680, 28, TEXT, PX_TEXT_2, true, "使用 rCodex App 扫描下方二维码");
    lv_obj_t *white = px_box(root, 210, 193, 300, 300, 0xffffff, 0);
    for (int i = 0; i < 2; i++)
        for (int j = 0; j < 2; j++) {
            px_box(root, 202 + i * 292, 185 + j * 312, 24, 4, PX_BRAND, 0);
            px_box(root, 202 + i * 312, 185 + j * 292, 4, 24, PX_BRAND, 0);
        }
    bool ok = false;
#if LV_USE_QRCODE
    lv_obj_t *qr = lv_qrcode_create(white);
    if (qr && code && *code) {
        lv_obj_remove_flag(qr, LV_OBJ_FLAG_CLICKABLE);
        lv_qrcode_set_size(qr, 268);
        lv_qrcode_set_quiet_zone(qr, true);
        lv_qrcode_set_dark_color(qr, lv_color_black());
        lv_qrcode_set_light_color(qr, lv_color_white());
        lv_obj_center(qr);
        ok = lv_qrcode_update(qr, code, strlen(code)) == LV_RESULT_OK;
    }
#else
    (void)code;
#endif
    if (!ok)
        px_label(white, 0, 130, 300, 28, TEXT, PX_BG, true, "二维码生成失败");
    px_label(root, 20, 515, 680, 28, TEXT, PX_TEXT_1, true, "%s",
             addr && *addr ? addr : "等待获取本机地址");
    px_label(root, 30, 558, 660, 56, TEXT, PX_TEXT_2, true, "%s", msg ? msg : "");
    if (cancel)
        px_button(root, &view, BACK, 250, 636, 220, 48, PX_ELEV, "取消并返回");
}
void board_ui_show_wifi_setup(const char *ssid, const char *url)
{
    board_ui_show_wifi_setup_mode(ssid, url, "联网后将显示网关配对码。", false);
}
void board_ui_show_wifi_setup_mode(const char *ssid, const char *url, const char *message, bool cancel)
{
    if (!root || !bsp_display_lock(1000))
        return;
    if (!url || !*url)
        url = "http://192.168.4.1:9876";
    qr_page(true, url, url, ssid && *ssid ? ssid : "rCodex-Board", message, cancel);
    bsp_display_unlock();
}
void board_ui_show_wifi_connecting(const char *ssid)
{
    if (!root || !bsp_display_lock(1000))
        return;
    pinned = true;
    confirm = 0;
    char title[128];
    snprintf(title, sizeof title, "正在连接 %s", ssid ? ssid : "WiFi");
    progress(title, "连接成功后自动切换，请稍候", 60);
    bsp_display_unlock();
}
void board_ui_show_pairing(const char *uri, const char *url)
{
    board_ui_show_pairing_mode(uri, url, false);
}
void board_ui_show_pairing_mode(const char *uri, const char *url, bool cancel)
{
    if (!root || !bsp_display_lock(1000))
        return;
    if (!pinned || cancel)
        qr_page(false, uri, url, NULL, NULL, cancel);
    bsp_display_unlock();
}
void board_ui_close_pairing(void)
{
    if (!root || !bsp_display_lock(1000))
        return;
    pinned = false;
    confirm = 0;
    if (syncing)
        progress("正在同步网关", "请稍候", 60);
    else
        dirty = true;
    bsp_display_unlock();
}
void board_ui_show_snapshot(const board_ui_snapshot_t *s)
{
    if (!s || !root || !bsp_display_lock(1000))
        return;
    sync_tick = lv_tick_get();
    int hh, mm;
    sync_minute =
        sscanf(s->clock_time, "%2d:%2d", &hh, &mm) == 2 && hh >= 0 && hh <= 24 && mm >= 0 && mm < 60
            ? hh * 60 + mm
            : -1;
    // 秒数仅用于校时，不应触发页面重建。
    snapshot.clock_second = s->clock_second;
    if (syncing || memcmp(&snapshot, s, sizeof snapshot)) {
        syncing = false;
        snapshot = *s;
        if (!pinned && !confirm)
            dirty = true;
    }
    bsp_display_unlock();
}
void board_ui_show_status(board_ui_state_t state, const char *title, const char *subtitle,
                          int energy_percent)
{
    if (!root || !bsp_display_lock(1000))
        return;
    if (state == BOARD_UI_STATE_BOOT) {
        if (!pinned && !snapshot.gateway_online)
            progress(title ? title : "正在启动", subtitle ? subtitle : "", energy_percent);
    } else if (state == BOARD_UI_STATE_DONE) {
        syncing = true;
        if (!pinned)
            progress(title ? title : "正在同步", subtitle ? subtitle : "", energy_percent);
        else
            memset(&snapshot, 0, sizeof snapshot);
    } else {
        syncing = false;
        snapshot.state = state;
        snapshot.gateway_online = false;
        snapshot.auth_expired = false;
        snprintf(snapshot.title, sizeof snapshot.title, "%s", title ? title : "连接异常");
        snprintf(snapshot.subtitle, sizeof snapshot.subtitle, "%s", subtitle ? subtitle : "");
        if (!pinned)
            dirty = true;
    }
    bsp_display_unlock();
}

/**
 * rCodex 看板本地设置
 *
 * 使用独立 NVS namespace，避免和 Gateway 配对 token 互相影响。
 */

#include "board_settings.h"
#include "board_power.h"
#include "audio.h"
#include "esp_log.h"
#include "nvs.h"
#include <stdbool.h>
#include <stddef.h>
#include <string.h>

static const char *TAG = "board_settings";
static const char *NVS_NAMESPACE = "rcodex_set";

static const uint16_t SCREEN_OFF_OPTIONS[] = {0, 60, 300, 600, 1800};
static const uint8_t BRIGHTNESS_OPTIONS[] = {40, 60, 80, 100};

static board_settings_t s_settings;

static void load_defaults(void)
{
    memset(&s_settings, 0, sizeof(s_settings));
    s_settings.brightness = 80;
    s_settings.screen_off_sec = 300;
}

static bool is_valid_screen_off(uint16_t sec)
{
    for (size_t i = 0; i < sizeof(SCREEN_OFF_OPTIONS) / sizeof(SCREEN_OFF_OPTIONS[0]); i++) {
        if (SCREEN_OFF_OPTIONS[i] == sec) {
            return true;
        }
    }
    return false;
}

static uint8_t nearest_brightness(uint8_t value)
{
    uint8_t nearest = BRIGHTNESS_OPTIONS[0];
    uint8_t best_delta = 100;

    for (size_t i = 0; i < sizeof(BRIGHTNESS_OPTIONS) / sizeof(BRIGHTNESS_OPTIONS[0]); i++) {
        uint8_t option = BRIGHTNESS_OPTIONS[i];
        uint8_t delta = option > value ? option - value : value - option;
        if (delta < best_delta) {
            best_delta = delta;
            nearest = option;
        }
    }
    return nearest;
}

esp_err_t board_settings_init(void)
{
    nvs_handle_t handle;

    load_defaults();
    esp_err_t ret = nvs_open(NVS_NAMESPACE, NVS_READONLY, &handle);
    if (ret != ESP_OK) {
        ESP_LOGI(TAG, "未找到本地设置，使用默认值");
        return ESP_OK;
    }

    nvs_get_u8(handle, "brightness", &s_settings.brightness);
    nvs_get_u16(handle, "off_sec", &s_settings.screen_off_sec);
    nvs_close(handle);

    s_settings.brightness = nearest_brightness(s_settings.brightness);
    if (!is_valid_screen_off(s_settings.screen_off_sec)) {
        s_settings.screen_off_sec = 300;
    }

    ESP_LOGI(TAG, "本地设置加载完成: brightness=%u off=%u",
             s_settings.brightness, s_settings.screen_off_sec);
    return ESP_OK;
}

const board_settings_t *board_settings_get(void)
{
    return &s_settings;
}

esp_err_t board_settings_save(const board_settings_t *settings)
{
    nvs_handle_t handle;

    if (settings) {
        s_settings = *settings;
    }
    s_settings.brightness = nearest_brightness(s_settings.brightness);
    if (!is_valid_screen_off(s_settings.screen_off_sec)) {
        s_settings.screen_off_sec = 300;
    }

    ESP_ERROR_CHECK(nvs_open(NVS_NAMESPACE, NVS_READWRITE, &handle));
    nvs_set_u8(handle, "brightness", s_settings.brightness);
    nvs_set_u16(handle, "off_sec", s_settings.screen_off_sec);
    nvs_commit(handle);
    nvs_close(handle);
    ESP_LOGI(TAG, "本地设置已保存");
    return ESP_OK;
}

void board_settings_apply_runtime(void)
{
    board_power_set_brightness(s_settings.brightness);
    board_power_set_screen_off_sec(s_settings.screen_off_sec);
    audio_set_alert_enabled(true);
}

uint16_t board_settings_set_screen_off(uint16_t sec)
{
    if (!is_valid_screen_off(sec)) {
        sec = 300;
    }
    s_settings.screen_off_sec = sec;
    board_settings_save(NULL);
    board_settings_apply_runtime();
    return s_settings.screen_off_sec;
}

uint8_t board_settings_set_brightness(uint8_t pct)
{
    s_settings.brightness = nearest_brightness(pct);
    board_settings_save(NULL);
    board_settings_apply_runtime();
    return s_settings.brightness;
}

uint16_t board_settings_cycle_screen_off(void)
{
    size_t count = sizeof(SCREEN_OFF_OPTIONS) / sizeof(SCREEN_OFF_OPTIONS[0]);
    size_t next = 0;

    for (size_t i = 0; i < count; i++) {
        if (SCREEN_OFF_OPTIONS[i] == s_settings.screen_off_sec) {
            next = (i + 1) % count;
            break;
        }
    }

    return board_settings_set_screen_off(SCREEN_OFF_OPTIONS[next]);
}

uint8_t board_settings_cycle_brightness(void)
{
    size_t count = sizeof(BRIGHTNESS_OPTIONS) / sizeof(BRIGHTNESS_OPTIONS[0]);
    size_t next = 0;

    for (size_t i = 0; i < count; i++) {
        if (BRIGHTNESS_OPTIONS[i] == s_settings.brightness) {
            next = (i + 1) % count;
            break;
        }
    }

    return board_settings_set_brightness(BRIGHTNESS_OPTIONS[next]);
}

const char *board_settings_screen_off_label(uint16_t sec)
{
    switch (sec) {
    case 0:
        return "常亮";
    case 60:
        return "1 MIN";
    case 300:
        return "5 MIN";
    case 600:
        return "10 MIN";
    case 1800:
        return "30 MIN";
    default:
        return "5 MIN";
    }
}

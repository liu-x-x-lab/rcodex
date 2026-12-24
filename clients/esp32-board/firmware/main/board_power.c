/**
 * rCodex 看板屏幕电源管理
 *
 * 复用旧固件已验证过的背光策略：空闲降亮、到时熄屏、第一次触摸只唤醒。
 * BSP 没有按键能力定义，因此这里用 BOOT(GPIO0) 做一个轻量轮询按键。
 */

#include "board_power.h"
#include "board_gateway_client.h"
#include "audio.h"
#include "bsp/esp32_p4_wifi6_touch_lcd_4b.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <stddef.h>

static const char *TAG = "board_power";

#define BOARD_POWER_POLL_MS       1000
#define BOARD_POWER_DIM_SEC       30
#define BOARD_POWER_DIM_MIN_PCT   12
#define BOARD_BUTTON_GPIO         GPIO_NUM_0
#define BOARD_BUTTON_POLL_MS      30
#define BOARD_BUTTON_MIN_PRESS_MS 50
#define BOARD_BUTTON_MAX_PRESS_MS 1200

static board_power_level_t s_level = BOARD_POWER_ACTIVE;
static uint8_t s_brightness = 80;
static uint32_t s_screen_off_sec = 300;
static int64_t s_last_activity_us = 0;
static bool s_forced_off = false;
static esp_timer_handle_t s_poll_timer = NULL;
static bool s_button_started = false;

static uint8_t dim_brightness_pct(uint8_t active_pct)
{
    uint8_t dim_pct = (uint8_t)(active_pct / 3);
    return (dim_pct < BOARD_POWER_DIM_MIN_PCT) ? BOARD_POWER_DIM_MIN_PCT : dim_pct;
}

static void apply_backlight(uint8_t pct)
{
    esp_err_t err = bsp_display_brightness_set(pct);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "设置背光失败: %s pct=%u", esp_err_to_name(err), pct);
    }
}

static void apply_level(board_power_level_t level, bool force)
{
    if (!force && s_level == level) {
        return;
    }

    if (level == BOARD_POWER_SCREEN_OFF) {
        apply_backlight(0);
    } else if (level == BOARD_POWER_DIM) {
        apply_backlight(dim_brightness_pct(s_brightness));
    } else {
        apply_backlight(s_brightness);
    }
    bool waking = s_level == BOARD_POWER_SCREEN_OFF && level != BOARD_POWER_SCREEN_OFF;
    s_level = level;
    // 物理按键与触控共用唤醒路径，打断息屏等待。
    if (waking) board_gateway_client_request_refresh();
}

static void power_poll_cb(void *arg)
{
    int64_t now_us = esp_timer_get_time();
    uint32_t idle_sec = 0;

    (void)arg;
    if (s_forced_off || s_screen_off_sec == 0) {
        return;
    }
    if (s_last_activity_us > 0 && now_us > s_last_activity_us) {
        idle_sec = (uint32_t)((now_us - s_last_activity_us) / 1000000);
    }

    if (idle_sec >= s_screen_off_sec) {
        apply_level(BOARD_POWER_SCREEN_OFF, false);
    } else if (idle_sec >= BOARD_POWER_DIM_SEC) {
        apply_level(BOARD_POWER_DIM, false);
    } else {
        apply_level(BOARD_POWER_ACTIVE, false);
    }
}

static void button_task(void *arg)
{
    bool pressed = false;
    int64_t press_started_us = 0;

    (void)arg;
    while (true) {
        bool now_pressed = gpio_get_level(BOARD_BUTTON_GPIO) == 0;
        int64_t now_us = esp_timer_get_time();

        if (now_pressed && !pressed) {
            pressed = true;
            press_started_us = now_us;
        } else if (!now_pressed && pressed) {
            uint32_t held_ms = (uint32_t)((now_us - press_started_us) / 1000);
            pressed = false;
            if (held_ms >= BOARD_BUTTON_MIN_PRESS_MS && held_ms <= BOARD_BUTTON_MAX_PRESS_MS) {
                board_power_toggle_screen();
            }
        }

        vTaskDelay(pdMS_TO_TICKS(BOARD_BUTTON_POLL_MS));
    }
}

esp_err_t board_power_init(void)
{
    esp_timer_create_args_t timer_args = {
        .callback = power_poll_cb,
        .name = "board_power",
    };
    gpio_config_t button_cfg = {
        .pin_bit_mask = 1ULL << BOARD_BUTTON_GPIO,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };

    s_last_activity_us = esp_timer_get_time();
    apply_level(BOARD_POWER_ACTIVE, true);

    if (!s_poll_timer) {
        ESP_ERROR_CHECK(esp_timer_create(&timer_args, &s_poll_timer));
        ESP_ERROR_CHECK(esp_timer_start_periodic(s_poll_timer, BOARD_POWER_POLL_MS * 1000));
    }

    ESP_ERROR_CHECK(gpio_config(&button_cfg));
    if (!s_button_started) {
        BaseType_t ok = xTaskCreatePinnedToCore(button_task, "board_button", 2048, NULL, 3, NULL, 1);
        if (ok != pdPASS) {
            ESP_LOGW(TAG, "物理按键任务创建失败");
        } else {
            s_button_started = true;
        }
    }

    ESP_LOGI(TAG, "屏幕电源管理已启用: brightness=%u off=%lus button=GPIO%d",
             s_brightness, (unsigned long)s_screen_off_sec, (int)BOARD_BUTTON_GPIO);
    return ESP_OK;
}

void board_power_activity(void)
{
    s_forced_off = false;
    s_last_activity_us = esp_timer_get_time();
    apply_level(BOARD_POWER_ACTIVE, false);
}

bool board_power_consume_wake(void)
{
    bool was_off = s_forced_off || s_level != BOARD_POWER_ACTIVE;
    board_power_activity();
    return was_off;
}

void board_power_toggle_screen(void)
{
    if (s_forced_off || s_level == BOARD_POWER_SCREEN_OFF) {
        s_forced_off = false;
        board_power_activity();
        audio_play(AUDIO_CONNECTED);
        ESP_LOGI(TAG, "物理按键唤醒屏幕");
        return;
    }

    audio_play(AUDIO_CANCEL);
    s_forced_off = true;
    apply_level(BOARD_POWER_SCREEN_OFF, true);
    ESP_LOGI(TAG, "物理按键关闭屏幕");
}

void board_power_set_brightness(uint8_t pct)
{
    if (pct > 100) {
        pct = 100;
    }
    if (pct < 10) {
        pct = 10;
    }

    s_brightness = pct;
    if (!s_forced_off && s_level != BOARD_POWER_SCREEN_OFF) {
        apply_level(s_level, true);
    }
    ESP_LOGI(TAG, "屏幕亮度=%u%%", s_brightness);
}

void board_power_set_screen_off_sec(uint32_t sec)
{
    s_screen_off_sec = sec;
    s_last_activity_us = esp_timer_get_time();
    if (sec == 0 && !s_forced_off) {
        apply_level(BOARD_POWER_ACTIVE, true);
    }
    ESP_LOGI(TAG, "自动息屏=%lus", (unsigned long)s_screen_off_sec);
}

board_power_level_t board_power_get_level(void)
{
    return s_level;
}

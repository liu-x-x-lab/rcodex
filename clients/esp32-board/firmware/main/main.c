/**
 * rCodex ESP32 Board 固件入口
 *
 * 这是从旧 VibeCoding Keyboard 重设后的专用桌面看板固件。
 * 保留旧项目验证过的显示、触摸、WiFi、音频和字体链路，
 * 但不再承载 CLI 审批、USB HID、语音命令、多项目终端等旧业务。
 */

#include "audio.h"
#include "board_config.h"
#include "board_gateway_client.h"
#include "board_http_server.h"
#include "board_power.h"
#include "board_provisioning.h"
#include "board_settings.h"
#include "board_ui.h"
#include "display.h"
#include "esp_log.h"
#include "font_loader.h"
#include "nvs_flash.h"
#include "wifi_comm.h"
#include "wifi_store.h"
static const char *TAG = "main";

void app_main(void)
{
    ESP_LOGI(TAG, "rCodex Board starting...");

    esp_err_t ret = nvs_flash_init();
    if (ret == ESP_ERR_NVS_NO_FREE_PAGES || ret == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        ESP_ERROR_CHECK(nvs_flash_init());
    }

    ESP_ERROR_CHECK(board_config_init());
    ESP_ERROR_CHECK(board_settings_init());
    ESP_ERROR_CHECK(display_init());
    audio_init();
    ESP_ERROR_CHECK(board_power_init());
    board_settings_apply_runtime();
    font_loader_init();
    board_ui_init();
    ESP_ERROR_CHECK(board_provisioning_init());

    /* WiFi 使用旧项目稳定下来的 ESP-Hosted + ESP32-C6 链路。
     * 如果用户已经通过旧配网或后续工具写入 WiFi，启动后会自动连接。 */
    wifi_store_init();
    wifi_comm_init(NULL);

    ESP_ERROR_CHECK(board_http_server_start());
    board_gateway_client_start();

    audio_play(AUDIO_CONNECTED);
    if (wifi_store_get_count() == 0) {
        ESP_ERROR_CHECK_WITHOUT_ABORT(board_provisioning_start_initial_wifi_setup());
    } else {
        board_ui_show_boot("正在启动", "等待 WiFi 与 Gateway 配对");
    }
    ESP_LOGI(TAG, "System ready");
}

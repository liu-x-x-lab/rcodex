/**
 * ESP32 本地时间维护
 *
 * 时间由 SNTP 在联网后自动矫正。
 */

#include "board_time.h"
#include "esp_log.h"
#include "esp_sntp.h"
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

static const char *TAG = "board_time";

#define BOARD_TIME_TZ_CHINA "CST-8"
#define BOARD_TIME_NTP_SERVER "ntp.aliyun.com"
#define BOARD_TIME_VALID_AFTER_EPOCH 1577836800

static bool s_started = false;

static bool get_local_tm(struct tm *out)
{
    time_t now;

    if (!out) {
        return false;
    }

    time(&now);
    if (now < BOARD_TIME_VALID_AFTER_EPOCH) {
        return false;
    }
    return localtime_r(&now, out) != NULL;
}

void board_time_init(void)
{
    if (s_started) {
        return;
    }

    /*
     * 目前看板主要面向国内使用，先固定中国时区。
     * 后续若支持海外城市，可由 Gateway 下发 IANA 时区后再扩展映射。
     */
    setenv("TZ", BOARD_TIME_TZ_CHINA, 1);
    tzset();

    esp_sntp_setoperatingmode(SNTP_OPMODE_POLL);
    esp_sntp_setservername(0, BOARD_TIME_NTP_SERVER);
    esp_sntp_init();
    s_started = true;
    ESP_LOGI(TAG, "SNTP 已启动: server=%s tz=%s", BOARD_TIME_NTP_SERVER, BOARD_TIME_TZ_CHINA);
}

bool board_time_has_synced_time(void)
{
    struct tm now_tm;
    return get_local_tm(&now_tm);
}

bool board_time_format_time(char *buf, size_t len)
{
    struct tm now_tm;

    if (!buf || len == 0) {
        return false;
    }
    buf[0] = '\0';

    if (!get_local_tm(&now_tm)) {
        return false;
    }

    snprintf(buf, len, "%02d:%02d", now_tm.tm_hour, now_tm.tm_min);
    return true;
}

bool board_time_format_date(char *buf, size_t len)
{
    static const char *const weekdays[] = {
        "SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT",
    };
    struct tm now_tm;

    if (!buf || len == 0) {
        return false;
    }
    buf[0] = '\0';

    if (!get_local_tm(&now_tm)) {
        return false;
    }

    snprintf(buf, len, "%02d/%02d %s",
             now_tm.tm_mon + 1,
             now_tm.tm_mday,
             weekdays[now_tm.tm_wday]);
    return true;
}

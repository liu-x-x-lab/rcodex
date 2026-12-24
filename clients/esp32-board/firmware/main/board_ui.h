/**
 * rCodex 桌面看板 UI
 */

#pragma once

#include <stdbool.h>
#include <stdint.h>

#define BOARD_UI_TOKEN_HOURS 12
#define BOARD_UI_TEAM_HIGHLIGHT_MAX 4
#define BOARD_UI_ACTIVE_BOT_MAX 4
#define BOARD_UI_OVERLAY_MAX 5

typedef struct {
    char name[48], action[112];
    bool running;
    int today_tasks, today_failed;
} board_ui_active_bot_t;

typedef struct {
    int kind;
    char status[24], title[64], summary[112], badge[32];
} board_ui_overlay_item_t;

typedef enum {
    BOARD_UI_STATE_BOOT = 0,
    BOARD_UI_STATE_PAIRING,
    BOARD_UI_STATE_IDLE,
    BOARD_UI_STATE_RUNNING,
    BOARD_UI_STATE_WAITING,
    BOARD_UI_STATE_DONE,
    BOARD_UI_STATE_ERROR,
} board_ui_state_t;

typedef struct {
    char name[48];
    char summary[112];
    int active_count;
    int waiting_approval_count;
    bool pending_ask;
} board_ui_team_highlight_t;

typedef struct {
    board_ui_state_t state;
    char title[72];
    char subtitle[144];
    char activity[168];
    char workspace[64];
    char gateway_name[48];
    char gateway_version[32];
    char gateway_url[128];
    char wifi_ssid[64];
    char ip[24];
    int sessions;
    int running;
    int waiting_approval;
    int pending_input;
    int completed;
    int failed;
    int cancelled;
    int resumable;
    int today_tokens;
    int seven_day_tokens;
    int last_hour_tokens;
    int peak_hourly_tokens;
    int total_tokens;
    int current_session_tokens;
    int last_turn_tokens;
    int hourly_tokens[BOARD_UI_TOKEN_HOURS];
    int energy_percent;

    /* 全局主焦点与 AI 团队（协作群 + 智能体）状态 */
    int focus_kind; /* 0=session/none, 1=botgroup, 2=taskbot */
    char focus_status[24];
    int groups_total;
    int groups_active;
    int groups_workers;
    int groups_pending_ask;
    int groups_waiting_approval;
    int bots_total;
    int bots_running;
    int bots_active_today;
    int bots_today_tasks;
    int bots_today_failed;
    char bot_top_name[48];
    char bot_top_action[112];
    int team_highlight_count;
    board_ui_team_highlight_t team_highlights[BOARD_UI_TEAM_HIGHLIGHT_MAX];
    int active_bot_count, overlay_count;
    board_ui_active_bot_t active_bots[BOARD_UI_ACTIVE_BOT_MAX];
    board_ui_overlay_item_t overlay_items[BOARD_UI_OVERLAY_MAX];
    char clock_time[8], clock_date[24], clock_weekday[16];
    uint8_t clock_second;
    bool has_today_cost, gateway_online, auth_expired;
    double today_estimated_cost_usd;
} board_ui_snapshot_t;

void board_ui_init(void);
void board_ui_show_boot(const char *title, const char *subtitle);
void board_ui_show_wifi_setup(const char *setup_ssid, const char *setup_url);
void board_ui_show_wifi_setup_mode(const char *setup_ssid,
                                   const char *setup_url,
                                   const char *message,
                                   bool allow_cancel);
void board_ui_show_wifi_connecting(const char *ssid);
void board_ui_show_pairing(const char *pairing_uri, const char *board_url);
void board_ui_show_pairing_mode(const char *pairing_uri,
                                const char *board_url,
                                bool allow_cancel);
void board_ui_close_pairing(void);
void board_ui_show_snapshot(const board_ui_snapshot_t *snapshot);
void board_ui_show_status(board_ui_state_t state,
                          const char *title,
                          const char *subtitle,
                          int energy_percent);

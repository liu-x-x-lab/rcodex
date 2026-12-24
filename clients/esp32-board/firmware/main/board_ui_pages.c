#include "board_ui_pixel.h"
#include "board_settings.h"
#include <stdio.h>
#include <string.h>

static const char *types[] = {"会话", "协作群", "智能体"};
static int pending(const board_ui_snapshot_t *s)
{
    int n = s->groups_pending_ask + s->groups_waiting_approval + s->waiting_approval + s->pending_input;
    return n == 0 && s->state == BOARD_UI_STATE_WAITING ? 1 : n;
}
static void compact(char *buf, int n)
{
    if (n >= 1000000)
        snprintf(buf, 24, "%.1fM", n / 1000000.);
    else if (n >= 1000)
        snprintf(buf, 24, "%.1fK", n / 1000.);
    else
        snprintf(buf, 24, "%d", n);
}
static void cost(char *buf, const board_ui_snapshot_t *s)
{
    double v = s->today_estimated_cost_usd;
    if (!s->has_today_cost)
        snprintf(buf, 40, "Token");
    else if (v > 0 && v < 0.0001)
        snprintf(buf, 40, "<$0.0001");
    else
        snprintf(buf, 40, v > 0 && v < 1 ? "$%.4f" : "$%.2f", v);
}
static lv_obj_t *metric(lv_obj_t *p, int x, int y, int w, int h, const char *key, const char *value,
                        const char *hint, int color)
{
    lv_obj_t *o = px_card(p, x, y, w, h, PX_CARD, PX_BORDER);
    px_label(o, 8, 5, w - 20, 23, TEXT, PX_TEXT_2, true, "%s", key);
    px_label(o, 6, (h - 40) / 2, w - 16, 36, TITLE, color, true, "%s", value);
    px_label(o, 6, h - 29, w - 16, 24, TEXT, PX_TEXT_2, true, "%s", hint);
    return o;
}
typedef struct {
    int kind, priority, color;
    const char *name, *summary;
    char badge[40];
} row_t;

static row_t overlay(const board_ui_overlay_item_t *o)
{
    const char *st = o->status;
    row_t r = {o->kind, 5, PX_TEXT_2, o->title, o->summary, "已完成"};
    if (!strncmp(st, "waiting", 7) || !strncmp(st, "pending", 7) || !strcmp(st, "ask_user")) {
        r.priority = 0;
        r.color = PX_AMBER;
        strcpy(r.badge, !strcmp(st, "ask_user")      ? "待拍板"
                        : !strncmp(st, "pending", 7) ? "待输入"
                                                     : "待审批");
    } else if (!strcmp(st, "running") || !strcmp(st, "starting")) {
        r.priority = o->kind ? o->kind : 3;
        r.color = PX_GREEN;
        strcpy(r.badge, "运行中");
    } else if (!strcmp(st, "failed")) {
        r.color = PX_RED;
        strcpy(r.badge, "异常");
    } else if (!strcmp(st, "cancelled"))
        strcpy(r.badge, "已取消");
    return r;
}
static void draw_row(lv_obj_t *p, px_view_t *v, int y, const row_t *r, bool brief)
{
    lv_obj_t *o = px_card(p, 20, y, 680, brief ? 52 : 92, PX_CARD, r->priority == 0 ? PX_AMBER : PX_BORDER);
    if (brief)
        px_link(o, v, AGENTS);
    px_icon(o, 12, 16, r->kind, r->color);
    px_label(o, 36, 12, 58, 24, TEXT, r->color, false, "%s", types[r->kind]);
    px_label(o, 100, brief ? 12 : 3, brief ? 166 : 420, brief ? 24 : 36, brief ? TEXT : TITLE, PX_TEXT_1,
             false, "%s", r->name);
    px_label(o, brief ? 270 : 16, brief ? 12 : 41, brief ? 275 : 642, brief ? 24 : 45, TEXT, PX_TEXT_2,
             false, "%s", r->summary);
    lv_obj_t *badge = px_box(o, 552, 9, 112, 30, PX_ELEV, 0);
    px_label(badge, 0, 4, 112, 24, TEXT, r->color, true, "%s", r->badge);
}
static void overview(lv_obj_t *p, px_view_t *v, bool idle)
{
    const board_ui_snapshot_t *s = v->data;
    bool offline = !s->gateway_online, err = offline || s->state == BOARD_UI_STATE_ERROR;
    int n = pending(s), color = err ? PX_RED : n ? PX_AMBER : PX_GREEN;
    lv_obj_t *hero = px_card(p, 20, 14, 680, 220, err ? PX_RED_BG : n ? PX_AMBER_BG : PX_CARD, color);
    px_link(hero, v, s->auth_expired ? REPAIR : err ? SETTINGS : AGENTS);
    if (idle) {
        v->clock = px_clock(hero, s->clock_time);
        px_label(hero, 8, 145, 660, 24, TEXT, PX_TEXT_2, true, "%s  %s", s->clock_date, s->clock_weekday);
        px_label(hero, 8, 176, 660, 26, TEXT, PX_GREEN, true, "系统就绪 · 今日已完成 %d 项工作",
                 s->bots_today_tasks);
    } else {
        if (n && !err)
            px_stripes(hero);
        const char *state =
            offline ? (s->auth_expired ? "授权失效" : "网关离线")
            : err   ? "任务执行异常"
            : n ? (!strcmp(s->focus_status, "ask_user") || (!s->focus_status[0] && s->groups_pending_ask)
                       ? "待拍板"
                   : s->waiting_approval + s->groups_waiting_approval ? "待审批"
                                                                      : "待输入")
                : "运行中";
        px_label(hero, 20, 17, 245, 36, TITLE, color, false, "%s", state);
        if (offline)
            px_label(hero, 320, 24, 330, 24, TEXT, color, true, "上次同步  %s",
                     s->clock_time[0] ? s->clock_time : "--:--");
        else if (n)
            px_label(hero, 400, 24, 250, 24, TEXT, color, true, "待处理 %d 项", n);
        else if (!err)
            px_label(hero, 350, 24, 300, 24, TEXT, color, true, "%d 群 · %d 智能体 · %d 会话",
                     s->groups_active, s->bots_running, s->running);
        px_label(hero, 20, 59, 632, 36, TITLE, PX_TEXT_1, false, "%s",
                 s->title[0] ? s->title : types[s->focus_kind]);
        px_label(hero, 20, 99, 632, 69, TEXT, PX_TEXT_2, false, "%s", s->subtitle);
        if (s->auth_expired)
            px_button(hero, v, REPAIR, 456, 155, 194, 48, PX_BRAND, "重新配对");
        else
            px_label(hero, 20, 176, 632, 26, TEXT, color, false, "%s",
                     err ? "连接设置 >"
                     : n ? "请在手机或 Console 确认处理"
                         : "查看智能体 >");
    }
    if (!s->overlay_count) {
        lv_obj_t *empty = px_card(p, 20, 254, 680, 160, PX_CARD, PX_BORDER);
        px_link(empty, v, AGENTS);
        px_label(empty, 10, 62, 652, 30, TEXT, PX_TEXT_2, true, "%s · %d 个协作群 / %d 位智能体",
                 offline                                                  ? "暂无缓存动态"
                 : n || s->running || s->bots_running || s->groups_active ? "查看任务动态"
                                                                          : "当前无活跃任务",
                 s->groups_total, s->bots_total);
    }
    for (int i = 0; i < s->overlay_count && i < 3; i++) {
        row_t r = overlay(&s->overlay_items[i]);
        draw_row(p, v, 252 + i * 61, &r, true);
    }
    char a[48], b[48], c[40];
    snprintf(a, sizeof a, "%d 群 · %d 位", s->groups_active, s->bots_running);
    snprintf(b, sizeof b, "%d 项", n ? n : s->bots_today_tasks);
    snprintf(c, sizeof c, "异常 %d", s->bots_today_failed);
    px_link(metric(p, 20, 450, 216, 114, "运行中", a, "协作群 / 智能体", PX_GREEN), v, AGENTS);
    px_link(metric(p, 252, 450, 216, 114, n ? "待处理" : "今日完成", b,
                   n                      ? "请及时确认"
                   : s->bots_today_failed ? c
                                          : "智能体",
                   n                      ? PX_AMBER
                   : s->bots_today_failed ? PX_RED
                                          : PX_TEXT_1),
            v, AGENTS);
    compact(a, s->today_tokens);
    cost(c, s);
    px_link(metric(p, 484, 450, 216, 114, "今日用量", a, c, PX_CYAN), v, USAGE);
}
static void agents(lv_obj_t *p, px_view_t *v)
{
    const board_ui_snapshot_t *s = v->data;
    char a[48], b[80];
    int n = pending(s);
    snprintf(a, sizeof a, "%d / %d", s->groups_active, s->groups_total);
    snprintf(b, sizeof b, "%d 位协作中", s->groups_workers);
    metric(p, 20, 10, 216, 94, "协作群", a, b, PX_GREEN);
    snprintf(a, sizeof a, "%d / %d", s->bots_running, s->bots_total);
    snprintf(b, sizeof b, "今日活跃 %d 位", s->bots_active_today);
    metric(p, 252, 10, 216, 94, "智能体", a, b, PX_GREEN);
    snprintf(a, sizeof a, "%d", n);
    snprintf(b, sizeof b, "拍板 %d 审批 %d 输入 %d", s->groups_pending_ask,
             s->waiting_approval + s->groups_waiting_approval, s->pending_input);
    metric(p, 484, 10, 216, 94, "待我处理", a, n ? b : "全部畅通", n ? PX_AMBER : PX_TEXT_2);
    const char *filters[] = {"全部", "协作群", "智能体", "会话"};
    for (int i = 0; i < 4; i++) {
        lv_obj_t *btn = px_button(p, v, FILTER + i, 20 + 174 * i, 116, 158, 48,
                                  i == v->filter ? PX_TEXT_1 : PX_ELEV, filters[i]);
        if ((i == 0 && n) || (i == 1 && (s->groups_pending_ask || s->groups_waiting_approval)) ||
            (i == 3 && (s->pending_input || s->waiting_approval)))
            px_box(btn, 137, 7, 9, 9, PX_AMBER, 0);
    }
    if (v->filter == 3)
        px_label(p, 20, 177, 680, 26, TEXT, PX_TEXT_2, true,
                 "运行 %d   待处理 %d   可恢复 %d   失败 %d   已完成 %d", s->running,
                 s->pending_input + s->waiting_approval, s->resumable, s->failed, s->completed);
    // LVGL 锁内复用静态行索引，避免在渲染任务栈上复制长摘要。
    static row_t rows[BOARD_UI_TEAM_HIGHLIGHT_MAX + BOARD_UI_ACTIVE_BOT_MAX + BOARD_UI_OVERLAY_MAX];
    int count = 0;
    for (int i = 0; i < s->team_highlight_count; i++) {
        const board_ui_team_highlight_t *g = &s->team_highlights[i];
        bool wait = g->pending_ask || g->waiting_approval_count;
        row_t r = {1,
                   wait              ? 0
                   : g->active_count ? 1
                                     : 5,
                   wait              ? PX_AMBER
                   : g->active_count ? PX_GREEN
                                     : PX_TEXT_2,
                   g->name,
                   g->summary,
                   "待命"};
        if (g->pending_ask)
            strcpy(r.badge, "待拍板");
        else if (wait)
            snprintf(r.badge, sizeof r.badge, "待审批 %d", g->waiting_approval_count);
        else if (g->active_count)
            snprintf(r.badge, sizeof r.badge, "%d 人协作", g->active_count);
        rows[count++] = r;
    }
    for (int i = 0; i < s->active_bot_count; i++) {
        const board_ui_active_bot_t *bot = &s->active_bots[i];
        row_t r = {2,
                   bot->running ? 2 : 5,
                   bot->running ? PX_GREEN : bot->today_failed ? PX_RED : PX_TEXT_2,
                   bot->name,
                   bot->action,
                   "运行中"};
        if (!bot->running)
            snprintf(r.badge, sizeof r.badge, "今日 %d 项", bot->today_tasks);
        rows[count++] = r;
    }
    for (int i = 0; i < s->overlay_count; i++) {
        row_t r = overlay(&s->overlay_items[i]);
        if ((r.kind == 1 && s->team_highlight_count) || (r.kind == 2 && s->active_bot_count)) {
            bool duplicate = false;
            for (int j = 0; j < count; j++)
                if (rows[j].kind == r.kind && !strcmp(rows[j].name, r.name))
                    duplicate = true;
            if (duplicate || r.priority > 0)
                continue;
        }
        rows[count++] = r;
    }
    int shown = 0;
    for (int rank = 0; rank <= 5; rank++)
        for (int i = 0; i < count; i++) {
            row_t *r = &rows[i];
            if (r->priority != rank || (v->filter && v->filter != (r->kind ? r->kind : 3)))
                continue;
            draw_row(p, v, (v->filter == 3 ? 210 : 178) + shown * 100, r, false);
            if (++shown == (v->filter == 3 ? 3 : 4))
                return;
        }
    if (!shown) {
        px_label(p, 20, 310, 680, 40, TITLE, PX_TEXT_1, true, "%s",
                 v->filter ? "暂无相关动态" : "全部智能体待命中");
        px_label(p, 20, 366, 680, 26, TEXT, PX_TEXT_2, true, "%d 个协作群 · %d 位智能体 · 今日任务 %d 项",
                 s->groups_total, s->bots_total, s->bots_today_tasks);
    }
}
static void usage(lv_obj_t *p, const board_ui_snapshot_t *s)
{
    const char *keys[] = {"近 1 小时", "今日总计", "小时峰值", "近 7 天"};
    int values[] = {s->last_hour_tokens, s->today_tokens, s->peak_hourly_tokens, s->seven_day_tokens};
    char a[40], b[40];
    cost(b, s);
    for (int i = 0; i < 4; i++) {
        compact(a, values[i]);
        metric(p, 20 + i * 174, 15, 158, 108, keys[i], a, i == 1 ? b : "Token",
               i == 2 ? PX_BRAND : PX_CYAN);
    }
    lv_obj_t *o = px_card(p, 20, 140, 680, 290, PX_CARD, PX_BORDER);
    int peak = 0;
    for (int i = 0; i < 12; i++)
        if (s->hourly_tokens[i] > peak)
            peak = s->hourly_tokens[i];
    compact(a, peak);
    px_label(o, 24, 18, 620, 27, TEXT, PX_TEXT_1, false, "近 12 小时   %s %s",
             peak ? "峰值" : "暂无用量记录", peak ? a : "");
    px_box(o, 28, 60, 617, 2, PX_BORDER_HI, 0);
    px_vu(o, s->hourly_tokens);
    for (int i = 0; i < 12; i++)
        if (i % 3 == 0 || i == 11) {
            snprintf(a, sizeof a, "-%dh", 11 - i);
            px_label(o, 16 + i * 53, 246, 58, 24, MONO, PX_TEXT_2, true, "%s", i == 11 ? "NOW" : a);
        }
    o = px_card(p, 20, 448, 680, 114, PX_CARD, PX_BORDER);
    compact(a, s->current_session_tokens);
    compact(b, s->last_turn_tokens);
    if (s->running)
        px_label(o, 12, 40, 650, 30, TEXT, PX_TEXT_1, true, "会话累计 Token  %s      末轮 Token  %s", a, b);
    else
        px_label(o, 12, 40, 650, 30, TEXT, PX_TEXT_2, true, "当前无进行中会话");
}
static void settings(lv_obj_t *p, px_view_t *v)
{
    const board_ui_snapshot_t *s = v->data;
    const board_settings_t *cfg = board_settings_get();
    lv_obj_t *o = px_card(p, 20, 22, 680, 226, PX_CARD, PX_BORDER);
    px_label(o, 22, 14, 625, 36, TITLE, PX_TEXT_1, false, "%s  %s", s->gateway_name, s->gateway_version);
    px_label(o, 22, 58, 625, 26, TEXT, PX_TEXT_2, false, "网关   %s", s->gateway_url);
    px_label(o, 22, 90, 625, 26, TEXT, PX_TEXT_2, false, "WiFi   %s", s->wifi_ssid);
    px_label(o, 22, 120, 625, 26, TEXT, PX_TEXT_2, false, "本机 IP   %s", s->ip);
    px_button(o, v, WIFI, 20, 152, 308, 52, PX_ELEV, "切换 WiFi");
    px_button(o, v, GATEWAY, 348, 152, 308, 52, PX_ELEV, "更换网关");
    o = px_card(p, 20, 276, 680, 276, PX_CARD, PX_BORDER);
    px_label(o, 22, 20, 630, 28, TEXT, PX_TEXT_1, false, "自动息屏");
    const int sec[] = {0, 60, 300, 600, 1800};
    const char *names[] = {"常亮", "1 分", "5 分", "10 分", "30 分"};
    for (int i = 0; i < 5; i++)
        px_button(o, v, SLEEP + sec[i], 20 + i * 130, 60, 114, 48,
                  cfg->screen_off_sec == sec[i] ? PX_GREEN : PX_ELEV, names[i]);
    px_label(o, 22, 146, 630, 28, TEXT, PX_TEXT_1, false, "屏幕亮度");
    for (int i = 0; i < 4; i++) {
        int pct = 40 + i * 20;
        char label[12];
        snprintf(label, sizeof label, "%d%%", pct);
        px_button(o, v, BRIGHT + pct, 20 + i * 162, 184, 148, 48,
                  cfg->brightness == pct ? PX_GREEN : PX_ELEV, label);
    }
}
void px_pages(lv_obj_t *root, px_view_t *v)
{
    const board_ui_snapshot_t *s = v->data;
    bool idle = v->page == HOME && s->gateway_online &&
                (s->state == BOARD_UI_STATE_IDLE || s->state == BOARD_UI_STATE_DONE);
    int color = !s->gateway_online || s->state == BOARD_UI_STATE_ERROR ? PX_RED
                : pending(s)                                           ? PX_AMBER
                                                                       : PX_GREEN;
    lv_obj_t *bar = px_box(root, 0, 0, 720, 56, PX_CARD, 0);
    px_mark(bar, 20, 16, 3);
    px_label(bar, 56, 16, 270, 26, TEXT, PX_TEXT_1, false, "%s", s->gateway_name);
    lv_obj_t *led = px_box(bar, 340, 22, 12, 12, color, 0);
    if (!s->gateway_online || pending(s) || s->state == BOARD_UI_STATE_RUNNING)
        v->led = led;
    px_label(bar, 364, 17, 150, 26, MONO, color, false, "%s",
             s->gateway_online ? "ONLINE"
             : s->auth_expired ? "401"
                               : "OFFLINE");
    if (!idle)
        px_label(bar, 542, 17, 100, 26, MONO, PX_TEXT_1, true, "%s",
                 s->clock_time[0] ? s->clock_time : "--:--");
    for (int i = 0; i < 4; i++)
        px_box(bar, 660 + i * 9, 32 - i * 4, 6, 4 + i * 4, s->wifi_ssid[0] ? PX_GREEN : PX_BORDER, 0);
    lv_obj_t *p = px_box(root, 0, 56, 720, 584, PX_BG, 0);
    switch (v->page) {
    case HOME:
        overview(p, v, idle);
        break;
    case AGENTS:
        agents(p, v);
        break;
    case USAGE:
        usage(p, s);
        break;
    case SETTINGS:
        settings(p, v);
        break;
    }
    lv_obj_t *dock = px_box(root, 0, 640, 720, 80, PX_CARD, 0);
    const char *tabs[] = {"总览", "智能体", "用量", "设置"};
    for (int i = 0; i < 4; i++) {
        lv_obj_t *btn =
            px_button(dock, v, i, 16 + i * 176, 13, 160, 50, v->page == i ? PX_TEXT_1 : PX_ELEV, tabs[i]);
        if (i == AGENTS && pending(s))
            px_box(btn, 136, 8, 10, 10, PX_AMBER, 0);
        if (i == SETTINGS && (!s->gateway_online || s->state == BOARD_UI_STATE_ERROR))
            px_box(btn, 136, 8, 10, 10, PX_RED, 0);
    }
}

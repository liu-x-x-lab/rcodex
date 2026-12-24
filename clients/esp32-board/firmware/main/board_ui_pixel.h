#pragma once
#include "board_ui.h"
#include "font_loader.h"

enum {
    PX_BG = 0x0A0C10,
    PX_CARD = 0x12161E,
    PX_ELEV = 0x1B212D,
    PX_SHADOW = 0x040507,
    PX_BORDER = 0x2D3648,
    PX_BORDER_HI = 0x4B5975,
    PX_TEXT_1 = 0xF2F5FA,
    PX_TEXT_2 = 0xA9B4C7,
    PX_TEXT_3 = 0x7A8599,
    PX_BRAND = 0xFF5A36,
    PX_GREEN = 0x22F59E,
    PX_AMBER = 0xFFB800,
    PX_AMBER_BG = 0x241B08,
    PX_RED = 0xFF4D5E,
    PX_RED_BG = 0x281016,
    PX_CYAN = 0x38BDF8
};
enum {
    HOME,
    AGENTS,
    USAGE,
    SETTINGS,
    FILTER = 10,
    WIFI = 20,
    GATEWAY,
    REPAIR,
    CANCEL,
    ACCEPT,
    BACK,
    SLEEP = 100,
    BRIGHT = 2000
};
enum { TEXT, TITLE, MONO };
typedef struct {
    const board_ui_snapshot_t *data;
    int page, filter;
    lv_obj_t *clock, *led;
    lv_event_cb_t click;
} px_view_t;

lv_obj_t *px_box(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge);
lv_obj_t *px_card(lv_obj_t *p, int x, int y, int w, int h, int bg, int edge);
lv_obj_t *px_label(lv_obj_t *p, int x, int y, int w, int h, int font, int color, bool center,
                   const char *fmt, ...) __attribute__((format(printf, 9, 10)));
void px_link(lv_obj_t *p, px_view_t *v, int action);
lv_obj_t *px_button(lv_obj_t *p, px_view_t *v, int action, int x, int y, int w, int h, int bg,
                    const char *title);
void px_mark(lv_obj_t *p, int x, int y, int scale);
void px_icon(lv_obj_t *p, int x, int y, int kind, int color);
void px_stripes(lv_obj_t *p);
lv_obj_t *px_clock(lv_obj_t *p, const char *time);
void px_vu(lv_obj_t *p, const int *hours);
void px_pages(lv_obj_t *root, px_view_t *v);

package com.rcodex.rearboard;
import android.graphics.*;
import android.os.*;
import android.text.*;
import android.view.*;
import com.rcodex.rearboard.BoardSnapshot.Error;
import com.rcodex.rearboard.BoardSnapshot.State;
import java.util.Locale;

final class RearBoardCanvasView extends View {
  static final int WHITE = -1, MUTED = 0xff7f8ea6, BLACK = 0xff000000;
  final RearBoardActivity host;
  final Handler h = new Handler(Looper.getMainLooper());
  final Paint petGlow = new Paint(Paint.ANTI_ALIAS_FLAG),
              barGlow = new Paint(Paint.ANTI_ALIAS_FLAG);
  final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG), halo = new Paint();
  final Typeface bold = Typeface.create(Typeface.DEFAULT, 800, false);
  final TextPaint titlePaint = font(40, WHITE, bold),
                  subPaint = font(22, MUTED, Typeface.create("sans-serif-medium", 0));
  StaticLayout title, sub;
  final String[] buttons = {"避让 296", "避让 330", "避让 360", "立即刷新", "修改配置", "返回看板"};
  final int[] widths = {296, 330, 360};
  int cut, width, shift, layoutWidth;
  float scale, dx, dy;
  boolean second, menu, blink, tracking, active;
  float downX, downY;
  BoardSnapshot data = new BoardSnapshot();
  State state = State.SYNC;
  String meta = "", clock = "", num = "", unit = "", hour = "", week = "", wait = "", run = "",
         done = "", banner = "";
  long peak;
  RearBoardCanvasView(RearBoardActivity a) {
    super(a);
    host = a;
    cut = a.store.cut();
    width = 894 - cut;
    ink.setTypeface(bold);
    ink.setFontFeatureSettings("tnum");
    setClickable(true);
    update(null, Error.NONE);
  }
  TextPaint font(int size, int color, Typeface face) {
    TextPaint p = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    p.setColor(color);
    p.setTextSize(size);
    p.setTypeface(face);
    return p;
  }
  StaticLayout lines(String text, TextPaint paint) {
    return StaticLayout.Builder.obtain(text, 0, text.length(), paint, width)
        .setMaxLines(2)
        .setIncludePad(false)
        .setEllipsize(TextUtils.TruncateAt.END)
        .build();
  }
  void layoutText() {
    if (width != layoutWidth || !data.title.contentEquals(title.getText())
        || !data.detail.contentEquals(sub.getText())) {
      title = lines(data.title, titlePaint);
      sub = lines(data.detail, subPaint);
      layoutWidth = width;
    }
  }
  void update(BoardSnapshot s, Error e) {
    state = BoardSnapshot.display(s, e);
    data = s == null ? new BoardSnapshot() : s;
    if (s == null) {
      data.title = "当前空闲待命";
      data.detail = e == Error.NO_CONFIG ? "长按修改连接配置"
          : e == Error.UNAUTHORIZED      ? "请检查只读 Token"
          : e == Error.NONE              ? "正在同步"
                                         : "无法连接 Gateway";
    }
    wait = "" + data.waiting;
    run = "" + data.running;
    done = "" + data.done;
    banner = "● " + wait + " 项等你确认";
    meta = e == Error.UNAUTHORIZED ? "检查 Token"
        : e == Error.NO_CONFIG     ? "未配置连接"
        : e == Error.NETWORK_ERROR ? "重连中"
        : data.waiting > 0         ? wait + " 项待确认"
        : data.running > 0         ? run + " 任务执行中"
                                   : data.date;
    String value = BoardSnapshot.format(data.today);
    int split = value.length() - (data.today >= 1000 ? 1 : 0);
    num = value.substring(0, split);
    unit = value.substring(split);
    hour = BoardSnapshot.format(data.hour);
    week = BoardSnapshot.format(data.week);
    peak = 1;
    for (long point : data.points) peak = Math.max(peak, point);
    petGlow.setColor(state.color);
    petGlow.setShadowLayer(22, 0, 0, state.glow);
    barGlow.setColor(state.color);
    barGlow.setShadowLayer(18, 0, 0, state.glow);
    halo.setShader(new RadialGradient(0, 0, 1, state.glow, 0, Shader.TileMode.CLAMP));
    layoutText();
    tick();
    setContentDescription(
        state.name() + " " + meta + " 今日 " + value + " Token，轻点翻页，长按微调");
  }
  void tick() {
    long now = System.currentTimeMillis();
    if (state == State.OFFLINE && data.at > 0)
      meta = "离线 · " + Math.max(0, (now - data.at) / 60000) + "分前";
    if (data.clock.matches("[0-2][0-9]:[0-5][0-9]")) {
      long mins = Integer.parseInt(data.clock.substring(0, 2)) * 60
          + Integer.parseInt(data.clock.substring(3)) + now / 60000 - data.at / 60000;
      mins = Math.floorMod(mins, 1440L);
      clock = String.format(Locale.US, "%02d:%02d", mins / 60, mins % 60);
    } else
      clock = String.format(Locale.US, "%tR", now);
    invalidate();
  }
  protected void onSizeChanged(int w, int ht, int oldW, int oldH) {
    scale = Math.min(w / 976f, ht / 596f);
    dx = (w - 976 * scale) / 2;
    dy = (ht - 596 * scale) / 2;
  }
  void box(Canvas c, float x, float y, float w, float ht, float r, int color) {
    ink.setColor(color);
    c.drawRoundRect(x, y, x + w, y + ht, r, r, ink);
  }
  float text(
      Canvas c, String s, float x, float y, float size, int color, float spacing, int align) {
    ink.setTextSize(size);
    ink.setLetterSpacing(spacing / size);
    ink.setColor(color);
    float len = ink.measureText(s);
    c.drawText(s, x - align * len / 2, y, ink);
    return len;
  }
  void pill(Canvas c, float x, float y, float w, float ht, int edge, int fill) {
    box(c, x, y, w, ht, ht / 2, fill);
    ink.setStyle(Paint.Style.STROKE);
    ink.setStrokeWidth(1.5f);
    box(c, x, y, w, ht, ht / 2, edge);
    ink.setStyle(Paint.Style.FILL);
  }
  protected void onDraw(Canvas c) {
    c.drawColor(BLACK);
    c.save();
    c.translate(dx, dy);
    c.scale(scale, scale);
    c.clipRect(cut, 0, 976, 596);
    c.save();
    c.translate(cut + 34 + shift, shift);
    c.save();
    c.translate((976 - cut) * .56f - 34, 262);
    c.scale(340.4f, 192.4f);
    c.drawCircle(0, 0, 1, halo);
    c.restore();
    int accent = state.color;
    c.save();
    c.translate(0,
        45
            + (active ? (float) (1.5 * Math.cos(SystemClock.uptimeMillis() * Math.PI / 1800) - 1.5)
                      : 0));
    c.drawRoundRect(0, 0, 42, 38, 13, 13, petGlow);
    for (int x = 10; x <= 25; x += 15) box(c, x, blink ? 15 : 11, 7, blink ? 2 : 9, 4, BLACK);
    text(c, state.mouth, 21, 31, 11, BLACK, 0, 1);
    c.restore();
    float label = text(c, state.name(), 56, 71, 20, accent, 1.6f, 0);
    c.save();
    c.clipRect(56, 40, width - 100, 88);
    text(c, meta, 66 + label, 71, 17, MUTED, 0, 0);
    c.restore();
    text(c, clock, width, 73, 26, MUTED, .5f, 2);
    box(c, width + 21, 282, 5, second ? 5 : 18, 3, second ? 0x38ffffff : accent);
    box(c, width + 21, second ? 295 : 308, 5, second ? 18 : 5, 3, second ? accent : 0x38ffffff);
    if (second)
      focus(c);
    else
      tokens(c);
    c.restore();
    if (menu)
      drawMenu(c);
    c.restore();
  }
  void tokens(Canvas c) {
    text(c, "TODAY TOKENS", 0, 177, 17, MUTED, 2.8f, 0);
    ink.setTextSize(146);
    ink.setLetterSpacing(-5 / 146f);
    float ratio = Math.min(1, (width - 85) / Math.max(1, ink.measureText(num)));
    float end = text(c, num, 0, 304, 146 * ratio, WHITE, -5 * ratio, 0);
    text(c, unit, end + 6, 304, 74, state.color, -1, 0);
    float w = (width - 110) / 12f;
    for (int i = 0; i < 12; i++) {
      long v = data.points[i];
      float ht = v == 0 ? 7 : 58 * Math.max(.16f, (float) v / peak);
      boolean current = i == 11 && v > 0;
      if (current) {
        float x = i * (w + 10);
        c.drawRoundRect(x, 412 - ht, x + w, 412, w / 2, w / 2, barGlow);
        continue;
      }
      box(c, i * (w + 10), 412 - ht, w, ht, w / 2,
          v >= 20000000       ? 0xfff59e0b
              : v >= 10000000 ? 0xa638bdf8
                              : 0x24ffffff);
    }
    if (data.waiting > 0) {
      pill(c, 0, 490, width, 54, 0xb8f59e0b, 0x29f59e0b);
      text(c, banner, 22, 525, 22, 0xfffbbf24, 0, 0);
      text(c, "轻点查看 ›", width - 22, 523, 16, 0xd9fbbf24, 0, 2);
    } else {
      box(c, 0, 484, width, 1, 0, 0x1cffffff);
      metric(c, "1H", hour, 0, 0, false);
      metric(c, "7D", week, width, 2, false);
    }
  }
  void metric(Canvas c, String key, String val, float x, int align, boolean highlight) {
    ink.setLetterSpacing(-.8f / 36);
    ink.setTextSize(36);
    float n = ink.measureText(val);
    ink.setTextSize(16);
    ink.setLetterSpacing(.1f);
    float k = ink.measureText(key) + 12;
    float start = x - align * (k + n) / 2;
    c.save();
    c.translate(start + align * (k + n) / 2, 0);
    c.scale(Math.min(1, (second ? width / 3f - 12 : width / 2f - 10) / (k + n)), 1);
    start = -align * (k + n) / 2;
    text(c, key, start, 536, 16, 0xff475569, 1.6f, 0);
    text(c, val, start + k, 536, 36, highlight ? 0xfffbbf24 : 0xffe2e8f0, -.8f, 0);
    c.restore();
  }
  void focus(Canvas c) {
    float top = 286 - (title.getHeight() + sub.getHeight() + 44) / 2f;
    text(c, "ACTIVE FOCUS", 0, top + 17, 17, MUTED, 2.8f, 0);
    c.save();
    c.translate(0, top + 26);
    title.draw(c);
    c.translate(0, title.getHeight() + 18);
    sub.draw(c);
    c.restore();
    box(c, 0, 484, width, 1, 0, 0x1cffffff);
    metric(c, "RUN", run, 0, 0, false);
    metric(c, "WAIT", wait, width / 2f, 1, data.waiting > 0);
    metric(c, "DONE", done, width, 2, false);
  }
  void drawMenu(Canvas c) {
    c.drawColor(0xe6000000);
    float mid = (976 + cut) / 2f;
    text(c, "背屏微调（长按呼出）", mid, 244, 20, MUTED, 1.5f, 1);
    for (int i = 0; i < 6; i++) {
      boolean selected = i < 3 && cut == widths[i];
      float x = mid + (i % 3 - 1) * 140, y = 266 + i / 3 * 70;
      pill(c, x - 64, y, 128, 50, selected ? state.color : 0x2effffff,
          selected ? state.glow : 0xff0f172a);
      text(c, buttons[i], x, y + 32, 18, selected ? state.color : WHITE, 0, 1);
    }
  }
  final Runnable hide = () -> {
    menu = tracking = false;
    invalidate();
  };
  final Runnable hold = () -> {
    if (tracking && active) {
      tracking = false;
      menu = true;
      performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
      resetMenu();
      invalidate();
    }
  };
  void resetMenu() {
    h.removeCallbacks(hide);
    h.postDelayed(hide, 8000);
  }
  public boolean onTouchEvent(MotionEvent event) {
    if (!active || scale <= 0)
      return false;
    float x = (event.getX() - dx) / scale, y = (event.getY() - dy) / scale;
    int action = event.getActionMasked();
    boolean safe = x >= cut && x < 976 && y >= 0 && y < 596;
    if (action == MotionEvent.ACTION_DOWN) {
      if (!safe)
        return false;
      tracking = true;
      downX = x;
      downY = y;
      if (!menu)
        h.postDelayed(hold, 750);
      else
        resetMenu();
      return true;
    }
    if (!safe || event.getPointerCount() != 1 || action == MotionEvent.ACTION_CANCEL
        || Math.hypot(x - downX, y - downY) >= 18) {
      tracking = false;
      h.removeCallbacks(hold);
    }
    if (action == MotionEvent.ACTION_UP) {
      h.removeCallbacks(hold);
      if (tracking && event.getEventTime() - event.getDownTime() < 450) {
        if (!menu)
          performClick();
        else
          choose(x, y);
      }
      tracking = false;
    }
    return true;
  }
  public boolean performClick() {
    super.performClick();
    second = !second;
    invalidate();
    return true;
  }
  void choose(float x, float y) {
    int i = 0;
    for (; i < 6; i++)
      if (Math.abs(x - (976 + cut) / 2f - (i % 3 - 1) * 140) <= 64
          && Math.abs(y - 291 - i / 3 * 70) <= 25)
        break;
    if (i < 3) {
      cut = widths[i];
      width = 894 - cut;
      host.store.prefs.edit().putInt("cutout_px", cut).apply();
      layoutText();
      resetMenu();
    } else {
      h.removeCallbacks(hide);
      menu = false;
      if (i == 3)
        host.client.refresh();
      if (i == 4)
        host.settings();
    }
    invalidate();
  }
  final Runnable minute = new Runnable() {
    public void run() {
      tick();
      h.postDelayed(this, 60000 - System.currentTimeMillis() % 60000);
    }
  };
  final Runnable openEyes = () -> {
    blink = false;
    invalidate();
  };
  final Runnable eyes = new Runnable() {
    public void run() {
      blink = true;
      invalidate();
      h.postDelayed(openEyes, 150);
      h.postDelayed(this, 4400);
    }
  };
  final Runnable move = new Runnable() {
    public void run() {
      shift = shift == 3 ? -3 : shift + 1;
      invalidate();
      h.postDelayed(this, 75000);
    }
  };
  // 仅在可见时低频驱动 3px 浮动。
  final Runnable breathe = new Runnable() {
    public void run() {
      if (!menu)
        invalidate();
      h.postDelayed(this, 240);
    }
  };
  void visible(boolean on) {
    active = on;
    h.removeCallbacksAndMessages(null);
    menu = tracking = blink = false;
    shift = 0;
    invalidate();
    if (on) {
      minute.run();
      h.postDelayed(move, 75000);
      if (android.animation.ValueAnimator.areAnimatorsEnabled()) {
        h.postDelayed(eyes, 4400);
        breathe.run();
      }
    }
  }
}

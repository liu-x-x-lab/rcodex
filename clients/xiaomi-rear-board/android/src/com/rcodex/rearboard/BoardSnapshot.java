package com.rcodex.rearboard;
import java.util.Locale;

final class BoardSnapshot {
  enum State {
    SYNC(0xff2dd4bf, 46, "-"),
    IDLE(0xff2dd4bf, 46, "-"),
    RUNNING(0xff38bdf8, 61, "w"),
    WAITING(0xfff59e0b, 66, "o"),
    READY(0xff34d399, 46, "v"),
    OFFLINE(0xfffb7185, 56, "x");
    final String mouth;
    final int color, glow;
    State(int c, int alpha, String m) {
      mouth = m;
      color = c;
      glow = (c & 0xffffff) | (alpha << 24);
    }
  }
  enum Error { NONE, NO_CONFIG, UNAUTHORIZED, NETWORK_ERROR }
  int waiting, running, tasks, done;
  long today, hour, week, at;
  final long[] points = new long[12];
  String title = "", detail = "", clock = "", date = "";
  State state() {
    return waiting > 0          ? State.WAITING
        : running > 0           ? State.RUNNING
        : done > 0 || tasks > 0 ? State.READY
                                : State.IDLE;
  }
  static State display(BoardSnapshot cached, Error e) {
    if (e != Error.NONE)
      return State.OFFLINE;
    return cached == null ? State.SYNC : cached.state();
  }
  static int delay(int failures) {
    return failures <= 0 ? 30 : 15 << Math.min(3, failures - 1);
  }
  static String clean(String title) {
    return title.replaceFirst("^\\s*\\[群\\]\\s*", "").trim();
  }
  static String format(long n) {
    if (n < 1000)
      return Long.toString(Math.max(0, n));
    double v = n;
    int i = 0;
    while (v >= 1000 && i < 3) {
      v /= 1000;
      i++;
    }
    int digits = i == 1 ? (v >= 10 ? 0 : 1) : (i == 2 && v >= 100 ? 0 : v >= 10 ? 1 : 2);
    String num = String.format(Locale.US, "%." + digits + "f", v);
    if (num.contains("."))
      num = num.replaceFirst("0+$", "").replaceFirst("[.]$", "");
    return num + " KMB".charAt(i);
  }
  String summary() {
    return state().name() + " · 今日 " + format(today) + " Token · " + waiting + " 项待确认";
  }
}

package com.rcodex.rearboard;
import android.content.*;
import java.net.URI;
final class BoardConfigStore {
  final SharedPreferences prefs;
  BoardConfigStore(Context c) {
    prefs = c.getSharedPreferences("rearboard_prefs", 0);
  }
  String url() {
    return prefs.getString("gw_url", "");
  }
  String token() {
    return prefs.getString("gw_token", "");
  }
  boolean enabled() {
    return prefs.getBoolean("keepalive_enabled", false);
  }
  void enable(boolean on) {
    prefs.edit().putBoolean("keepalive_enabled", on).apply();
  }
  int cut() {
    int v = prefs.getInt("cutout_px", 296);
    return v == 330 || v == 360 ? v : 296;
  }
  static String normalize(String s) {
    return s.trim().replaceFirst("/+$", "");
  }
  static boolean valid(String s) {
    try {
      URI u = URI.create(s);
      return u.getHost() != null && u.getUserInfo() == null && u.getQuery() == null
          && u.getFragment() == null && u.getPort() <= 65535
          && ("https".equals(u.getScheme()) || "http".equals(u.getScheme()));
    } catch (Exception e) {
      return false;
    }
  }
  boolean configure(String address, String secret) {
    String u = address == null ? url() : normalize(address);
    String t = secret == null ? "" : secret.trim();
    // 地址变更时不能把旧令牌带给新的服务器。
    if (t.isEmpty() && u.equals(url()))
      t = token();
    if (!valid(u) || !t.matches("rboard_[^\\s\\p{Cntrl}]+"))
      return false;
    if (!u.equals(url()) || !t.equals(token())) {
      prefs.edit()
          .putString("gw_url", u)
          .putString("gw_token", t)
          .remove("cached_snapshot_json")
          .remove("cached_snapshot_at_ms")
          .apply();
    }
    return true;
  }
  void cache(String json, long at) {
    prefs.edit()
        .putString("cached_snapshot_json", json)
        .putLong("cached_snapshot_at_ms", at)
        .apply();
  }
}

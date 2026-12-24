package com.rcodex.rearboard;
import org.json.*;
final class BoardJson {
  static JSONObject obj(JSONObject p, String k) {
    JSONObject o = p.optJSONObject(k);
    return o == null ? new JSONObject() : o;
  }
  static String str(JSONObject o, String k) {
    return o.isNull(k) ? "" : o.optString(k).trim();
  }
  static BoardSnapshot parse(JSONObject data, long at) throws JSONException {
    JSONObject w = data.getJSONObject("widget"), c = w.getJSONObject("counts"),
               g = obj(w, "groupSummary"), b = obj(w, "botSummary"), t = obj(w, "tokenTrend"),
               f = obj(w, "primaryFocus"), p = obj(w, "primarySession");
    BoardSnapshot s = new BoardSnapshot();
    s.at = at;
    s.waiting = c.optInt("waitingApproval") + c.optInt("pendingInput") + g.optInt("pendingAskCount")
        + g.optInt("waitingApprovalCount");
    s.running = c.optInt("running") + g.optInt("activeWorkers") + b.optInt("running");
    s.tasks = b.optInt("todayTasks");
    s.date = str(obj(w, "clock"), "dateLabel");
    s.done = c.optInt("completed");
    s.today = Math.max(t.optLong("todayTokens"), data.optLong("total"));
    s.hour = t.optLong("lastHourTokens");
    s.week = t.optLong("sevenDayTokens");
    JSONArray points = t.optJSONArray("points");
    if (points != null)
      for (int i = 0; i < 12; i++) {
        JSONObject v = points.optJSONObject(points.length() - 12 + i);
        if (v != null)
          s.points[i] = Math.max(0, v.optLong("tokens"));
      }
    s.clock = str(obj(w, "clock"), "localTime");
    s.title = str(f, "title");
    if (s.title.isEmpty())
      s.title = str(p, "title");
    s.title = BoardSnapshot.clean(s.title);
    s.detail = str(f, "summary");
    if (s.detail.isEmpty())
      s.detail = str(p, "activitySummary");
    if (s.detail.isEmpty())
      s.detail = str(p, "activity");
    if (s.title.isEmpty())
      s.title = s.running > 0 ? "AI 团队执行中" : "当前空闲待命";
    if (s.detail.isEmpty())
      s.detail = "今日已完成 " + (s.tasks > 0 ? s.tasks : s.done) + " 项任务";
    return s;
  }
}

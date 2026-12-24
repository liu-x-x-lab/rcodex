package com.rcodex.rearboard;
import org.json.*;
public class BoardJsonTest {
  public static void main(String[] args) throws Exception {
    JSONObject widget = new JSONObject(
        "{counts:{running:2,pendingInput:1,completed:6},botSummary:{running:1},groupSummary:{"
        + "pendingAskCount:2,activeWorkers:3},primaryFocus:{title:'[群] "
        + "设计',summary:'进行中'},tokenTrend:{todayTokens:20},clock:{localTime:'22:09'}}");
    JSONArray points = new JSONArray();
    for (int i = 1; i <= 15; i++) points.put(new JSONObject().put("tokens", i));
    widget.getJSONObject("tokenTrend").put("points", points);
    JSONObject cache = new JSONObject().put("widget", widget).put("total", 42);
    BoardSnapshot s = BoardJson.parse(new JSONObject(cache.toString()), 123);
    assert s.today == 42 && s.waiting == 3 && s.running == 6 && s.done == 6;
    assert s.points[0] == 4 && s.points[11] == 15 && s.at == 123;
    assert s.title.equals("设计") && s.detail.equals("进行中") && s.clock.equals("22:09");
    try {
      BoardJson.parse(new JSONObject(), 0);
      throw new AssertionError();
    } catch (JSONException expected) {
    }
    System.out.println("BoardJsonTest OK");
  }
}

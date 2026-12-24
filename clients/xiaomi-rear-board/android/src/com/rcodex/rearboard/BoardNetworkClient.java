package com.rcodex.rearboard;
import android.os.*;
import com.rcodex.rearboard.BoardSnapshot.Error;
import java.io.*;
import java.net.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;

final class BoardNetworkClient {
  interface Listener {
    void update(BoardSnapshot s, Error error);
  }
  private final BoardConfigStore store;
  private final Listener listener;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private final AtomicBoolean busy = new AtomicBoolean();
  private volatile int generation;
  private volatile boolean active, pending;
  private int failures;
  private BoardSnapshot last;
  private final Runnable poll = this::refresh;
  BoardNetworkClient(BoardConfigStore s, Listener l) {
    store = s;
    listener = l;
  }
  synchronized void stop() {
    active = pending = false;
    generation++;
    handler.removeCallbacksAndMessages(null);
  }
  void close() {
    stop();
    worker.shutdownNow();
  }
  void start() {
    stop();
    active = true;
    failures = 0;
    last = null;
    if (store.url().isEmpty() || store.token().isEmpty()) {
      listener.update(null, Error.NO_CONFIG);
      active = false;
      return;
    }
    try {
      last = BoardJson.parse(new JSONObject(store.prefs.getString("cached_snapshot_json", "")),
          store.prefs.getLong("cached_snapshot_at_ms", 0));
    } catch (JSONException ignored) {
    }
    listener.update(last, last == null ? Error.NONE : Error.NETWORK_ERROR);
    refresh();
  }
  synchronized void refresh() {
    if (!active)
      return;
    handler.removeCallbacks(poll);
    if (!busy.compareAndSet(false, true)) {
      pending = true;
      return;
    }
    pending = false;
    int id = generation;
    String url = store.url(), token = store.token();
    worker.execute(() -> {
      BoardSnapshot result = null;
      Error error = Error.NETWORK_ERROR;
      String json = null;
      try {
        JSONObject widget = get(url + "/widget/summary", token, id);
        if (widget.optJSONObject("counts") == null)
          throw new IOException();
        long total = 0;
        // 用量接口是可选补充，权限不足不应遮掉看板。
        try {
          total = get(url + "/api/usage/summary?period=today", token, id).optLong("totalTokens");
        } catch (Exception ignored) {
        }
        JSONObject data = new JSONObject().put("widget", widget).put("total", total);
        json = data.toString();
        result = BoardJson.parse(data, System.currentTimeMillis());
        error = Error.NONE;
      } catch (SecurityException denied) {
        error = Error.UNAUTHORIZED;
      } catch (Exception ignored) {
      }
      deliver(id, result, error, json);
    });
  }
  private synchronized void deliver(int id, BoardSnapshot s, Error e, String json) {
    // 仅让主线程提交同一可见周期的结果，切换配置后废弃旧响应。
    busy.set(false);
    if (!active || id != generation && !pending)
      return;
    handler.post(() -> {
      if (!active)
        return;
      if (id == generation) {
        if (s != null) {
          last = s;
          store.cache(json, s.at);
          failures = 0;
        } else {
          failures++;
          if (e == Error.UNAUTHORIZED) {
            last = null;
            store.cache("", 0);
          }
        }
        listener.update(last, e);
      }
      if (pending)
        refresh();
      else if (id == generation && !busy.get())
        handler.postDelayed(poll, BoardSnapshot.delay(failures) * 1000L);
    });
  }
  private JSONObject get(String path, String token, int id) throws Exception {
    if (id != generation)
      throw new InterruptedIOException();
    HttpURLConnection c = (HttpURLConnection) new URL(path).openConnection();
    try {
      c.setInstanceFollowRedirects(false);
      c.setUseCaches(false);
      c.setConnectTimeout(3000);
      c.setReadTimeout(3500);
      c.setRequestProperty("Authorization", "Bearer " + token);
      int status = c.getResponseCode();
      if (status == 401 || status == 403)
        throw new SecurityException();
      if (status != 200 || c.getContentLengthLong() > 524288)
        throw new IOException();
      try (InputStream in = c.getInputStream();
          ByteArrayOutputStream out = new ByteArrayOutputStream()) {
        byte[] buf = new byte[8192];
        int n;
        long deadline = SystemClock.elapsedRealtime() + 10000;
        while ((n = in.read(buf)) != -1) {
          if (id != generation || SystemClock.elapsedRealtime() > deadline
              || out.size() + n > 524288)
            throw new IOException();
          out.write(buf, 0, n);
        }
        return new JSONObject(out.toString("UTF-8"));
      }
    } finally {
      c.disconnect();
    }
  }
}

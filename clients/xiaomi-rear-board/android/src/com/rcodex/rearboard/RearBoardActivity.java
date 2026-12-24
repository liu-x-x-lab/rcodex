package com.rcodex.rearboard;
import android.app.*;
import android.content.*;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.Toast;
public final class RearBoardActivity extends Activity implements DisplayManager.DisplayListener {
  BoardConfigStore store;
  BoardNetworkClient client;
  RearBoardCanvasView face;
  DisplayManager displays;
  boolean resumed, active, recast;
  final Handler h = new Handler(Looper.getMainLooper());
  final BroadcastReceiver receiver = new BroadcastReceiver() {
    public void onReceive(Context c, Intent i) {
      configure(i);
    }
  };
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    store = new BoardConfigStore(this);
    displays = getSystemService(DisplayManager.class);
    face = new RearBoardCanvasView(this);
    client = new BoardNetworkClient(store, (s, e) -> {
      face.update(s, e);
      KeepAliveService.update(s, e);
    });
    Window w = getWindow();
    WindowManager.LayoutParams lp = w.getAttributes();
    lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
    w.setAttributes(lp);
    w.setDecorFitsSystemWindows(false);
    setContentView(face);
    hideBars();
    IntentFilter filter = new IntentFilter("com.rcodex.rearboard.SET_CONFIG");
    // 兼容 adb shell，禁止任意应用替换地址和凭据。
    registerReceiver(receiver, filter, "android.permission.DUMP", null,
        Build.VERSION.SDK_INT >= 33 ? RECEIVER_EXPORTED : 0);
    displays.registerDisplayListener(this, h);
    handle(getIntent());
  }
  void hideBars() {
    WindowInsetsController c = getWindow().getInsetsController();
    if (c != null) {
      c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
      c.hide(WindowInsets.Type.systemBars());
    }
  }
  void configure(Intent i) {
    if (!i.hasExtra("gw_url") && !i.hasExtra("gw_token"))
      return;
    if (!store.configure(i.getStringExtra("gw_url"), i.getStringExtra("gw_token"))) {
      Toast.makeText(this, "请检查地址和只读令牌", Toast.LENGTH_SHORT).show();
      return;
    }
    if (active)
      client.start();
  }
  void handle(Intent i) {
    if (i.hasExtra("gw_url") || i.hasExtra("gw_token"))
      configure(i);
    else if (active)
      client.start();
    recast = i.getBooleanExtra("extra_recast_mrss", false);
    i.removeExtra("extra_recast_mrss");
    h.removeCallbacks(cast);
    if (active && recast)
      h.postDelayed(cast, 350);
  }
  protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    setIntent(i);
    handle(i);
  }
  void settings() {
    ActivityOptions opts = ActivityOptions.makeBasic().setLaunchDisplayId(Display.DEFAULT_DISPLAY);
    Intent i = new Intent(this, LauncherActivity.class)
                   .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    try {
      startActivity(i, opts.toBundle());
    } catch (RuntimeException ex) {
      Toast.makeText(this, "请在主屏打开看板设置", Toast.LENGTH_SHORT).show();
    }
  }
  final Runnable cast = () -> {
    recast = false;
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("mrss://switch?current=1"))
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    } catch (RuntimeException e) {
      Toast.makeText(this, "未检测到 MRSS，请确认已安装并授权", Toast.LENGTH_LONG).show();
      finish();
    }
  };
  void sync() {
    Display d = getDisplay();
    boolean on = resumed && d != null && d.isValid() && d.getState() == Display.STATE_ON;
    if (on == active)
      return;
    active = on;
    face.visible(on);
    if (on) {
      hideBars();
      client.start();
      if (recast)
        h.postDelayed(cast, 350);
    } else {
      h.removeCallbacks(cast);
      client.stop();
    }
  }
  protected void onResume() {
    super.onResume();
    resumed = true;
    sync();
  }
  protected void onPause() {
    resumed = false;
    sync();
    super.onPause();
  }
  protected void onStop() {
    resumed = false;
    sync();
    super.onStop();
  }
  protected void onDestroy() {
    displays.unregisterDisplayListener(this);
    unregisterReceiver(receiver);
    h.removeCallbacksAndMessages(null);
    face.visible(false);
    client.close();
    super.onDestroy();
  }
  public void onDisplayChanged(int id) {
    sync();
  }
  public void onDisplayAdded(int id) {
    sync();
  }
  public void onDisplayRemoved(int id) {
    sync();
  }
}

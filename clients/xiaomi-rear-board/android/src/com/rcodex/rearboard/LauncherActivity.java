package com.rcodex.rearboard;
import android.app.*;
import android.content.*;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.text.InputType;
import android.view.*;
import android.widget.*;

public final class LauncherActivity extends Activity {
  BoardConfigStore store;
  LinearLayout layout;
  EditText url, token;
  TextView hardware, permission, battery;
  Switch guard;
  boolean binding;
  final SharedPreferences.OnSharedPreferenceChangeListener changes = (prefs, k) -> {
    if ("keepalive_enabled".equals(k))
      status();
  };
  int dp(int n) {
    return Math.round(n * getResources().getDisplayMetrics().density);
  }
  void add(View v, int space) {
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.topMargin = dp(space);
    layout.addView(v, p);
  }
  void surface(TextView v, int color, int radius) {
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(color);
    bg.setCornerRadius(dp(radius));
    v.setBackground(bg);
    v.setPadding(dp(14), dp(12), dp(14), dp(12));
    v.setMinHeight(dp(50));
    v.setTextColor(-1);
  }
  TextView label(String s, int size, int color, int space) {
    TextView v = new TextView(this);
    v.setText(s);
    v.setTextSize(size);
    v.setTextColor(color);
    add(v, space);
    return v;
  }
  EditText input(String title, String hint, int type) {
    TextView l = label(title, 13, 0xff94a3b8, 18);
    EditText v = new EditText(this);
    v.setId(View.generateViewId());
    l.setLabelFor(v.getId());
    v.setSingleLine();
    v.setInputType(InputType.TYPE_CLASS_TEXT | type);
    v.setHint(hint);
    v.setHintTextColor(0xff94a3b8);
    v.setTextSize(15);
    surface(v, 0xff1e293b, 14);
    add(v, 6);
    return v;
  }
  void action(String text, boolean cast) {
    Button b = new Button(this);
    b.setText(text);
    b.setAllCaps(false);
    surface(b, cast ? 0xff03699a : 0xff1e293b, 25);
    add(b, 14);
    b.setOnClickListener(v -> {
      if (cast) {
        if (!BoardConfigStore.valid(BoardConfigStore.normalize(url.getText().toString()))) {
          url.setError("请输入完整的 HTTP 或 HTTPS 地址");
          url.requestFocus();
          return;
        }
        if (!store.configure(url.getText().toString(), token.getText().toString())) {
          token.setError("请输入此地址的 rboard_ 只读令牌");
          token.requestFocus();
          return;
        }
        token.setText("");
        token.setHint("已保存，留空不变");
      } else if (!token.getText().toString().isEmpty()
          || !BoardConfigStore.normalize(url.getText().toString()).equals(store.url())) {
        Toast.makeText(this, "预览使用已保存的配置", Toast.LENGTH_SHORT).show();
      }
      startActivity(new Intent(this, RearBoardActivity.class)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              .putExtra("force_web", true)
              .putExtra("extra_recast_mrss", cast));
    });
  }
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    store = new BoardConfigStore(this);
    ScrollView root = new ScrollView(this);
    root.setBackgroundColor(0xff0b1120);
    root.setOnApplyWindowInsetsListener((v, i) -> {
      android.graphics.Insets a = i.getInsets(WindowInsets.Type.systemBars()
          | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
      v.setPadding(a.left, a.top, a.right, a.bottom);
      return i;
    });
    getWindow().setDecorFitsSystemWindows(false);
    layout = new LinearLayout(this);
    layout.setOrientation(LinearLayout.VERTICAL);
    int p = dp(24);
    layout.setPadding(p, p, p, p);
    root.addView(layout);
    label("rCodex 背屏看板设置", 21, -1, 0);
    hardware = label("", 13, 0xff38bdf8, 8);
    url = input(
        "Gateway 地址", "https://your-gateway.example.com", InputType.TYPE_TEXT_VARIATION_URI);
    url.setText(store.url());
    token = input("只读令牌", store.token().isEmpty() ? "粘贴 rboard_…" : "已保存，留空不变",
        InputType.TYPE_TEXT_VARIATION_PASSWORD);
    token.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
    action("保存并一键投送到背屏", true);
    action("主屏全屏预览", false);
    label("防退出保活", 13, 0xff94a3b8, 22);
    guard = new Switch(this);
    guard.setText("前台守护服务");
    surface(guard, 0xff1e293b, 14);
    add(guard, 8);
    guard.setOnCheckedChangeListener((v, on) -> {
      if (!binding)
        toggle(on);
    });
    permission = label("无通知权限，守护易被回收 · 去开启 ›", 13, 0xfffbbf24, 0);
    permission.setMinHeight(dp(48));
    permission.setGravity(Gravity.CENTER_VERTICAL);
    permission.setOnClickListener(v
        -> open(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())));
    battery = label("", 14, -1, 8);
    surface(battery, 0xff1e293b, 14);
    battery.setOnClickListener(v
        -> open(new Intent(ignored() ? Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS
                                     : Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
            ignored() ? null : packageUri())));
    label("多任务下拉可加锁 · 投送需授权 MRSS", 12, 0xff94a3b8, 14);
    setContentView(root);
  }
  Uri packageUri() {
    return Uri.parse("package:" + getPackageName());
  }
  boolean ignored() {
    return getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
  }
  void open(Intent preferred) {
    for (Intent i : new Intent[] {preferred,
             new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri()),
             new Intent(Settings.ACTION_SETTINGS)}) {
      try {
        startActivity(i);
        return;
      } catch (RuntimeException ignored) {
      }
    }
    Toast.makeText(this, "请手动打开系统设置", Toast.LENGTH_SHORT).show();
  }
  void toggle(boolean on) {
    Intent i = new Intent(this, KeepAliveService.class);
    store.enable(on);
    try {
      if (on)
        startForegroundService(i);
      else
        stopService(i);
    } catch (RuntimeException ex) {
      store.enable(false);
      Toast.makeText(this, "守护未能启动", Toast.LENGTH_SHORT).show();
      return;
    }
    if (on && Build.VERSION.SDK_INT >= 33
        && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != 0)
      requestPermissions(new String[] {android.Manifest.permission.POST_NOTIFICATIONS}, 1);
  }
  void status() {
    binding = true;
    guard.setChecked(store.enabled());
    binding = false;
    permission.setVisibility(
        store.enabled() && !getSystemService(NotificationManager.class).areNotificationsEnabled()
            ? View.VISIBLE
            : View.GONE);
    boolean ok = ignored();
    battery.setText(
        ok ? "电池优化白名单     已忽略优化 ›" : "电池优化白名单     未加白名单 · 去设置 ›");
    battery.setTextColor(ok ? 0xff4ade80 : 0xfffbbf24);
    hardware.setText("未检测到背屏");
    for (Display d : getSystemService(DisplayManager.class).getDisplays())
      if (d.getDisplayId() != 0 && d.getMode().getPhysicalWidth() == 976
          && d.getMode().getPhysicalHeight() == 596)
        hardware.setText("背屏就绪 · 976×596");
  }
  protected void onResume() {
    super.onResume();
    store.prefs.registerOnSharedPreferenceChangeListener(changes);
    status();
    if (store.enabled() && KeepAliveService.current == null) {
      try {
        startForegroundService(new Intent(this, KeepAliveService.class));
      } catch (RuntimeException e) {
        store.enable(false);
        Toast.makeText(this, "请重新开启守护", Toast.LENGTH_SHORT).show();
      }
    }
  }
  protected void onPause() {
    store.prefs.unregisterOnSharedPreferenceChangeListener(changes);
    super.onPause();
  }
}

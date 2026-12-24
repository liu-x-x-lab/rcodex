package com.rcodex.rearboard;
import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import android.widget.Toast;
import com.rcodex.rearboard.BoardSnapshot.Error;
public final class KeepAliveService extends Service {
  static final String CHANNEL = "board_guard", STOP = "com.rcodex.rearboard.ACTION_STOP";
  static final int ID = 5, FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
  static KeepAliveService current;
  String summary = "背屏守护中";
  public IBinder onBind(Intent i) {
    return null;
  }
  public void onCreate() {
    super.onCreate();
    NotificationChannel channel =
        new NotificationChannel(CHANNEL, "背屏守护", NotificationManager.IMPORTANCE_LOW);
    channel.setSound(null, null);
    channel.enableVibration(false);
    getSystemService(NotificationManager.class).createNotificationChannel(channel);
  }
  Notification notification() {
    PendingIntent settings =
        PendingIntent.getActivity(this, 0, new Intent(this, LauncherActivity.class), FLAGS);
    PendingIntent cast = PendingIntent.getActivity(this, 1,
        new Intent(this, RearBoardActivity.class).putExtra("extra_recast_mrss", true), FLAGS);
    PendingIntent stop = PendingIntent.getService(
        this, 2, new Intent(this, KeepAliveService.class).setAction(STOP), FLAGS);
    return new Notification.Builder(this, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_menu_view)
        .setContentTitle("rCodex 背屏看板")
        .setContentText(summary)
        .setOnlyAlertOnce(true)
        .setOngoing(true)
        .setContentIntent(settings)
        .addAction(new Notification.Action.Builder(null, "重投背屏", cast).build())
        .addAction(new Notification.Action.Builder(null, "停止守护", stop).build())
        .build();
  }
  static void update(BoardSnapshot s, Error e) {
    KeepAliveService service = current;
    if (service == null)
      return;
    String msg = e == Error.NO_CONFIG ? "未配置连接"
        : e == Error.UNAUTHORIZED     ? "检查 Token"
        : e == Error.NETWORK_ERROR    ? "离线 · 重连中"
        : s == null                   ? "正在同步"
                                      : s.summary();
    if (!msg.equals(service.summary)) {
      service.summary = msg;
      try {
        service.getSystemService(NotificationManager.class).notify(ID, service.notification());
      } catch (SecurityException ignored) {
      }
    }
  }
  public int onStartCommand(Intent i, int flags, int id) {
    BoardConfigStore store = new BoardConfigStore(this);
    if ((i != null && STOP.equals(i.getAction())) || !store.enabled()) {
      end();
      return START_NOT_STICKY;
    }
    try {
      if (Build.VERSION.SDK_INT >= 34)
        startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
      else
        startForeground(ID, notification());
      current = this;
      return START_STICKY;
    } catch (RuntimeException ex) {
      end();
      Toast.makeText(this, "守护未能启动，请在主屏重试", Toast.LENGTH_SHORT).show();
      return START_NOT_STICKY;
    }
  }
  void end() {
    new BoardConfigStore(this).enable(false);
    stopForeground(STOP_FOREGROUND_REMOVE);
    stopSelf();
  }
  public void onTimeout(int id) {
    end();
  }
  public void onTimeout(int id, int type) {
    end();
  }
  public void onDestroy() {
    current = null;
    super.onDestroy();
  }
}

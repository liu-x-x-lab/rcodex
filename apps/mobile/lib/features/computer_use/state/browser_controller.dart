import 'dart:async';
import 'dart:math';
import 'package:flutter/widgets.dart';
import '../../../di/platform_binding.dart';
import '../data/browser_api.dart';
import '../data/browser_stream.dart';

export 'browser_bridge.dart' show BrowserBridge;

// 能力只在同一认证上下文内复用，切换节点或凭据会使用新实例。
final _caps = Expando<({DateTime at, Future<Json> value})>();

class BrowserController extends ChangeNotifier with WidgetsBindingObserver {
  BrowserController(this.api, this.target, {this.updates}) {
    PlatformBinding.current.addObserver(this);
    if (target.bot == null || target.thread != null) unawaited(refresh());
  }
  final Stream<Json>? updates;
  StreamSubscription<Json>? subscription;
  void stopUpdates() {
    subscription?.cancel();
    subscription = null;
  }

  final BrowserApi api;
  final BrowserTarget target;
  final frame = ValueNotifier<PictureFrame?>(null);
  BrowserStream? stream;
  BrowserLease? lease;
  Timer? renew, expiry, hold;
  bool available = false,
      profile = false,
      opened = false,
      busy = false,
      paused = false,
      disposed = false,
      seen = false,
      disconnected = false;
  String? id, status, error, reason;
  String? get badge => !showCard
      ? null
      : switch (status) {
          'waiting_user' => '待接管',
          'user_control' => '人工接管中',
          'failed' => '失败',
          _ => '运行中',
        };
  // 不能让撤销前发出的接管请求在迟到时重新取得控制权。
  int _revocations = 0;
  bool incognito = false;
  int epoch = 0, revision = 0;
  bool get active => id != null && !ended.contains(status);
  bool get showCard =>
      available && !opened && (active || status == 'failed' && !seen);
  bool get control =>
      lease != null &&
      status == 'user_control' &&
      lease!.expiry.isAfter(DateTime.now());
  bool get locked => stream?.pending != null && stream?.slow != true;
  Map<String, String> get query => {
    if (target.bot != null) 'taskBotId': target.bot!,
    if (target.thread != null) 'threadId': target.thread!,
    if (target.session != null) 'gatewaySessionId': target.session!,
  };
  bool live(int e) => !disposed && !paused && epoch == e;
  void update() {
    if (!disposed) notifyListeners();
  }

  Future<void> refresh() async {
    if (target.bot != null && target.thread == null) return;
    final e = epoch, r = ++revision;
    try {
      final c = api.config;
      final cache = _caps[c];
      final cap =
          cache != null && DateTime.now().difference(cache.at).inSeconds < 60
          ? cache.value
          : api.call('/computer-use/capabilities');
      final data = await cap;
      if (!live(e)) return;
      if (cache?.value != cap) _caps[c] = (at: DateTime.now(), value: cap);
      available = data['available'] == true && data['enabled'] != false;
      profile = target.bot != null && data['persistentProfile'] != false;
      if (!available) {
        stopUpdates();
        disconnect();
        opened = false;
        update();
        return;
      }
      update();
      subscription ??= updates?.listen((payload) {
        if (payload.isEmpty) {
          if (!busy && !paused && !disposed) unawaited(refresh());
        } else {
          push(payload);
        }
      });
      final res = await api.call(
        '/computer-use/sessions/active',
        query: query,
        active: true,
      );
      if (!live(e) || revision != r || busy) return;
      if (res['session'] is Json) {
        apply(res['session']);
      } else if (active) {
        disconnect();
        status = 'completed';
        update();
      }
      if (opened && active && stream == null && !busy) await watch();
    } catch (_) {
      if (live(e)) {
        _caps[api.config] = null;
        if (opened) {
          error = '浏览器暂时不可用，请重试';
          update();
        }
      }
    }
  }

  void push(Json? p) {
    if (p == null || paused || disposed || p['snapshot'] is! Json) return;
    if (target.bot == null
        ? p['gatewaySessionId'] != target.session
        : p['taskBotId'] != target.bot || p['threadId'] != target.thread) {
      return;
    }
    revision++;
    final s = p['snapshot'] as Json;
    if (s['sessionId'] != id &&
        (busy ||
            ended.contains(s['status']) &&
                (active || s['status'] != 'failed'))) {
      return;
    }
    apply(s);
    if (opened && active && stream == null && !busy) unawaited(watch());
  }

  void apply(Json m) {
    if (!states.contains(m['status']) || m['sessionId'] is! String) return;
    if (target.session != null && m['gatewaySessionId'] != target.session) {
      return;
    }
    if (id != m['sessionId']) {
      error = null;
      disconnected = false;
      disconnect();
      incognito = false;
      seen = false;
      id = m['sessionId'];
    }
    state(m['status'], m['reason']);
  }

  void state(String s, dynamic why) {
    final previous = status;
    status = s;
    reason = why is String ? why : null;
    if (s != 'user_control' && previous == 'user_control') _revocations++;
    if (s != 'user_control' && lease != null) revoke();
    if (ended.contains(s)) {
      disconnect();
      seen = opened;
    }
    update();
  }

  void revoke() {
    _revocations++;
    lease = null;
    renew?.cancel();
    expiry?.cancel();
    hold?.cancel();
    stream?.unlock();
    if (!opened) disconnect();
    frame.value = null;
    error = '控制权已变更，已切换为观看模式';
    update();
  }

  void disconnect() {
    stream?.close();
    stream = null;
    frame.value = null;
    lease = null;
    renew?.cancel();
    expiry?.cancel();
    hold?.cancel();
  }

  void lost() {
    disconnect();
    disconnected = true;
    error = '连接已断开，请重试';
    update();
  }

  Future<void> connect(int e) async {
    disconnect();
    final task = id!;
    final ch = await api.connect(task);
    if (!live(e) || id != task || !opened) {
      ch.sink.close();
      throw const BrowserFailure();
    }
    final link = BrowserStream(
      ch,
      task,
      frame,
      (m) {
        if (m['type'] == 'screen-state') {
          state(m['state'], m['reason']);
          return;
        }
        switch (m['event']) {
          case 'lease-revoked':
            revoke();
          case 'credential_input_started':
            if (!control) {
              stream?.shield = true;
              frame.value = null;
              update();
            }
          case 'credential_input_finished':
            stream?.shield = false;
            update();
        }
      },
      lost,
      update,
    );
    stream = link;
    try {
      await link.start();
    } catch (_) {
      if (stream == link) lost();
      rethrow;
    }
    if (stream != link || !live(e)) throw const BrowserFailure();
    disconnected = false;
    update();
  }

  Future<void> run(
    Future<void> Function(int) action, {
    bool propagate = false,
  }) async {
    if (busy || paused || disposed) return;
    final e = ++epoch;
    revision++;
    busy = true;
    error = null;
    update();
    try {
      await action(e);
    } catch (err) {
      if (live(e)) {
        if (err is BrowserFailure && err.code == "COMPUTER_USE_LEASE_INVALID") {
          revoke();
        }
        error = err is BrowserFailure ? err.toString() : '浏览器暂时不可用，请重试';
        if (active && stream == null) disconnected = true;
      }
      if (propagate) throw const BrowserFailure();
    } finally {
      if (live(e)) {
        busy = false;
        update();
      }
    }
  }

  Future<void> open() async {
    if (disposed || paused || !available) return;
    opened = true;
    seen = true;
    hold?.cancel();
    stream?.visible = true;
    update();
    if (active && stream == null) {
      if (status == 'waiting_user') {
        await takeover();
      } else {
        await watch();
      }
    }
  }

  Future<void> watch() => run((e) async {
    // 创建后切后台或断网，重新进入时仍需启动同一任务。
    if (status == 'created') {
      final result = await api.call(
        '/computer-use/sessions/${checkedId(id)}/start',
        body: {},
      );
      if (!live(e)) return;
      apply(result);
    }
    if (active) await connect(e);
  });
  Future<void> start(String? url, bool incognito) => run((e) async {
    final created = await api.call(
      '/computer-use/sessions',
      body: {
        ...query,
        'mode': 'manual',
        'persistentBrowserSpaceId': null,
        'networkPolicy': {'allowedHosts': []},
        'initialUrl': ?url,
        if (profile) 'incognito': incognito,
      },
    );
    if (!live(e)) return;
    apply(created);
    this.incognito = profile && incognito;
    if (id != created['sessionId'] || id == null) throw const BrowserFailure();
    final result = await api.call(
      '/computer-use/sessions/${checkedId(id)}/start',
      body: {},
    );
    if (!live(e)) return;
    apply(result);
    if (active) await connect(e);
  });
  Future<void> approve(String session, String approval, String item) =>
      run((e) async {
        if (target.session != null && session != target.session) {
          throw const BrowserFailure();
        }
        disconnect();
        id = item;
        opened = true;
        available = true;
        status = 'waiting_user';
        update();
        await connect(e);
        final expected = _revocations;
        final result = await api.resolveHumanInputApproval(
          session,
          approval,
          'approved',
        );
        if (!live(e) || stream == null || expected != _revocations) {
          throw const BrowserFailure();
        }
        if (result['lease'] != null) {
          bind(result);
        } else {
          await acquire(e);
        }
      }, propagate: true);
  Future<void> takeover() => run((e) async {
    await connect(e);
    await acquire(e);
  });
  Future<void> acquire(int e) async {
    final expected = _revocations;
    final data = await api.call(
      '/computer-use/sessions/${checkedId(id)}/takeover',
      body: {},
    );
    if (live(e) && stream != null && expected == _revocations) bind(data);
  }

  void bind(Json data) {
    if (ended.contains(status) ||
        data['sessionId'] != id ||
        data['status'] != 'user_control' ||
        stream?.boundLeaseId != null) {
      throw const BrowserFailure();
    }
    final key = checkedId((data['lease'] as Json)['leaseId']);
    stream!.boundLeaseId = key;
    stream!.shield = false;
    status = 'user_control';
    schedule(data['lease']);
  }

  void schedule(Json data) {
    final key = checkedId(data['leaseId']);
    final end = DateTime.parse(data['expiresAt']);
    final ms = end.difference(DateTime.now()).inMilliseconds;
    if (stream?.boundLeaseId != key || ms <= 0) {
      revoke();
      return;
    }
    // 达到服务端最长接管期限后，续期可能返回相同截止时间。
    // 保留到期降级，禁止在最后数秒反复发送续期请求。
    final extended = lease == null || end.isAfter(lease!.expiry);
    lease = (id: key, expiry: end);
    expiry?.cancel();
    renew?.cancel();
    expiry = Timer(Duration(milliseconds: ms), revoke);
    if (!extended || ms <= 5000) {
      update();
      return;
    }
    renew = Timer(
      Duration(milliseconds: ms - min(15000, max(5000, ms ~/ 2))),
      () async {
        final owner = stream;
        try {
          final result = await api.call(
            '/computer-use/sessions/$id/lease/renew',
            body: {'leaseId': key},
          );
          if (owner == stream && lease?.id == key) schedule(result);
        } catch (_) {
          if (owner == stream && lease?.id == key) revoke();
        }
      },
    );
    update();
  }

  bool send(Json input) {
    if (!control || busy || !opened) return false;

    return stream?.send(input, lease!.id) ?? false;
  }

  Future<void> finish({bool stop = false}) => run((e) async {
    final result = await api.call(
      '/computer-use/sessions/$id/${stop ? "stop" : "lease/release"}',
      body: stop ? {} : {'leaseId': lease!.id},
    );
    if (live(e)) {
      disconnect();
      apply(result);
      error = null;
      if (active) await connect(e);
    }
  });
  Future<void> clearProfile() => run((e) async {
    final res = await api.call(
      '/computer-use/taskbots/${Uri.encodeComponent(target.bot!)}/browser-state',
      delete: true,
    );
    if (live(e)) error = res['cleared'] == true ? '登录状态已清除' : '未清除登录状态';
  });
  void collapse() {
    opened = false;
    frame.value = null;
    if (control && !busy) {
      stream?.visible = false;
      hold?.cancel();
      hold = Timer(const Duration(minutes: 1), () {
        disconnect();
        update();
      });
    } else {
      epoch++;
      final interrupted = busy;
      busy = false;
      disconnect();
      if (interrupted) unawaited(refresh());
    }
    update();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      if (paused) {
        paused = false;
        unawaited(refresh());
      }
    } else if (state != AppLifecycleState.inactive) {
      paused = true;
      stopUpdates();
      epoch++;
      busy = false;
      disconnect();
      update();
    }
  }

  @override
  void dispose() {
    PlatformBinding.current.removeObserver(this);
    disposed = true;
    stopUpdates();
    epoch++;
    disconnect();
    api.close();
    frame.dispose();
    super.dispose();
  }
}

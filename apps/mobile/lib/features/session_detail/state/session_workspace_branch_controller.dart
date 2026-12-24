import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/workspace_git_status.dart';
import '../../../models/remote_session.dart';
import '../../../l10n/app_text.dart';

class SessionWorkspaceBranchController extends ChangeNotifier {
  SessionWorkspaceBranchController({
    required this.fetch,
    this.current,
    required this.foreground,
  });
  final Future<WorkspaceGitStatusModel> Function(String) fetch;
  final RemoteSessionModel Function()? current;
  final bool Function() foreground;
  bool _disposed = false;
  String? branch;
  (String, String)? _target;
  DateTime? _fetched;
  int _generation = 0;
  bool _loading = false;
  Future<void> refresh(RemoteSessionModel session, {bool force = false}) async {
    if (_disposed) return;
    final path = session.workspacePath.trim();
    final next = (session.id, path);
    if (next != _target) {
      _target = next;
      _generation++;
      _loading = false;
      _fetched = null;
      if (branch != null) {
        branch = null;
        notifyListeners();
      }
    }
    if (session.isAssistant || path.isEmpty || _loading) return;
    if (!force &&
        _fetched != null &&
        DateTime.now().difference(_fetched!) < const Duration(seconds: 10)) {
      return;
    }
    final generation = _generation;
    _loading = true;
    try {
      final status = await fetch(path);
      if (_disposed || generation != _generation) return;
      final live = current?.call();
      if (live != null && (live.id, live.workspacePath.trim()) != next) return;
      _fetched = DateTime.now();
      final nextBranch = !status.isRepository
          ? null
          : status.detached
          ? AppText.current('游离 HEAD')
          : (status.branch?.trim().isNotEmpty ?? false)
          ? status.branch!.trim()
          : null;
      if (nextBranch != branch) {
        branch = nextBranch;
        notifyListeners();
      }
    } catch (_) {
      // 旧网关可能没有 Git 状态，保留上次成功结果。
    } finally {
      if (generation == _generation) _loading = false;
    }
  }

  Timer? _timer;
  // 流水与输入栏共用同一时间源，计时不会触发控制器的页面监听。
  final clock = ValueNotifier(DateTime.now());
  final turnElapsed = ValueNotifier<Duration?>(null);
  bool _running = false;
  Duration? Function(DateTime)? _elapsedAt;
  // 消息条目可能晚于运行状态到达，构建期间只调度时钟，不同步通知视图。
  set elapsedAt(Duration? Function(DateTime)? value) {
    if (_disposed) return;
    _elapsedAt = value;
    _schedule();
  }

  void _schedule() {
    if (_running && _elapsedAt != null) {
      _timer ??= Timer.periodic(const Duration(seconds: 1), (_) => _tick());
    } else {
      _timer?.cancel();
      _timer = null;
    }
  }

  void resume() {
    if (!_disposed && _timer != null) _tick();
  }

  void _tick() {
    if (_disposed || !foreground()) return;
    clock.value = DateTime.now();
    turnElapsed.value = _elapsedAt?.call(clock.value);
  }

  void syncTimer(bool running, {required VoidCallback onStopped}) {
    if (_disposed) return;
    final stopped = _running && !running;
    _running = running;
    _schedule();
    if (_timer != null) {
      _tick();
    } else {
      turnElapsed.value = null;
    }
    if (stopped) onStopped();
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    clock.dispose();
    turnElapsed.dispose();
    super.dispose();
  }
}

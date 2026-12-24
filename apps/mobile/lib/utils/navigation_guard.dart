import 'package:flutter/widgets.dart';

/// 仅当前页面处于路由栈顶时允许响应导航触发，防止后台或过渡期重复压栈。
bool isCurrentRouteActive(BuildContext context) {
  if (!context.mounted) {
    return false;
  }
  return ModalRoute.of(context)?.isCurrent ?? true;
}

/// 轻量级异步动作独占门控：在异步准备阶段（如拉取文件与发起跳转）未结束前
/// 拒绝并发重入，防止连点或手势重复回调压入多层重复页面。
class AsyncActionGate {
  bool _inFlight = false;

  bool get isBusy => _inFlight;

  Future<T?> run<T>(Future<T> Function() action) async {
    if (_inFlight) {
      return null;
    }
    _inFlight = true;
    try {
      return await action();
    } finally {
      _inFlight = false;
    }
  }
}

/// 外部浏览器/外链调起去重器：同一归一化 URI 在执行中或短时间窗内不重复拉起系统浏览器。
class ExternalLaunchDeduplicator {
  ExternalLaunchDeduplicator({
    this.cooldown = const Duration(milliseconds: 800),
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  static final ExternalLaunchDeduplicator shared = ExternalLaunchDeduplicator();

  final Duration cooldown;
  final DateTime Function() _clock;
  final Set<String> _inFlightKeys = <String>{};
  final Map<String, DateTime> _lastLaunchAt = <String, DateTime>{};

  Future<bool> run(Uri uri, Future<void> Function(Uri uri) launcher) async {
    final key = uri.toString();
    final now = _clock();
    final last = _lastLaunchAt[key];
    if (_inFlightKeys.contains(key) ||
        (last != null && now.difference(last) < cooldown)) {
      return false;
    }
    _inFlightKeys.add(key);
    _lastLaunchAt[key] = now;
    try {
      await launcher(uri);
      return true;
    } catch (_) {
      // 调起失败时允许用户立即重试，不保留冷却锁定。
      _lastLaunchAt.remove(key);
      rethrow;
    } finally {
      _inFlightKeys.remove(key);
      if (_lastLaunchAt.length > 32) {
        final expireBefore = _clock().subtract(cooldown);
        _lastLaunchAt.removeWhere((_, ts) => ts.isBefore(expireBefore));
      }
    }
  }

  @visibleForTesting
  void reset() {
    _inFlightKeys.clear();
    _lastLaunchAt.clear();
  }
}

import 'package:flutter/foundation.dart';
import '../../../models/gateway_namespace.dart';
import '../../../models/gateway_update_status.dart';
import '../../../models/diagnostics_info.dart';
import 'gateway_status_access.dart';

/// 每张空间卡片持有一份快照，编辑页共享。删除、改地址或换账号后旧实例失效。
class SpaceVersionProbe extends ChangeNotifier {
  SpaceVersionProbe(this.space, this.api);
  final GatewayNamespace space;
  final GatewayApi api;
  GatewayUpdateStatus? status;
  GatewayUpdateInfoModel? update;
  bool failed = false, checking = false, closed = false;
  int _requestEpoch = 0;

  static bool pending(GatewayUpdateStatus s) =>
      s.installing ||
      s.canRestart ||
      s.phase == 'restarting' ||
      (s.phase == 'failed' && s.targetVersion.isNotEmpty);
  bool get inProgress => status != null && pending(status!);
  bool get hasUpdate => update?.hasUpdate == true;
  bool get actionable =>
      !checking &&
      !failed &&
      (inProgress || (hasUpdate && status?.supported == true));
  String get target => inProgress
      ? status!.targetVersion
      : hasUpdate
      ? update!.latestVersion
      : '';

  Future<void> refresh({bool supersede = false}) async {
    if (closed || space.isDemo || (checking && !supersede)) return;
    final request = ++_requestEpoch;
    checking = true;
    failed = false;
    notifyListeners();
    try {
      final next = await api.fetchGatewayUpdateStatus(space.config);
      if (request != _requestEpoch) return;
      // 在途安装不依赖清单，版本源离线时仍可查看并重启。
      final info = pending(next)
          ? null
          : await api.fetchGatewayUpdateInfo(space.config);
      if (request != _requestEpoch) return;
      if (next.currentVersion.trim().isEmpty ||
          (info != null &&
              (info.latestVersion.trim().isEmpty ||
                  info.errorMessage.isNotEmpty))) {
        throw const FormatException();
      }
      status = next;
      update = info;
    } catch (_) {
      if (request != _requestEpoch) return;
      failed = true;
      status = null;
      update = null;
    } finally {
      if (request == _requestEpoch) {
        checking = false;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    closed = true;
    _requestEpoch++;
    super.dispose();
  }
}

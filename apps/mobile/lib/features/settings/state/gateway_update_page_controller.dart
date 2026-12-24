import 'dart:async';
import '../../../models/gateway_namespace.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_update_controller.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export '../../../services/gateway_api.dart' show GatewayApi;

class GatewayUpdatePageController extends TargetController
    with WidgetsBindingObserver {
  GatewayUpdatePageController({
    required this.namespace,
    required this.api,
    required this.binding,
  });
  final GatewayNamespace namespace;
  final GatewayApi api;
  final WidgetsBinding binding;
  late final update = GatewayUpdateController(
    config: namespace.config,
    api: api,
  );
  bool _observing = false;
  void _changed() {
    if (active) notifyListeners();
  }

  @override
  void onStart() {
    _observing = true;
    binding.addObserver(this);
    update.addListener(_changed);
    unawaited(update.refresh());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (active) update.setActive(state == AppLifecycleState.resumed);
  }

  @override
  void dispose() {
    if (!active) return;
    if (_observing) {
      binding.removeObserver(this);
      update.removeListener(_changed);
      update.dispose();
    }
    super.dispose();
  }
}

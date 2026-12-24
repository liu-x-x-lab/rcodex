import 'dart:async';
import '../../../models/auth_config.dart';
import '../../../models/gateway_connection_qr.dart';
import '../../../models/gateway_namespace.dart';
import '../../../services/auth_service.dart';
import '../../../services/gateway_namespace_repository.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/gateway_namespace_repository.dart'
    show GatewayNamespaceRepository;
export '../../../services/local_storage_service.dart' show LocalStorageService;
export '../../../services/auth_service.dart' show AuthService;

class GatewayNamespaceAddController extends TargetController {
  GatewayNamespaceAddController({
    required this.namespaceRepository,
    required this.authService,
  });
  final GatewayNamespaceRepository namespaceRepository;
  final AuthService authService;
  bool submitting = false;
  String? errorMessage;
  Future<GatewayNamespace?> add({
    required String name,
    GatewayConnectionQrPayload? payload,
    Future<AuthConfig?> Function()? login,
  }) async {
    if (submitting || !active) return null;
    change(() {
      submitting = true;
      errorMessage = null;
    });
    try {
      final validated = await namespaceRepository.validateName(name);
      if (!active) return null;
      final config = payload == null
          ? await login!()
          : await authService.qrLogin(payload);
      if (!active || config == null) return null;
      return await namespaceRepository.addAndActivate(
        name: validated,
        config: config,
      );
    } catch (error) {
      change(
        () => errorMessage = error is GatewayNamespaceValidationException
            ? error.message
            : error.toString().replaceFirst('Exception: ', ''),
      );
      return null;
    } finally {
      change(() => submitting = false);
    }
  }
}

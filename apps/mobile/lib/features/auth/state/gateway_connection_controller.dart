import 'dart:async';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/gateway_namespace.dart';
import '../../../services/gateway_namespace_repository.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export '../../../services/gateway_namespace_repository.dart'
    show GatewayNamespaceRepository;
export '../../../services/local_storage_service.dart' show LocalStorageService;

class GatewayConnectionController extends TargetController {
  GatewayConnectionController({
    required this.namespace,
    required this.namespaceRepository,
    required this.onNamespaceChanged,
    required this.success,
    required this.failure,
  });
  final GatewayNamespace namespace;
  final GatewayNamespaceRepository namespaceRepository;
  late GatewayNamespace activeNamespace;
  List<GatewayNamespace> namespaces = const [];
  bool loadingNamespaces = true;
  String? deletingNamespaceId;
  String? savingNamespaceId;
  String? switchingNamespaceId;
  String? namespaceError;

  bool get actionsDisabled =>
      !active ||
      loadingNamespaces ||
      deletingNamespaceId != null ||
      savingNamespaceId != null ||
      switchingNamespaceId != null;

  final ValueChanged<GatewayNamespace?> onNamespaceChanged;
  final ValueChanged<String> success;
  final ValueChanged<String> failure;
  @override
  void onStart() {
    activeNamespace = namespace;
    reloadNamespaces();
  }

  bool _reloading = false;
  Future<void> reloadNamespaces() async {
    if (!active || _reloading) return;
    _reloading = true;
    change(() {
      loadingNamespaces = true;
      namespaceError = null;
    });
    try {
      final state = await namespaceRepository.load();
      if (!active) {
        return;
      }
      change(() {
        namespaces = state.namespaces;
        loadingNamespaces = false;
        if (state.active != null) {
          activeNamespace = state.active!;
        }
      });
    } catch (_) {
      change(() {
        loadingNamespaces = false;
        namespaceError = AppText.current('加载空间失败，请重试。');
      });
    } finally {
      _reloading = false;
    }
  }

  void applyActiveNamespace(
    GatewayNamespace namespace, {
    bool notifyParent = true,
  }) {
    if (!active) {
      return;
    }
    change(() {
      activeNamespace = namespace;
      namespaces = [
        for (final item in namespaces)
          if (item.id == namespace.id) namespace else item,
      ];
    });
    if (notifyParent) {
      onNamespaceChanged(namespace);
    }
  }

  Future<void> requestSwitch(GatewayNamespace namespace) async {
    if (namespace.id == activeNamespace.id || actionsDisabled) {
      return;
    }
    change(() {
      switchingNamespaceId = namespace.id;
      namespaceError = null;
    });
    try {
      final selected = await namespaceRepository.activate(namespace.id);
      if (active) {
        success(selected.name);
        applyActiveNamespace(selected);
      }
    } catch (_) {
      if (active) {
        change(() {
          namespaceError = AppText.current('切换空间失败，请重试。');
        });
      }
    } finally {
      if (active) {
        change(() => switchingNamespaceId = null);
      }
    }
  }

  Future<bool> requestDelete(GatewayNamespace namespace) async {
    if (actionsDisabled) {
      return false;
    }
    final deletingActive = namespace.id == activeNamespace.id;
    change(() {
      deletingNamespaceId = namespace.id;
      namespaceError = null;
    });
    try {
      final next = await namespaceRepository.remove(namespace.id);
      if (!active) {
        return false;
      }
      final state = await namespaceRepository.load();
      if (!active) {
        return false;
      }
      change(() {
        namespaces = state.namespaces;

        if (deletingActive && next != null) {
          activeNamespace = next;
        }
      });
      if (deletingActive) {
        onNamespaceChanged(next);
      }
      return true;
    } catch (error) {
      if (active) {
        change(() {
          namespaceError = error is GatewayNamespaceValidationException
              ? error.message
              : AppText.current('删除空间失败，请重试。');
        });
      }
      if (active) {
        failure(namespaceError!);
      }
      return false;
    } finally {
      if (active) {
        change(() {
          deletingNamespaceId = null;
        });
      }
    }
  }

  Future<GatewayNamespace> saveNamespace(
    String namespaceId,
    String name,
    AuthConfig config,
  ) async {
    if (actionsDisabled) {
      throw GatewayNamespaceValidationException(
        AppText.current('正在处理空间，请稍后重试。'),
      );
    }

    change(() {
      savingNamespaceId = namespaceId;
      namespaceError = null;
    });
    try {
      final updated = await namespaceRepository.update(
        namespaceId,
        name: name,
        config: config,
      );
      if (active) {
        if (namespaceId == activeNamespace.id) {
          applyActiveNamespace(updated);
        } else {
          // 保存其他空间只刷新对应卡片，不触发会话或当前连接的切换。
          change(() {
            namespaces = [
              for (final item in namespaces)
                if (item.id == namespaceId) updated else item,
            ];
          });
        }
      }
      return updated;
    } finally {
      if (active) {
        change(() => savingNamespaceId = null);
      }
    }
  }
}

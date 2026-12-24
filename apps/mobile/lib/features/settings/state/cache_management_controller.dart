import 'dart:async';
import '../../../models/app_cache_usage.dart';
import '../../../services/app_cache_management_service.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/app_cache_management_service.dart'
    show AppCacheManagement;

class CacheManagementController extends TargetController {
  CacheManagementController({required this.namespaceId, required this.cache});
  final String namespaceId;
  AppCacheUsage? usage;
  bool loading = true;
  bool clearing = false;
  bool loadFailed = false;
  final AppCacheManagement cache;
  @override
  void onStart() {
    loadUsage();
  }

  int _request = 0;
  Future<void> loadUsage() async {
    if (!active) return;
    final ticket = ++_request;
    change(() {
      loading = true;
      loadFailed = false;
    });
    try {
      final usage = await cache.loadUsage(namespaceId: namespaceId);
      if (!active || ticket != _request) {
        return;
      }
      change(() {
        this.usage = usage;
      });
    } catch (_) {
      if (active && ticket == _request) {
        change(() {
          loadFailed = true;
        });
      }
    } finally {
      if (active && ticket == _request) {
        change(() {
          loading = false;
        });
      }
    }
  }

  Future<bool> clear({required bool all}) async {
    if (!active || clearing) return false;
    _request++;
    change(() => clearing = true);
    try {
      if (all) {
        await cache.clearAll();
      } else {
        await cache.clearNamespace(namespaceId);
      }
      return true;
    } catch (_) {
      return false;
    } finally {
      await loadUsage();
      change(() => clearing = false);
    }
  }
}

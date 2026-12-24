import '../../models/remote_session.dart';
import '../../models/runtime_model_catalog.dart';

class CachedSessionListSnapshot {
  const CachedSessionListSnapshot({
    required this.sessions,
    this.selectedSessionId,
    this.lastInteractionAt,
  });

  final List<RemoteSessionModel> sessions;
  final String? selectedSessionId;
  final DateTime? lastInteractionAt;
}

class CachedRuntimeModelCatalog {
  const CachedRuntimeModelCatalog({
    required this.catalog,
    required this.cachedAt,
  });

  final RuntimeModelCatalogModel catalog;
  final DateTime? cachedAt;
}

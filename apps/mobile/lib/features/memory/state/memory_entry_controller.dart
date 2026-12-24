import '../../../services/gateway_api.dart';
import '../../../models/auth_config.dart';
import '../../../models/memory_center.dart';

typedef MemoryApi = GatewayApi;

class MemoryEntryController {
  const MemoryEntryController(this.api, this.config);
  final MemoryApi api;
  final AuthConfig config;
  Future<OpenVikingComponentSnapshotModel> probe() =>
      api.fetchOpenVikingComponent(config);
  Future<OpenVikingTestResultModel> test() =>
      api.testOpenVikingConnection(config);
  Future<MemoryEntryContentModel> load(String id) =>
      api.fetchMemoryEntryContent(config, id, level: 'full');
  Future<MemoryEntrySummaryModel> save(
    MemoryEntrySummaryModel entry,
    String title,
    String content,
  ) => api.updateMemoryEntry(
    config,
    entry.id,
    version: entry.version,
    title: title,
    content: content,
  );
  Future<MemoryEntrySummaryModel> create({
    required String title,
    required String content,
    required String scope,
    required String kind,
    String? projectId,
    required bool pinned,
  }) => api.createMemoryEntry(
    config,
    title: title,
    content: content,
    scope: scope,
    kind: kind,
    projectId: scope == 'project' ? projectId : null,
    pinned: pinned,
  );
}

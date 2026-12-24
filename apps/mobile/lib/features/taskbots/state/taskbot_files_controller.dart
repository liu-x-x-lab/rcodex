import 'dart:async';
import '../../../models/auth_config.dart';
import '../../../models/taskbot_worklog.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/gateway_api.dart' show GatewayApi, UploadDirectory;

class TaskBotFilesController extends TargetController {
  TaskBotFilesController({
    required this.config,
    required this.gatewayApi,
    required this.initialScope,
    required this.targetId,
    this.locate,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final TaskBotFileScope initialScope;
  final String targetId;
  final List<TaskBotFileEntryModel> Function(
    List<TaskBotFileEntryModel>,
    String?,
  )?
  locate;
  late TaskBotFileScope scope = initialScope;
  final Map<TaskBotFileScope, String> _pathByScope = {};
  int _loadVersion = 0;
  List<TaskBotFileEntryModel> entries = const [];
  bool loading = true;
  String? error;
  TaskBotDirectoryListingModel? listing;
  @override
  void onStart() {
    loadDirectory('');
  }

  String get currentPath => _pathByScope[scope] ?? '';

  Future<void> loadDirectory(String path, {String? highlight}) async {
    if (!active) return;
    final version = ++_loadVersion;
    change(() {
      if (listing?.scope != scope || path != currentPath) {
        listing = null;
        entries = const [];
      }
      loading = true;
      error = null;
      _pathByScope[scope] = path;
    });
    try {
      final listing = await gatewayApi.fetchTaskBotWorkspaceFiles(
        config,
        targetId,
        scope: scope,
        path: path,
      );
      if (!active || version != _loadVersion) return;
      change(() {
        this.listing = listing;
        entries = locate?.call(listing.entries, highlight) ?? listing.entries;
        _pathByScope[scope] = listing.path;
        loading = false;
      });
    } catch (error) {
      if (!active || version != _loadVersion) return;
      change(() {
        this.error = error.toString().replaceFirst('Exception: ', '');
        loading = false;
      });
    }
  }

  void switchScope(TaskBotFileScope nextScope) {
    if (!active || scope == nextScope) return;
    change(() => scope = nextScope);
    unawaited(loadDirectory(_pathByScope[nextScope] ?? ''));
  }
}

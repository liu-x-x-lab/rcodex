import 'dart:async';
import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/gateway_api.dart' show GatewayApi, UploadDirectory;

class BotGroupFilesController extends TargetController {
  BotGroupFilesController({
    required this.config,
    required this.gatewayApi,
    required this.initialScope,
    required this.targetId,
    this.locate,
    this.fetchListing,
  });
  // Gateway 的目录查询是扩展方法，允许注入同一目标的异步读取器。
  final Future<BotGroupDirectoryListingModel> Function(
    BotGroupFileScope scope,
    String path,
  )?
  fetchListing;
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final BotGroupFileScope initialScope;
  final String targetId;
  final List<BotGroupFileEntryModel> Function(
    List<BotGroupFileEntryModel>,
    String?,
  )?
  locate;
  late BotGroupFileScope scope = initialScope;
  final Map<BotGroupFileScope, String> _pathByScope = {};
  int _loadVersion = 0;
  List<BotGroupFileEntryModel> entries = const [];
  bool loading = true;
  String? error;
  BotGroupDirectoryListingModel? listing;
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
      final listing =
          await (fetchListing?.call(scope, path) ??
              gatewayApi.fetchBotGroupFiles(
                config,
                targetId,
                scope: scope,
                path: path,
              ));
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

  void switchScope(BotGroupFileScope nextScope) {
    if (!active || scope == nextScope) return;
    change(() {
      scope = nextScope;
    });
    unawaited(loadDirectory(_pathByScope[nextScope] ?? ''));
  }
}

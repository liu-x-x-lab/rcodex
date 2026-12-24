import '../../../models/auth_config.dart';
import '../../../models/directory_entry.dart';
import '../../../models/workspace_roots.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
import '../../../constants/default_paths.dart';

class DirectoryPickerController extends TargetController {
  DirectoryPickerController({
    required this.config,
    required this.gatewayApi,
    required this.initialPath,
    required this.allowedRoots,
    required this.defaultRoot,
    required this.allowAddingRoots,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final String initialPath;
  final List<String> allowedRoots;
  final String defaultRoot;
  final bool allowAddingRoots;
  final TextEditingController pathController = TextEditingController();
  late WorkspaceRootsModel roots;
  late String currentPath;
  String? parentPath;
  bool loading = false;
  bool submitting = false;
  bool listed = false;
  bool withinRoots = false;
  bool truncated = false;
  String? errorMessage;
  List<DirectoryEntryModel> entries = const [];

  bool get busy => loading || submitting;

  @override
  void onStart() {
    roots = WorkspaceRootsModel.fromRoots(allowedRoots);
    currentPath = initialPath.trim().isNotEmpty
        ? WorkspaceRootsModel.workspaceInputPath(initialPath)
        : defaultRoot.trim().isNotEmpty
        ? defaultRoot
        : defaultWorkspacePath;
    loadDirectory(currentPath);
  }

  @override
  void dispose() {
    if (!active) return;
    pathController.dispose();
    super.dispose();
  }

  Future<void> loadDirectory(String path) async {
    if (!active || busy) return;
    change(() {
      loading = true;
      listed = false;
      parentPath = null;
      entries = const [];
      truncated = false;
      errorMessage = null;
      pathController.text = path;
    });
    try {
      final result = await gatewayApi.listDirectory(
        config,
        path,
        directoriesOnly: true,
        allowOutsideRoots: allowAddingRoots,
      );
      if (!active) return;
      change(() {
        listed = true;
        currentPath = result.path;
        parentPath = result.parentPath;
        entries = result.entries;
        truncated = result.truncated;
        // 新网关按真实路径判断；旧网关没有此字段时才使用本地根快照。
        withinRoots =
            result.isWithinAllowedRoots ?? roots.coversPath(result.path);
        pathController.text = result.path;
        loading = false;
      });
    } catch (error) {
      if (!active) return;
      change(() {
        errorMessage = error.toString().replaceFirst('Exception: ', '');
        loading = false;
      });
    }
  }

  void openEnteredPath() {
    final text = pathController.text;
    loadDirectory(
      text.trim().isEmpty
          ? currentPath
          : WorkspaceRootsModel.workspaceInputPath(text),
    );
  }

  Future<String?> confirm() async {
    if (!active || busy || !listed || pathController.text != currentPath) {
      return null;
    }
    if (withinRoots) return currentPath;
    if (!allowAddingRoots) return null;
    change(() {
      submitting = true;
      errorMessage = null;
    });
    try {
      final result = await gatewayApi.addWorkspaceRoot(config, currentPath);
      if (!active) return null;
      change(() {
        roots = result.roots;
        withinRoots = true;
        currentPath = result.path;
        pathController.text = result.path;
        submitting = false;
      });
      return result.path;
    } catch (error) {
      if (!active) return null;
      change(() {
        errorMessage = error.toString().replaceFirst('Exception: ', '');
        submitting = false;
      });
      return null;
    }
  }
}

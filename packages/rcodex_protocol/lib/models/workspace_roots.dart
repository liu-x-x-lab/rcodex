import 'package:path/path.dart' as p;

import '../constants/default_paths.dart';

class WorkspaceRootsModel {
  const WorkspaceRootsModel({required this.roots, required this.defaultRoot});

  final List<String> roots;
  final String defaultRoot;

  bool coversPath(String path) =>
      roots.any((root) => rootCoversPath(root, path));

  // Gateway 和手机可能运行在不同系统，按远端根目录格式比较目录段。
  static bool rootCoversPath(String root, String path) {
    final windows = _isWindowsPath(root);
    if (windows != _isWindowsPath(path)) return false;
    final style = windows ? p.windows : p.posix;
    if (windows) {
      root = root.replaceAll('/', '\\');
      path = path.replaceAll('/', '\\');
    }
    if (!style.isAbsolute(root) ||
        !style.isAbsolute(path) ||
        style.isRootRelative(path)) {
      return false;
    }
    // 含上级跳转的路径可能穿过符号链接，只信任网关给出的真实路径。
    if (style.split(path).contains('..') || style.split(root).contains('..')) {
      return false;
    }
    return style.equals(root, path) || style.isWithin(root, path);
  }

  static bool _isWindowsPath(String path) =>
      path.startsWith('//') ||
      (p.windows.isAbsolute(path) && !p.windows.isRootRelative(path));

  // 保留绝对路径尾部属于目录名的空格；兼容旧网关带前后填充的路径。
  static String workspaceInputPath(String value) =>
      value.trimLeft() == value ? value : value.trim();

  factory WorkspaceRootsModel.fromJson(Map<String, dynamic> json) {
    final roots = ((json['roots'] as List?) ?? const [])
        .whereType<String>()
        .map(workspaceInputPath)
        .where((item) => item.trim().isNotEmpty)
        .toList(growable: false);
    final rawDefaultRoot = workspaceInputPath(
      json['defaultRoot'] as String? ?? '',
    );
    final defaultRoot = rawDefaultRoot.trim().isNotEmpty
        ? rawDefaultRoot
        : roots.isNotEmpty
        ? roots.first
        : defaultWorkspacePath;

    return WorkspaceRootsModel(roots: roots, defaultRoot: defaultRoot);
  }

  factory WorkspaceRootsModel.fallback() {
    return const WorkspaceRootsModel(
      roots: [defaultWorkspacePath],
      defaultRoot: defaultWorkspacePath,
    );
  }

  factory WorkspaceRootsModel.fromRoots(List<String> roots) {
    return WorkspaceRootsModel.fromJson({'roots': roots});
  }
}

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/session_change.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
import 'package:path/path.dart' as p;

class SessionFileDiffController extends TargetController {
  SessionFileDiffController({
    required this.config,
    required this.gatewayApi,
    required this.sessionId,
    required this.workspacePath,
    required this.file,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final String sessionId;
  final String workspacePath;
  final SessionChangedFileModel file;
  bool loadingDiff = false;
  bool loadingCode = false;
  String? diffError;
  String? codeError;
  String diff = '';
  String? code;
  int? nextCursor;
  bool diffLoaded = false;
  bool _codeRequested = false;
  int tab = 0;
  void selectTab(int next) {
    if (!active || next == tab) return;
    change(() => tab = next);
    if (next == 1 && !_codeRequested) loadCode();
  }

  @override
  void onStart() {
    if (!file.hasLargeDiff) loadDiff();
  }

  String relativePath() {
    // Agent 可能回传主机绝对路径；按主机路径风格转换，不能按手机 OS 处理。
    final pathContext = p.Context(
      style: RegExp(r'^[A-Za-z]:[\\/]|^\\\\').hasMatch(workspacePath)
          ? p.Style.windows
          : p.Style.posix,
    );
    final path = pathContext.isAbsolute(file.path)
        ? pathContext.relative(file.path, from: workspacePath)
        : pathContext.normalize(file.path);
    if (path == '..' ||
        path.startsWith('../') ||
        path.startsWith('..\\') ||
        pathContext.isAbsolute(path)) {
      throw Exception(AppText.current('文件不在当前工作区内'));
    }
    return path.replaceAll('\\', '/');
  }

  Future<void> loadCode() async {
    if (!active || loadingCode) return;
    change(() {
      _codeRequested = true;
      loadingCode = true;
      codeError = null;
    });
    try {
      final document = await gatewayApi.fetchSessionTextFile(
        config,
        sessionId: sessionId,
        path: relativePath(),
      );
      if (active) change(() => code = document.markdown);
    } catch (error) {
      if (active) change(() => codeError = errorText(error));
    } finally {
      if (active) change(() => loadingCode = false);
    }
  }

  Future<void> loadDiff({int cursor = 0}) async {
    if (!active || loadingDiff) return;
    change(() {
      loadingDiff = true;
      diffError = null;
    });
    try {
      final chunk = await gatewayApi.fetchSessionFileDiff(
        config,
        sessionId,
        path: file.path,
        cursor: cursor,
      );
      if (!active) return;
      change(() {
        diffLoaded = true;
        diff = cursor == 0 || diff.isEmpty
            ? chunk.diff
            : '$diff\n${chunk.diff}';
        // 无进展的游标不能无限重试同一段内容。
        nextCursor = chunk.nextCursor != null && chunk.nextCursor! > cursor
            ? chunk.nextCursor
            : null;
      });
    } catch (error) {
      if (active) change(() => diffError = errorText(error));
    } finally {
      if (active) change(() => loadingDiff = false);
    }
  }

  String errorText(Object error) =>
      error.toString().replaceFirst('Exception: ', '');
}

import 'dart:io';

/// 源码契约同时检查页面、控制器以及各自的 part，避免拆分后漏检。
String _library(String path) {
  final file = File(path);
  final source = file.readAsStringSync();
  return [
    source,
    for (final part in RegExp(
      r"^part '([^']+)';",
      multiLine: true,
    ).allMatches(source))
      File.fromUri(file.absolute.uri.resolve(part[1]!)).readAsStringSync(),
  ].join('\n');
}

String sessionsSourceCode() => [
  _library('lib/features/sessions/state/sessions_shell_controller.dart'),
  _library('lib/screens/sessions_screen.dart'),
].join('\n');

String sessionDetailSourceCode() => [
  _library('lib/features/session_detail/state/session_detail_coordinator.dart'),
  _library('lib/screens/session_detail_screen.dart'),
].join('\n');

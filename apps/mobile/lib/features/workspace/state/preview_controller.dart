import '../../shared/state/target_controller.dart';

/// 同一份内容只允许一次下载，切换文件后旧回执随原控制器失效。
abstract class PreviewController extends TargetController {
  bool showSource = false;
  bool downloading = false;
  void toggleSource() => change(() => showSource = !showSource);
  void sourceOnly() => change(() => showSource = true);
  Future<void> download(Future<void> Function() action) async {
    if (!active || downloading) return;
    change(() => downloading = true);
    try {
      await action();
    } finally {
      change(() => downloading = false);
    }
  }
}

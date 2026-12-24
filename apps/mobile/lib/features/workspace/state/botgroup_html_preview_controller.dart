import 'preview_controller.dart';

class BotGroupHtmlPreviewController extends PreviewController {
  BotGroupHtmlPreviewController({required this.staticSandbox});
  bool isLoading = true, failed = false;
  bool staticSandbox;
  int progress = 0;
  int _revision = 0;
  int startPage() {
    change(() {
      _revision++;
      failed = false;
      isLoading = true;
      progress = 0;
    });
    return _revision;
  }

  bool accepts(int revision) => active && revision == _revision;
  void updateProgress(int revision, int value) {
    if (accepts(revision) && isLoading && progress != value) {
      change(() => progress = value);
    }
  }

  void finish(int revision, {bool error = false}) {
    if (!accepts(revision) || !isLoading) return;
    change(() {
      failed = error;
      isLoading = false;
      if (!error) progress = 100;
    });
  }
}

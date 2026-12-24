import 'package:flutter/widgets.dart';
import 'preview_controller.dart';

enum SvgCanvasTone { adaptive, light, dark }

class SvgPreviewController extends PreviewController {
  SvgPreviewController();
  final transformController = TransformationController();
  @override
  void dispose() {
    if (!active) return;
    transformController.dispose();
    super.dispose();
  }

  SvgCanvasTone canvasTone = SvgCanvasTone.adaptive;
  void cycleCanvasTone() {
    change(() {
      canvasTone = switch (canvasTone) {
        SvgCanvasTone.adaptive => SvgCanvasTone.light,
        SvgCanvasTone.light => SvgCanvasTone.dark,
        SvgCanvasTone.dark => SvgCanvasTone.adaptive,
      };
    });
  }
}

import 'package:flutter/widgets.dart';
import 'preview_controller.dart';

class MermaidPreviewController extends PreviewController {
  MermaidPreviewController();
  final transformController = TransformationController();
  @override
  void dispose() {
    if (!active) return;
    transformController.dispose();
    super.dispose();
  }
}

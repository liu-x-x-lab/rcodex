export '../../../services/gateway_api.dart' show GatewayApi;
import 'preview_controller.dart';

class WorkspaceTextFileViewerController extends PreviewController {
  WorkspaceTextFileViewerController({required this.initialSource});
  final bool initialSource;
  @override
  void onStart() {
    showSource = initialSource;
  }
}

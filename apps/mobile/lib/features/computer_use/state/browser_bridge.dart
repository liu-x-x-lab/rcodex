import '../../../models/gateway_event.dart';
import '../data/browser_api.dart';
import 'browser_controller.dart';

class BrowserBridge {
  BrowserController? current;
  void receive(GatewayEvent event) {
    if (event.type == 'computer-use-updated') current?.push(event.payload);
  }

  Future<void> approve(
    String session,
    String approval,
    String? item,
    String decision,
  ) async {
    final owner = current;
    if (owner == null ||
        item == null ||
        owner.busy ||
        owner.paused ||
        owner.disposed) {
      throw const BrowserFailure();
    }
    if (decision == 'rejected') {
      await owner.api.resolveHumanInputApproval(session, approval, decision);
      return;
    }
    if (decision != 'approved') throw const BrowserFailure();
    await owner.approve(session, approval, checkedId(item));
  }
}

import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/gateway_qr_scan_controller.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/platform_qr_scanner_tools.dart';

class _Gallery extends PlatformQrScannerTools {
  final image = Completer<String?>();
  int calls = 0;
  @override
  Future<String?> pickAndScanImage() {
    calls++;
    return image.future;
  }
}

void main() {
  testWidgets('相册识码期间忽略相机回调与连点，取消后仅成功一次', (tester) async {
    final gallery = _Gallery();
    var accepted = 0;
    final c = GatewayQrScanController(
      tools: gallery,
      now: DateTime.now,
      complete: (_) => accepted++,
      binding: tester.binding,
    )..start();
    addTearDown(c.dispose);
    const code =
        'rcodex-gateway://login?baseUrl=https%3A%2F%2Fexample.org&pairingToken=test';
    final pending = c.pickFromGallery();
    await tester.pump();
    await c.pickFromGallery();
    await c.handleRawCode(code);
    expect(accepted, 0);
    expect(gallery.calls, 1);
    gallery.image.complete(null);
    await pending;
    expect(c.pickingGallery, isFalse);
    await c.handleRawCode(code);
    await c.handleRawCode(code);
    expect(accepted, 1);
  });
}

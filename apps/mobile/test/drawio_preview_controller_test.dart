import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/drawio_preview_controller.dart';

void main() {
  test('重复加载仅采用最新画布，导出不能重入且失败后解锁', () async {
    final requests = <Completer<String>>[];
    final c = DrawioPreviewController(
      title: 'a',
      pathLabel: 'a.drawio',
      diagramContent: '<mxfile/>',
      gatewayConfig: null,
      gatewayApi: const GatewayApi(),
      bundleFetcher: () {
        final r = Completer<String>();
        requests.add(r);
        return r.future;
      },
      customView: true,
    );
    addTearDown(c.dispose);
    final old = c.loadBundleAndInit(dark: false);
    final latest = c.loadBundleAndInit(dark: true);
    requests.last.complete('latest');
    await latest;
    requests.first.completeError(Exception('late'));
    await old;
    expect(c.bundleHtml, 'latest');
    expect(c.errorMessage, isNull);
    final pending = Completer<void>();
    final first = c.handleDownload(() => pending.future);
    await c.handleDownload(() async => fail('重复导出'));
    pending.completeError(Exception('failed'));
    await expectLater(first, throwsException);
    expect(c.downloading, isFalse);
  });
}

import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/external_link_access.dart';
import 'package:remote_vibecoding_mobile/models/markdown_external_link.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_external_link_chip.dart';

class _DelayedCache extends ExternalFaviconCacheService {
  final pending = Completer<Uint8List?>();
  int calls = 0;

  @override
  Future<Uint8List?> loadFaviconBytes(Uri uri) {
    calls++;
    return pending.future;
  }
}

void main() {
  testWidgets('相同外链切换作用域，旧缓存的迟到图标不覆盖新结果', (tester) async {
    final oldCache = _DelayedCache();
    final newCache = _DelayedCache();
    final uri = Uri.parse('https://example.org/');
    final chip = MarkdownExternalLinkChip(
      label: 'example',
      link: MarkdownExternalLinkModel(
        uri: uri,
        host: uri.host,
        tone: 0,
        faviconUri: uri.resolve('favicon.ico'),
      ),
      onTap: () {},
    );
    Widget page(_DelayedCache cache) => MaterialApp(
      home: AppScope(
        dependencies: AppDependencies(externalFaviconCache: cache),
        child: Center(child: chip),
      ),
    );
    await tester.pumpWidget(page(oldCache));
    await tester.pumpWidget(page(newCache));
    await tester.pumpWidget(page(newCache));
    expect(oldCache.calls, 1);
    expect(newCache.calls, 1);
    newCache.pending.complete(null);
    await tester.pump();
    oldCache.pending.complete(Uint8List.fromList([1, 2, 3]));
    await tester.pump();
    expect(find.byType(Image), findsNothing);
    expect(find.byIcon(Icons.public_rounded), findsOneWidget);
  });
}

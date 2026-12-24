import 'dart:io';
import 'package:remote_vibecoding_mobile/services/attachment_file_cache_service.dart';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/app_cache_management_service.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  late Directory root;
  late GeneratedImageCacheService imageCache;
  late AttachmentFileCacheService files;
  AttachmentFileCacheKey key(String ns) => AttachmentFileCacheKey(
    namespaceId: ns,
    scope: AttachmentCacheScope.taskbot,
    targetId: 'bot',
    attachmentId: 'a',
  );

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    root = await Directory.systemTemp.createTemp('rcodex-app-cache-test-');
    files = AttachmentFileCacheService(rootDirectoryProvider: () async => root);
    imageCache = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
    );
  });

  tearDown(() async {
    if (await root.exists()) {
      await root.delete(recursive: true);
    }
  });

  test('聚合全局与当前空间缓存并只清理指定空间', () async {
    final clearedAt = DateTime.utc(2026, 7, 28, 8, 30);
    final service = AppCacheManagementService(
      attachmentCache: files,
      imageCache: imageCache,
      clock: () => clearedAt,
    );
    await _putImage(imageCache, 'space-a', [1, 2, 3]);
    await _putImage(imageCache, 'space-b', [4, 5, 6, 7]);

    await files.putBytes(key('space-a'), [1, 2]);
    await files.putBytes(key('space-b'), [3]);
    final before = await service.loadUsage(namespaceId: 'space-a');
    expect(before.attachmentBytes, 3);
    expect(before.attachmentFileCount, 2);
    expect(before.currentNamespaceAttachmentFileCount, 1);
    expect(before.currentNamespaceAttachmentBytes, 2);
    expect(before.currentNamespaceBytes, before.currentNamespaceImageBytes + 2);
    expect(
      before.totalBytes,
      before.imageBytes + before.avatarBytes + before.faviconBytes + 3,
    );
    expect(
      before.totalFileCount,
      before.imageFileCount +
          before.avatarFileCount +
          before.faviconFileCount +
          2,
    );
    expect(before.imageFileCount, 2);
    expect(before.currentNamespaceImageFileCount, 1);
    expect(before.lastClearedAt, isNull);

    await service.clearNamespace('space-a');

    final after = await service.loadUsage(namespaceId: 'space-a');
    expect(after.currentNamespaceBytes, 0);
    expect(after.attachmentBytes, 1);
    expect(after.currentNamespaceAttachmentFileCount, 0);
    expect(after.imageFileCount, 1);
    expect(after.lastClearedAt, clearedAt);
  });

  test('清理全部缓存不影响 SharedPreferences 中的账号设置', () async {
    SharedPreferences.setMockInitialValues({'gateway_token': 'keep-me'});
    final service = AppCacheManagementService(
      attachmentCache: files,
      imageCache: imageCache,
    );
    await _putImage(imageCache, 'space-a', [8, 9]);

    await files.putBytes(key('space-a'), [8, 9]);
    await service.clearAll();
    expect((await files.getUsage()).fileCount, 0);

    final usage = await service.loadUsage(namespaceId: 'space-a');
    final preferences = await SharedPreferences.getInstance();
    expect(usage.totalBytes, 0);
    expect(preferences.getString('gateway_token'), 'keep-me');
  });
}

Future<void> _putImage(
  GeneratedImageCacheService service,
  String namespaceId,
  List<int> bytes,
) async {
  await service.putBytes(
    namespaceId: namespaceId,
    sessionId: 'session',
    sha256Value: sha256.convert(bytes).toString(),
    mimeType: 'image/png',
    bytes: bytes,
  );
}

import 'dart:async';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/attachment_file_cache_service.dart';

AttachmentFileCacheKey key(
  String id, {
  String ns = 'alpha',
  String target = 'bot',
  AttachmentCacheScope scope = AttachmentCacheScope.botgroup,
  int? size,
}) => AttachmentFileCacheKey(
  namespaceId: ns,
  scope: scope,
  targetId: target,
  attachmentId: id,
  expectedSize: size,
);

void main() {
  late Directory root;
  late DateTime now;
  late AttachmentFileCacheService cache;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('attachment-lru');
    now = DateTime.utc(2026, 1, 1);
    cache = AttachmentFileCacheService(
      rootDirectoryProvider: () async => root,
      clock: () => now,
    );
  });
  tearDown(() => root.delete(recursive: true));
  test('按空间、域、目标和附件隔离，路径不包含原始标识，覆盖不留临时文件', () async {
    final a = key('../../secret');
    final file = (await cache.putBytes(a, [1]))!;
    expect(file.path, startsWith('${root.path}/attachment-files-v1/'));
    expect(file.path, isNot(contains('secret')));
    for (final other in [
      key('other'),
      key(a.attachmentId, ns: 'beta'),
      key(a.attachmentId, target: 'other'),
      key(a.attachmentId, scope: AttachmentCacheScope.taskbot),
    ]) {
      expect(await cache.find(other), isNull);
    }
    final source = await File('${root.path}/input').writeAsBytes([2, 3]);
    await cache.putFile(a, source);
    expect(await file.readAsBytes(), [2, 3]);
    expect(await source.exists(), isTrue);
    expect(
      await root
          .list(recursive: true)
          .where((e) => e.path.endsWith('.tmp'))
          .isEmpty,
      isTrue,
    );
    expect(await cache.getUsage(namespaceId: 'alpha'), (
      bytes: 2,
      fileCount: 1,
    ));
  });
  test('配额和有效期，空文件、截断、超限降级', () async {
    expect(cache.maxBytes, 256 * 1024 * 1024);
    expect(cache.maxFiles, 512);
    expect(cache.maxSingleFileBytes, 32 * 1024 * 1024);
    expect(cache.maxAge, const Duration(days: 30));
    final a = key('a', size: 2);
    final large = File('${root.path}/large');
    final handle = await large.open(mode: FileMode.write);
    await handle.truncate(cache.maxSingleFileBytes + 1);
    await handle.close();
    expect(await cache.putFile(key('huge'), large), isNull);
    expect(await cache.putBytes(a, []), isNull);
    for (final bad in [
      <int>[],
      [1],
    ]) {
      final file = (await cache.putBytes(a, [1, 2]))!;
      await file.writeAsBytes(bad);
      expect(await cache.find(a), isNull);
      expect(await file.exists(), isFalse);
    }
    await cache.putBytes(a, [1, 2]);
    now = now.add(const Duration(days: 29));
    expect(await cache.find(a), isNotNull);
    now = now.add(const Duration(days: 30));
    expect(await cache.find(a), isNull);
  });
  test('容量与文件数超限均淘汰最久未访问文件', () async {
    for (final byCount in [true, false]) {
      final store = AttachmentFileCacheService(
        rootDirectoryProvider: () async => root,
        clock: () => now,
        maxFiles: byCount ? 2 : 10,
        maxBytes: byCount ? 100 : 4,
      );
      await store.putBytes(key('a'), [1, 2]);
      now = now.add(const Duration(seconds: 2));
      await store.putBytes(key('b'), [3, 4]);
      now = now.add(const Duration(seconds: 2));
      await store.find(key('a'));
      now = now.add(const Duration(seconds: 2));
      await store.putBytes(key('c'), [5, 6]);
      expect(await store.find(key('b')), isNull);
      expect(await store.getUsage(), (bytes: 4, fileCount: 2));
      await store.clearAll();
    }
  });
  test('清理与在途写入互斥，旧代次不得复活，新一代仍可写', () async {
    for (final all in [true, false]) {
      final entered = Completer<void>(), resume = Completer<void>();
      final store = AttachmentFileCacheService(
        rootDirectoryProvider: () async {
          if (!entered.isCompleted) {
            entered.complete();
            await resume.future;
          }
          return root;
        },
      );
      final epoch = store.generation;
      final a = key('a');
      final pending = store.putBytes(a, [1]);
      await entered.future;
      final clear = all ? store.clearAll() : store.clearNamespace('alpha');
      resume.complete();
      expect(await pending, isNull);
      await clear;
      expect(await store.putBytes(a, [2], expectedGeneration: epoch), isNull);
      expect(await store.find(a), isNull);
      await store.putBytes(a, [3]);
      expect(await store.find(a), isNotNull);
    }
  });
}

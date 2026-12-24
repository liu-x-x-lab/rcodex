import 'package:flutter/foundation.dart';
import 'package:remote_vibecoding_mobile/services/session_file_save_service.dart';
import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/services/attachment_file_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/attachment_write_through_service.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_loader.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_file_actions.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_file_actions.dart';
import 'package:remote_vibecoding_mobile/widgets/session_file_download_dialog.dart';

const config = AuthConfig(
  baseUrl: 'https://gateway.example',
  username: 'u',
  token: 'test',
);
const target = 'id', ns = 'space';
const image = SessionAttachmentModel(
  id: 'img',
  originalName: 'image.png',
  size: 3,
  kind: 'image',
  mimeType: 'image/png',
  relativePath: '.rcodex/attachments/id/image.png',
  absolutePath: '',
);
const doc = SessionAttachmentModel(
  id: 'doc',
  originalName: 'file.pdf',
  size: 3,
  kind: 'file',
  mimeType: 'application/pdf',
  relativePath: '.rcodex/attachments/id/file.pdf',
  absolutePath: '',
);

AttachmentFileCacheKey key(AttachmentCacheScope scope) =>
    AttachmentFileCacheKey.forMessage(
      config: config,
      scope: scope,
      targetId: target,
      namespaceId: ns,
      attachment: doc,
    )!;

void main() {
  late Directory root;
  late GeneratedImageCacheService images;
  late AttachmentFileCacheService files;
  late PendingSessionAttachmentModel pending;
  late AttachmentWriteThroughService writer;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('attachment-writer');
    images = GeneratedImageCacheService(
      rootDirectoryProvider: () async => root,
    );
    files = AttachmentFileCacheService(rootDirectoryProvider: () async => root);
    writer = AttachmentWriteThroughService(
      imageCache: images,
      fileCache: files,
    );
    final file = await File('${root.path}/input').writeAsBytes([1, 2, 3]);
    pending = PendingSessionAttachmentModel(
      name: 'input',
      path: file.path,
      size: 3,
    );
  });
  tearDown(() => root.delete(recursive: true));

  Future<List<SessionAttachmentModel>> upload(
    AttachmentCacheScope scope, {
    List<PendingSessionAttachmentModel>? local,
    List<SessionAttachmentModel> remote = const [image, doc],
  }) => writer.upload(
    config: config,
    scope: scope,
    targetId: target,
    pending: local ?? [pending, pending],
    namespaceId: ns,
    send: () async => remote,
  );

  test('iOS 导出沿用原名，取消后仅清理导出副本', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final source = await File('${root.path}/hash.bin').writeAsBytes([1, 2, 3]);
    late File copy;
    final saver = SessionFileSaveService(
      nativeInvoker: (_, args) async {
        copy = File(args['path']! as String);
        expect(copy.uri.pathSegments.last, '文档.pdf');
        expect(await copy.readAsBytes(), [1, 2, 3]);
        return false;
      },
    );
    expect(await saver.saveAttachment('../文档.pdf', source), isFalse);
    expect(await copy.exists(), isFalse);
    expect(await source.exists(), isTrue);
  });

  test('三端上传返回前写完磁盘与来源索引，首显无 GET，可变图片仍校验', () async {
    var requests = 0;
    await http.runWithClient(
      () async {
        for (final scope in AttachmentCacheScope.values) {
          expect(await upload(scope), [image, doc]);
          final source = switch (scope) {
            AttachmentCacheScope.session =>
              ChatImageSourceModel.fromSessionAttachment(
                config: config,
                sessionId: target,
                namespaceId: ns,
                attachment: image,
              ),
            AttachmentCacheScope.botgroup => buildBotGroupAttachmentImageSource(
              config: config,
              groupId: target,
              namespaceId: ns,
              attachment: image,
            ),
            AttachmentCacheScope.taskbot => buildTaskBotAttachmentImageSource(
              config: config,
              botId: target,
              namespaceId: ns,
              attachment: image,
            ),
          };
          expect(source.revalidateWithEtag, isFalse);
          final loaded = await resolveChatImage(source, images);
          expect(loaded?.provider, isA<FileImage>());
          expect(await (loaded!.provider as FileImage).file.readAsBytes(), [
            1,
            2,
            3,
          ]);
        }
        await Future<void>.delayed(Duration.zero);
        expect(requests, 0);
        expect(
          ChatImageSourceModel.fromSource(
            config: config,
            sessionId: target,
            source: 'src/image.png',
          ).revalidateWithEtag,
          isTrue,
        );
      },
      () => MockClient((_) async {
        requests++;
        return http.Response('', 404);
      }),
    );
  });

  test('长度不一致不配对；读盘失败仍上传成功，后续项目可命中', () async {
    const scope = AttachmentCacheScope.session;
    await upload(scope, local: [pending]);
    expect(await files.find(key(scope)), isNull);
    expect((await images.getUsage()).fileCount, 0);
    final absent = PendingSessionAttachmentModel(
      name: 'missing',
      path: '${root.path}/missing',
      size: 3,
    );
    expect(await upload(scope, local: [absent, pending]), [image, doc]);
    expect(await files.find(key(scope)), isNotNull);
    expect((await images.getUsage()).fileCount, 0);
    await expectLater(
      writer.upload(
        config: config,
        scope: scope,
        targetId: target,
        pending: [pending],
        send: () async => throw StateError('upload'),
      ),
      throwsStateError,
    );
  });

  test('上传回包前清理不复活附件和图片', () async {
    final result = Completer<List<SessionAttachmentModel>>();
    final send = writer.upload(
      config: config,
      scope: AttachmentCacheScope.session,
      targetId: target,
      namespaceId: ns,
      pending: [pending, pending],
      send: () => result.future,
    );
    await Future.wait([images.clearAll(), files.clearAll()]);
    result.complete([image, doc]);
    expect(await send, [image, doc]);
    expect((await files.getUsage()).fileCount, 0);
    expect((await images.getUsage()).fileCount, 0);
  });

  testWidgets('三端已发文件首点零下载，收到的附件只下载一次，目录文件始终回源', (t) async {
    await t.pumpWidget(
      AppScope(
        dependencies: AppDependencies(attachmentFileCache: files),
        child: const MaterialApp(home: Scaffold(body: Text('入口'))),
      ),
    );
    final context = t.element(find.text('入口'));
    var requests = 0, saves = 0, dialogs = 0;
    final temporary = <File>[];
    Future<void> export(
      AttachmentFileCacheKey? cacheKey, {
      bool clear = false,
    }) async {
      var done = false;
      await t.runAsync(() async {
        unawaited(
          downloadAndSaveRemoteFile(
            context,
            fileName: 'file.pdf',
            cacheKey: cacheKey,
            download: (_, progress) async {
              final file = await File(
                '${root.path}/transfer-${++requests}',
              ).writeAsBytes([1, 2, 3]);
              temporary.add(file);
              if (clear) await files.clearAll();
              return DownloadedSessionFile(file);
            },
            saveFile: (name, download) async {
              if (name == 'file.pdf' &&
                  (await download.file.readAsBytes()).join() == '123') {
                saves++;
              }
              return false;
            },
          ).whenComplete(() => done = true),
        );
      });
      for (var i = 0; i < 100 && !done; i++) {
        await t.pump(const Duration(milliseconds: 50));
        if (find.byType(SessionFileDownloadDialog).evaluate().isNotEmpty) {
          dialogs++;
        }
        await t.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 5)),
        );
      }
      await t.pumpAndSettle();
      expect(done, isTrue);
      expect(t.takeException(), isNull);
    }

    for (final scope in AttachmentCacheScope.values) {
      await t.runAsync(() => upload(scope));
      await export(key(scope));
      expect(await t.runAsync(() => files.find(key(scope))), isNotNull);
    }
    expect(requests, 0);
    expect(dialogs, 0);
    expect(saves, 3);
    await t.runAsync(files.clearAll);
    final k = key(AttachmentCacheScope.botgroup);
    await export(k);
    await export(k);
    expect(requests, 1);
    expect(saves, 5);
    await export(null);
    await export(null);
    expect(requests, 3);
    await t.runAsync(files.clearAll);
    await export(k, clear: true);
    expect(await t.runAsync(() => files.find(k)), isNull);
    expect(saves, 8);
    for (final file in temporary) {
      expect(file.existsSync(), isFalse);
    }
  });
}

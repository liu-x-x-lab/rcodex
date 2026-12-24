import 'dart:async';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/media_picker_actions.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_add_sheet.dart';

class _Files implements FilePicker {
  FilePickerResult? selection;
  Invocation? last;
  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.memberName == #pickFiles) {
      last = invocation;
      return Future<FilePickerResult?>.value(selection);
    }
    return super.noSuchMethod(invocation);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('rcodex/media_picker');
  const service = AppMediaPickerService();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  void mock(Future<Object?> Function(MethodCall) handler) =>
      messenger.setMockMethodCallHandler(channel, handler);
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));
  Map<String, Object> item(String name) => {
    'fileName': name,
    'path': '/tmp/$name',
    'sizeBytes': 123,
    'mimeType': 'image/png',
  };
  Matcher failure(String code) =>
      isA<AppMediaPickerException>().having((e) => e.code, 'code', code);

  test('多选顺序、剩余数量限制、坏图跳过及单选默认参数', () async {
    final calls = <MethodCall>[];
    final skipped = <String>[];
    mock((call) async {
      calls.add(call);
      return [
        item('1'),
        {'error': 'too_large'},
        item('2'),
        item('3'),
      ];
    });
    final results = await AppMediaPickerService(
      onSkipped: skipped.add,
    ).pickImages(maxCount: 3);
    expect(results.map((i) => i.fileName), ['1', '2']);
    expect(skipped, ['too_large']);
    expect((await service.pickSingleImage())?.path, '/tmp/1');
    expect(calls.last.arguments, {
      'maxCount': 1,
      'maxSide': 1600,
      'maxBytes': 4194304,
      'preserveGif': false,
    });
  });
  test('取消、空文件、相机拒权、设置直达与失败后解锁', () async {
    mock((call) async => null);
    expect(await service.pickImages(), isEmpty);
    expect(await service.pickSingleImage(), isNull);
    expect(await service.capturePhoto(), isNull);
    mock(
      (call) async => throw PlatformException(code: 'camera_permission_denied'),
    );
    await expectLater(
      service.capturePhoto(),
      throwsA(failure('camera_permission_denied')),
    );
    mock(
      (call) async => call.method == 'openAppSettings'
          ? true
          : {...item('empty'), 'sizeBytes': 0},
    );
    expect(await service.openAppSettings(), isTrue);
    await expectLater(service.capturePhoto(), throwsA(failure('empty_file')));
    mock((call) async => item('photo'));
    expect((await service.capturePhoto())?.sizeBytes, 123);
  });
  test('跨入口忙锁及文件扩展名分流', () async {
    final completer = Completer<Object?>();
    mock((call) => completer.future);
    final first = service.pickSingleImage();
    final adapter = _Files();
    final files = AppMediaPickerService(files: adapter);
    await expectLater(files.pickFiles(), throwsA(failure('picker_busy')));
    completer.complete([]);
    expect(await first, isNull);
    expect(await files.pickFiles(), isEmpty);
    adapter.selection = FilePickerResult([
      PlatformFile(name: 'a', path: 'a', size: 0),
      PlatformFile(name: 'b.gif', path: 'b.gif', size: 3),
    ]);
    expect(
      (await files.pickFiles(
        allowMultiple: false,
        allowedExtensions: ['gif'],
      )).single.fileName,
      'b.gif',
    );
    expect(adapter.last!.namedArguments[#type], FileType.custom);
    expect(adapter.last!.namedArguments[#withData], isFalse);
  });
  testWidgets('320dp 大字下单列与助手菜单均可点击，显示剩余数量', (tester) async {
    for (final assistant in [false, true]) {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MediaQuery(
              data: const MediaQueryData(textScaler: TextScaler.linear(1.3)),
              child: SizedBox(
                width: 288,
                child: AppAttachmentPickerSheet(
                  remaining: 2,
                  workspace: !assistant,
                ),
              ),
            ),
          ),
        ),
      );
      expect(find.text('还可添加 2 个'), findsOneWidget);
      expect(find.text('文件引用'), assistant ? findsNothing : findsOneWidget);
      for (final label in ['相册', '拍照', '文件']) {
        expect(find.text(label).hitTestable(), findsOneWidget);
        expect(
          tester
              .getSize(
                find.ancestor(
                  of: find.text(label),
                  matching: find.byType(InkWell),
                ),
              )
              .height,
          greaterThanOrEqualTo(44),
        );
      }
      expect(tester.takeException(), isNull);
    }
  });
  testWidgets('拍照拒权只展示设置与取消，确认后打开系统设置', (tester) async {
    final calls = <String>[];
    mock((call) async {
      calls.add(call.method);
      if (call.method == 'capturePhoto') {
        throw PlatformException(code: 'camera_permission_denied');
      }
      return true;
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => pickAvatarMedia(context),
              child: const Text('头像'),
            ),
          ),
        ),
      ),
    );
    for (final label in ['头像', '拍照', '去设置']) {
      if (label == '拍照') {
        expect(find.byKey(const ValueKey('media-picker-menu')), findsOneWidget);
        expect(find.text('从相册选择'), findsOneWidget);
      }
      if (label == '去设置') {
        expect(find.text('请在系统设置中开启相机权限后重试。'), findsOneWidget);
        expect(find.text('取消'), findsOneWidget);
        expect(find.byIcon(Icons.photo_camera_outlined), findsOneWidget);
        expect(find.byKey(const ValueKey('media-picker-menu')), findsNothing);
      }
      await tester.tap(find.text(label));
      await tester.pumpAndSettle();
    }
    expect(calls, ['capturePhoto', 'openAppSettings']);
  });
  testWidgets('聊天、状态头像和目录上传按各自上限选图，取消不报错', (tester) async {
    final calls = <MethodCall>[];
    mock((call) async {
      calls.add(call);
      return [];
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                Builder(
                  builder: (anchor) => TextButton(
                    onPressed: () => pickChatAttachments(anchor, remaining: 3),
                    child: const Text('聊天'),
                  ),
                ),
                Builder(
                  builder: (anchor) => TextButton(
                    onPressed: () => pickAvatarMedia(anchor, state: true),
                    child: const Text('状态图'),
                  ),
                ),
                Builder(
                  builder: (anchor) => TextButton(
                    onPressed: () => pickDirectoryItems(anchor),
                    child: const Text('上传'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    for (final label in ['聊天', '相册', '状态图', '从相册选择', '上传', '从相册选图']) {
      await tester.tap(find.text(label));
      await tester.pumpAndSettle();
    }
    expect(calls.map((item) => item.method), everyElement('pickImages'));
    expect(calls.map((item) => item.arguments), [
      {
        'maxCount': 3,
        'maxSide': 2048,
        'maxBytes': 10 * 1024 * 1024,
        'preserveGif': true,
      },
      {
        'maxCount': 1,
        'maxSide': 1024,
        'maxBytes': 4 * 1024 * 1024,
        'preserveGif': true,
      },
      {
        'maxCount': 20,
        'maxSide': 4096,
        'maxBytes': 20 * 1024 * 1024,
        'preserveGif': true,
      },
    ]);
    expect(tester.takeException(), isNull);
  });

  test('九个入口只通过统一选择服务或分流组件', () {
    for (final name in [
      'screens/session_detail_screen',
      'screens/taskbot_detail_screen',
      'screens/botgroup_detail_screen',
      'widgets/settings/account_profile_sheets',
      'screens/chat_background_settings_screen',
      'widgets/taskbots/taskbot_avatar_picker_sheet',
      'widgets/taskbots/taskbot_avatar_states_sheet',
      'widgets/platform_qr_scanner_view',
      'widgets/directory_upload',
    ]) {
      final src = File('lib/$name.dart').readAsStringSync();
      expect(src, isNot(contains('FilePicker.platform')), reason: name);
      expect(
        src,
        contains(
          RegExp(
            'AppMediaPickerService|pickChatAttachments|pickAvatarMedia|pickDirectoryItems',
          ),
        ),
        reason: name,
      );
    }
  });
}

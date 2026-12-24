import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/account_profile.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/services/account_profile_store.dart';
import 'package:remote_vibecoding_mobile/services/bot_avatar_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_endpoint.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/account_avatar.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/settings/account_profile_sheets.dart';
import 'package:shared_preferences/shared_preferences.dart';

// 1x1 透明合法 PNG 像素，供头像解码与缓存测试使用。
final Uint8List _samplePngBytes = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
);

final Uint8List _samplePngBytesV2 = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
);

void main() {
  final previousOverrides = HttpOverrides.current;
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null;
  });
  tearDownAll(() {
    HttpOverrides.global = previousOverrides;
  });

  setUp(() async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    ServiceRegistry.accountProfileStore.clearForTest();
  });

  test('AccountProfileModel 解析、默认兜底与头像缓存破坏路径', () {
    expect(AccountProfileModel.tryFromJson(null), isNull);
    expect(
      AccountProfileModel.tryFromJson({'displayName': '无账号'}),
      isNull,
    );

    final custom = AccountProfileModel.tryFromJson({
      'username': 'admin',
      'displayName': '  移动端负责人\n',
      'avatarMode': 'custom',
      'avatarUrl': '/account/avatar/admin',
      'avatarVersion': 4,
    });
    expect(custom, isNotNull);
    expect(custom!.effectiveDisplayName, '移动端负责人');
    expect(custom.avatarMode, AccountAvatarMode.custom);
    expect(custom.resolvedAvatarMediaPath, '/account/avatar/admin?v=4');
    expect(
      BotAvatarCacheService.normalizeMediaPath(custom.resolvedAvatarMediaPath),
      '/account/avatar/admin?v=4',
    );
    expect(
      BotAvatarCacheService.normalizeMediaPath('/account/avatar/foo%40x.com?v=2'),
      '/account/avatar/foo%40x.com?v=2',
    );
    expect(
      BotAvatarCacheService.normalizeMediaPath('/account/avatar/../evil'),
      isNull,
    );
    // 确认 URL 查询串 ?v=4 不会被当作路径百分号编码成 %3F 引发 404
    final uriDirect = GatewayEndpoint.buildHttpUri(
      const AuthConfig(
        baseUrl: 'http://192.168.1.10:8787',
        username: 'admin',
        token: 't',
      ),
      '/account/avatar/foo%40x.com?v=2',
    );
    expect(
      uriDirect.toString(),
      'http://192.168.1.10:8787/account/avatar/foo@x.com?v=2',
    );
    final uriCjk = GatewayEndpoint.buildHttpUri(
      const AuthConfig(
        baseUrl: 'http://192.168.1.10:8787',
        username: 'admin',
        token: 't',
      ),
      BotAvatarCacheService.normalizeMediaPath(
        '/account/avatar/${Uri.encodeComponent('张三')}?v=3',
      )!,
    );
    expect(
      uriCjk.toString(),
      'http://192.168.1.10:8787/account/avatar/${Uri.encodeComponent('张三')}?v=3',
    );
    final uriRelay = GatewayEndpoint.buildHttpUri(
      const AuthConfig(
        baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
        username: 'admin',
        token: 't',
      ),
      '/account/avatar/admin?v=4',
    );
    expect(
      uriRelay.toString(),
      'https://relay.rcodex.org/gw-1234567890abcdef/account/avatar/admin?v=4',
    );
    expect(
      AccountProfileStore.scopeKeyFor(
        const AuthConfig(
          baseUrl: 'http://192.168.1.10:8787/',
          username: 'Admin',
          token: 't1',
        ),
      ),
      AccountProfileStore.scopeKeyFor(
        const AuthConfig(
          baseUrl: 'http://192.168.1.10:8787',
          username: 'admin',
          token: 't2',
        ),
      ),
    );

    final fallback = AccountProfileModel.tryFromJson({
      'username': 'admin',
      'displayName': '   ',
      'avatarMode': 'unknown',
    });
    expect(fallback!.effectiveDisplayName, AppText.current('管理员'));
    expect(fallback.avatarMode, AccountAvatarMode.defaultMode);
  });

  test('昵称与上传头像文件校验边界', () {
    expect(validateAccountDisplayName('   '), isNotNull);
    expect(validateAccountDisplayName('a\nb'), isNotNull);
    expect(validateAccountDisplayName('a' * 25), isNotNull);
    expect(validateAccountDisplayName('  刘伟  '), isNull);

    expect(
      validateAccountAvatarUploadBytes(Uint8List(0), fileName: 'a.png'),
      isNotNull,
    );
    expect(
      validateAccountAvatarUploadBytes(
        Uint8List(kMaxAccountAvatarBytes + 1),
        fileName: 'big.png',
      ),
      isNotNull,
    );
    expect(
      validateAccountAvatarUploadBytes(Uint8List(128), fileName: 'anim.gif'),
      isNotNull,
    );
    expect(
      validateAccountAvatarUploadBytes(Uint8List(128), fileName: 'ok.webp'),
      isNull,
    );
  });

  testWidgets('BotGroupMessageCard 实时渲染当前账号绑定的自定义昵称', (tester) async {
    const config = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'admin',
      token: 'tok-test',
    );
    await ServiceRegistry.accountProfileStore.updateProfile(
      config,
      const AccountProfileModel(
        username: 'admin',
        displayName: '研发队长',
        avatarMode: AccountAvatarMode.defaultMode,
        avatarVersion: 1,
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: BotGroupMessageCard(
            message: const BotGroupMessageModel(
              id: 'msg-1',
              seq: 1,
              groupId: 'g1',
              senderType: 'user',
              senderName: '管理员',
              content: '收到请推进',
              kind: 'chat',
              createdAt: '2026-12-07T10:00:00.000Z',
            ),
            gatewayConfig: config,
            members: const [],
            allMessages: const [],
            liveActivities: const [],
            onLongPressMessage: () {},
          ),
        ),
      ),
    );

    expect(find.text('研发队长'), findsOneWidget);
    expect(find.text('管理员'), findsNothing);
    // 用户纯文本气泡启用 SelectableText，支持任意局部划词复制；同时头部保留更多操作入口。
    expect(find.byType(SelectableText), findsOneWidget);
    expect(
      find.byKey(const ValueKey('botgroup-msg-actions-1')),
      findsOneWidget,
    );
  });

  test('AccountProfileStore refreshIfStale 与 forceRefresh 支持同步网关新头像并保留失败兜底', () async {
    var now = DateTime(2026, 12, 8, 9, 0, 0);
    var fetchCount = 0;
    var shouldFail = false;
    var serverProfile = const AccountProfileModel(
      username: 'admin',
      displayName: '旧昵称',
      avatarMode: AccountAvatarMode.custom,
      avatarUrl: '/account/avatar/admin?v=1',
      avatarVersion: 1,
    );
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((req) async {
      if (req.uri.path == '/account/profile') {
        fetchCount += 1;
        req.response.headers.set(HttpHeaders.connectionHeader, 'close');
        if (shouldFail) {
          req.response.statusCode = 500;
          await req.response.close();
          return;
        }
        req.response.statusCode = 200;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'ok': true, 'profile': serverProfile.toJson()}));
        await req.response.close();
        return;
      }
      req.response.statusCode = 404;
      await req.response.close();
    });
    addTearDown(() => server.close(force: true));

    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'admin',
      token: 'tok-test',
    );
    const api = GatewayApi(requestTimeout: Duration(seconds: 2));
    final store = AccountProfileStore(gatewayApi: api, clock: () => now);
    var notifyCount = 0;
    store.addListener(() => notifyCount += 1);

    await store.ensureLoaded(config);
    expect(fetchCount, 1);
    expect(store.profileFor(config).avatarVersion, 1);

    // 常规 ensureLoaded 命中已加载缓存，不重复请求。
    await store.ensureLoaded(config);
    expect(fetchCount, 1);

    // 网关切换新头像 v2 后，2 秒节流窗内不重复打请求；超过 2 秒后 refreshIfStale 立即同步。
    serverProfile = const AccountProfileModel(
      username: 'admin',
      displayName: '新昵称',
      avatarMode: AccountAvatarMode.custom,
      avatarUrl: '/account/avatar/admin?v=2',
      avatarVersion: 2,
    );
    await store.refreshIfStale(config, minInterval: const Duration(seconds: 2));
    expect(fetchCount, 1);
    expect(store.profileFor(config).avatarVersion, 1);

    now = now.add(const Duration(seconds: 3));
    await store.refreshIfStale(config, minInterval: const Duration(seconds: 2));
    expect(fetchCount, 2);
    expect(store.profileFor(config).avatarVersion, 2);
    expect(store.profileFor(config).displayName, '新昵称');
    expect(notifyCount, greaterThanOrEqualTo(2));

    // 网关异常时不覆盖已同步的本地资料缓存。
    shouldFail = true;
    await store.ensureLoaded(config, forceRefresh: true);
    expect(fetchCount, 3);
    expect(store.profileFor(config).avatarVersion, 2);
    expect(store.profileFor(config).displayName, '新昵称');
  });

  testWidgets('AccountUserAvatar 响应网关新版本头像同步刷新展示', (tester) async {
    final tempDir = await tester.runAsync(
      () => Directory.systemTemp.createTemp('avatar-sync-test-'),
    );
    addTearDown(() async {
      await tester.runAsync(() async {
        if (await tempDir!.exists()) await tempDir.delete(recursive: true);
      });
    });

    final server = await tester.runAsync(() async {
      final srv = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      srv.listen((req) async {
        req.response.headers.set(HttpHeaders.connectionHeader, 'close');
        if (req.uri.path == '/account/profile') {
          req.response.statusCode = 200;
          req.response.headers.contentType = ContentType.json;
          req.response.write(
            jsonEncode({
              'ok': true,
              'profile': {
                'username': 'admin',
                'displayName': '管理员',
                'avatarMode': 'custom',
                'avatarUrl': '/account/avatar/admin?v=2',
                'avatarVersion': 2,
              },
            }),
          );
          await req.response.close();
          return;
        }
        if (req.uri.path == '/account/avatar/admin') {
          req.response.statusCode = 200;
          req.response.add(
            req.uri.queryParameters['v'] == '2'
                ? _samplePngBytesV2
                : _samplePngBytes,
          );
          await req.response.close();
          return;
        }
        req.response.statusCode = 404;
        await req.response.close();
      });
      return srv;
    });
    addTearDown(() => tester.runAsync(() => server!.close(force: true)));

    final config = AuthConfig(
      baseUrl: 'http://${server!.address.address}:${server.port}',
      username: 'admin',
      token: 'tok-test',
    );
    const api = GatewayApi(requestTimeout: Duration(seconds: 2));
    final cache = BotAvatarCacheService(
      rootDirectoryProvider: () async => tempDir!,
      gatewayApi: api,
    );
    final store = AccountProfileStore(gatewayApi: api);
    await tester.runAsync(
      () => store.updateProfile(
        config,
        const AccountProfileModel(
          username: 'admin',
          displayName: '管理员',
          avatarMode: AccountAvatarMode.custom,
          avatarUrl: '/account/avatar/admin?v=1',
          avatarVersion: 1,
        ),
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: AccountUserAvatar(
            size: 48,
            authConfig: config,
            gatewayApi: api,
            cacheService: cache,
            store: store,
          ),
        ),
      ),
    );
    for (var i = 0; i < 60 && find.byType(Image).evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
    }
    expect(find.byType(Image), findsOneWidget);
    final imgBefore =
        tester.widget<Image>(find.byType(Image)).image as MemoryImage;
    expect(imgBefore.bytes, _samplePngBytes);

    await tester.runAsync(() => store.ensureLoaded(config, forceRefresh: true));
    for (var i = 0; i < 60; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
      final current =
          tester.widget<Image>(find.byType(Image)).image as MemoryImage;
      if (String.fromCharCodes(current.bytes) ==
          String.fromCharCodes(_samplePngBytesV2)) {
        break;
      }
    }
    final imgAfter =
        tester.widget<Image>(find.byType(Image)).image as MemoryImage;
    expect(imgAfter.bytes, _samplePngBytesV2);
  });

  test('pickAccountAlbumImage 在 Android 调用原生相册通道并处理取消场景', () async {
    const channel = MethodChannel('rcodex/image_gallery_test');
    final recordedCalls = <MethodCall>[];
    var cancelPick = false;

    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          recordedCalls.add(call);
          if (cancelPick) return null;
          final file=File('${Directory.systemTemp.path}/account-test-${DateTime.now().microsecondsSinceEpoch}.png');
          await file.writeAsBytes(_samplePngBytes);
          addTearDown(file.delete);
          return [{'path':file.path,'fileName':'photo_from_album.png','mimeType':'image/png','sizeBytes':_samplePngBytes.length}];
        });
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    });

    final picked = await pickAccountAlbumImage(
      galleryChannel: channel,
    );
    expect(picked, isNotNull);
    expect(picked!.fileName, 'photo_from_album.png');
    expect(picked.bytes, _samplePngBytes);
    expect(recordedCalls.single.method, 'pickImages');
    expect(recordedCalls.single.arguments, {
      'maxCount': 1, 'maxSide': 1024, 'preserveGif': false,
      'maxBytes': kMaxAccountAvatarBytes,
    });

    cancelPick = true;
    final cancelled = await pickAccountAlbumImage(
      galleryChannel: channel,
    );
    expect(cancelled, isNull);
  });

  testWidgets('资料页选择相册图片后仅在保存时上传', (tester) async {
    final tempDir = await tester.runAsync(
      () => Directory.systemTemp.createTemp('avatar-picker-test-'),
    );
    addTearDown(() async {
      await tester.runAsync(() async {
        if (await tempDir!.exists()) await tempDir.delete(recursive: true);
      });
    });

    var pickerCalled = 0;
    var uploadRequests = 0;
    final server = await tester.runAsync(() async {
      final srv = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      srv.listen((req) async {
        req.response.headers.set(HttpHeaders.connectionHeader, 'close');
        if (req.uri.path == '/taskbots/preset-avatars') {
          req.response.statusCode = 200;
          req.response.headers.contentType = ContentType.json;
          req.response.write(jsonEncode({'ok': true, 'avatars': const []}));
          await req.response.close();
          return;
        }
        if (req.uri.path == '/account/avatar' && req.method == 'POST') {
          uploadRequests += 1;
          await req.drain<void>();
          req.response.statusCode = 200;
          req.response.headers.contentType = ContentType.json;
          req.response.write(
            jsonEncode({
              'ok': true,
              'profile': {
                'username': 'admin',
                'displayName': '管理员',
                'avatarMode': 'custom',
                'avatarUrl': '/account/avatar/admin?v=3',
                'avatarVersion': 3,
              },
            }),
          );
          await req.response.close();
          return;
        }
        req.response.statusCode = 404;
        await req.response.close();
      });
      return srv;
    });
    addTearDown(() => tester.runAsync(() => server!.close(force: true)));

    final config = AuthConfig(
      baseUrl: 'http://${server!.address.address}:${server.port}',
      username: 'admin',
      token: 'tok-test',
    );
    const api = GatewayApi(requestTimeout: Duration(seconds: 2));
    final cache = BotAvatarCacheService(
      rootDirectoryProvider: () async => tempDir!,
      gatewayApi: api,
    );
    final store = AccountProfileStore(gatewayApi: api);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: FilledButton(
                onPressed: () {
                  unawaited(
                    openAccountProfile(
                      context,
                      config: config,
                      initialProfile: const AccountProfileModel(
                        username: 'admin',
                        displayName: '管理员',
                      ),
                      gatewayApi: api,
                      cacheService: cache,
                      store: store,
                      pickAlbumImage: () async {
                        pickerCalled += 1;
                        return AccountPickedImage(
                          bytes: _samplePngBytes,
                          fileName: 'gallery_avatar.png',
                        );
                      },
                    ),
                  );
                },
                child: const Text('打开面板'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开面板'));
    for (
      var i = 0;
      i < 40 &&
          find
              .byKey(const ValueKey('account-avatar-upload-button'))
              .evaluate()
              .isEmpty;
      i++
    ) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
    }
    await tester.pump(const Duration(milliseconds: 250));

    await tester.tap(find.byKey(const ValueKey('account-avatar-upload-button')));
    await tester.pump();
    expect(uploadRequests, 0);
    await tester.tap(find.byKey(const ValueKey('account-display-name-save-button')));
    await tester.pump();
    for (var i = 0; i < 60 && store.profileFor(config).avatarVersion != 3; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
    }

    expect(pickerCalled, 1);
    expect(uploadRequests, 1);
    expect(store.profileFor(config).avatarVersion, 3);
    expect(
      store.profileFor(config).resolvedAvatarMediaPath,
      '/account/avatar/admin?v=3',
    );
    // 等待顶部 AppToast 的 2 秒自动关闭计时器收尾。
    await tester.pumpAndSettle(const Duration(seconds: 3));
  });

  test('Mobile 设置与头像文件不包含恢复默认头像、修改密码或冗余联动引导文案', () {
    for (final filePath in [
      'lib/screens/settings_screen.dart',
      'lib/features/settings/ui/settings_home_sections.dart',
      'lib/features/settings/ui/account_profile_sheets_view.dart',
      'lib/features/settings/ui/account_profile_route.dart',
      'lib/widgets/settings/account_profile_sheets.dart',
      'lib/widgets/account_avatar.dart',
    ]) {
      final content = File(filePath).readAsStringSync();
      expect(content.contains('恢复默认头像'), isFalse, reason: filePath);
      expect(content.contains('修改密码'), isFalse, reason: filePath);
      expect(content.contains('点头像换图'), isFalse, reason: filePath);
      expect(content.contains('昵称将在设置页与协作群中同步显示'), isFalse, reason: filePath);
      expect(content.contains('可选内置头像，或从相册上传'), isFalse, reason: filePath);
    }
  });
}

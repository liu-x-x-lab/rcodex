import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/app_shell.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/services/session_open_request_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/app_motion_switcher.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcodex/session_overlay_shell_test');
  const widgetChannel = MethodChannel('rcodex/widget');

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, (_) async => true);
  });

  tearDown(() {
    AppToast.dismiss();
    ServiceRegistry.connectionPathTracker.reset();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, null);
  });

  testWidgets('系统悬浮请求先切换空间再把目标会话交给页面', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var sequence = 0;
    final storage = LocalStorageService();
    final repository = GatewayNamespaceRepository(
      localStorageService: storage,
      idFactory: () => 'space-${++sequence}',
    );
    final first = await repository.createInitial(_config('a'));
    final second = await repository.addAndActivate(
      name: '第二空间',
      config: _config('b'),
    );
    await repository.activate(first.id);
    ServiceRegistry.connectionPathTracker.reportSuccess(
      original: first.config,
      effective: first.config,
    );

    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'consumePendingOpenRequest');
          return {
            'requestId': 'cold-request',
            'namespaceId': second.id,
            'sessionId': 'session-b',
          };
        });
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          storageService: storage,
          namespaceRepository: repository,
          sessionOpenRequestService: service,
          sessionsBuilder: (namespace, requestedSessionId, requestSequence) {
            return Text(
              '${namespace.id}:$requestedSessionId:$requestSequence',
              textDirection: TextDirection.ltr,
            );
          },
        ),
      ),
    );
    final expected = find.text('${second.id}:session-b:1');
    await _pumpUntilFound(tester, expected);

    expect(expected, findsOneWidget);
    expect(find.byType(AppMotionSwitcher), findsOneWidget);
    expect(
      ServiceRegistry.connectionPathTracker.value.kind,
      GatewayConnectionPathKind.unknown,
      reason: '空间切换后不能保留前一个 Gateway 的实际连接路径',
    );
  });

  testWidgets('无效空间请求会清空旧目标且不会在后续重建时重放', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var sequence = 0;
    final storage = LocalStorageService();
    final repository = GatewayNamespaceRepository(
      localStorageService: storage,
      idFactory: () => 'space-${++sequence}',
    );
    final first = await repository.createInitial(_config('a'));
    final second = await repository.addAndActivate(
      name: '第二空间',
      config: _config('b'),
    );
    await repository.activate(first.id);

    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => null);
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          storageService: storage,
          namespaceRepository: repository,
          sessionOpenRequestService: service,
          sessionsBuilder: (namespace, requestedSessionId, requestSequence) {
            return Text(
              '${namespace.id}:$requestedSessionId:$requestSequence',
              textDirection: TextDirection.ltr,
            );
          },
        ),
      ),
    );
    await _pumpUntilFound(tester, find.text('${first.id}:null:0'));

    await service.handlePlatformMethodCall(
      MethodCall('openSession', {
        'requestId': 'valid-request',
        'namespaceId': second.id,
        'sessionId': 'session-b',
      }),
    );
    await _pumpUntilFound(tester, find.text('${second.id}:session-b:1'));
    expect(find.text('${second.id}:session-b:1'), findsOneWidget);

    await service.handlePlatformMethodCall(
      const MethodCall('openSession', {
        'requestId': 'missing-request',
        'namespaceId': 'missing-space',
        'sessionId': 'missing-session',
      }),
    );
    await _pumpUntilFound(tester, find.text('${second.id}:null:2'));

    expect(find.text('${second.id}:null:2'), findsOneWidget);
    expect(find.text('${second.id}:session-b:2'), findsNothing);
    expect(find.byType(AppMotionSwitcher), findsOneWidget);
    AppToast.dismiss();
  });

  testWidgets('冷启动等待深链完成后首帧直出目标空间与协作群，绝不先挂载默认空间', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var sequence = 0;
    final storage = LocalStorageService();
    final repository = GatewayNamespaceRepository(
      localStorageService: storage,
      idFactory: () => 'space-${++sequence}',
    );
    final first = await repository.createInitial(_config('first'));
    final second = await repository.addAndActivate(
      name: '第二空间',
      config: _config('second'),
    );
    await repository.activate(first.id);

    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'consumePendingOpenRequest');
          // 模拟原生通道晚于本地空间读取返回
          await Future<void>.delayed(const Duration(milliseconds: 80));
          return {
            'requestId': 'slow-cold-group',
            'namespaceId': second.id,
            'sessionId': 'group-1',
            'targetKind': 'botgroup',
          };
        });
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);

    final built = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          storageService: storage,
          namespaceRepository: repository,
          sessionOpenRequestService: service,
          sessionsBuilder: (namespace, requestedSessionId, requestSequence) {
            final label = '${namespace.id}:$requestedSessionId:$requestSequence';
            built.add(label);
            return Text(label, textDirection: TextDirection.ltr);
          },
        ),
      ),
    );
    await _pumpUntilFound(tester, find.text('${second.id}:group-1:1'));

    expect(built, isNotEmpty);
    expect(built.first, '${second.id}:group-1:1');
    expect(built.any((s) => s.startsWith('${first.id}:')), isFalse);
  });

  testWidgets('同空间热启动深链保留原 bootstrapFuture 与已挂载页面状态，不触发重建', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var sequence = 0;
    final storage = LocalStorageService();
    final repository = GatewayNamespaceRepository(
      localStorageService: storage,
      idFactory: () => 'space-${++sequence}',
    );
    final space = await repository.createInitial(_config('hot'));

    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => null);
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);

    var mountCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          storageService: storage,
          namespaceRepository: repository,
          sessionOpenRequestService: service,
          sessionsBuilder: (namespace, requestedSessionId, requestSequence) {
            return _MountCounterProbe(
              label: '${namespace.id}:$requestedSessionId:$requestSequence',
              onMount: () => mountCount++,
            );
          },
        ),
      ),
    );
    await _pumpUntilFound(tester, find.text('${space.id}:null:0'));
    expect(mountCount, 1);

    await service.handlePlatformMethodCall(
      MethodCall('openSession', {
        'requestId': 'warm-same-space-1',
        'namespaceId': space.id,
        'sessionId': 'group-hot',
        'targetKind': 'botgroup',
      }),
    );
    await _pumpUntilFound(tester, find.text('${space.id}:group-hot:1'));
    expect(find.text('${space.id}:group-hot:1'), findsOneWidget);
    // 关键断言：FutureBuilder 未掉回 waiting，原 State 实例未被销毁重建。
    expect(mountCount, 1);
  });
}

class _MountCounterProbe extends StatefulWidget {
  const _MountCounterProbe({required this.label, required this.onMount});
  final String label;
  final VoidCallback onMount;

  @override
  State<_MountCounterProbe> createState() => _MountCounterProbeState();
}

class _MountCounterProbeState extends State<_MountCounterProbe> {
  @override
  void initState() {
    super.initState();
    widget.onMount();
  }

  @override
  Widget build(BuildContext context) =>
      Text(widget.label, textDirection: TextDirection.ltr);
}

Future<void> _pumpUntilFound(WidgetTester tester, Finder finder) async {
  for (var attempt = 0; attempt < 40; attempt++) {
    await tester.pump(const Duration(milliseconds: 25));
    if (finder.evaluate().isNotEmpty) {
      return;
    }
  }
}

AuthConfig _config(String suffix) {
  return AuthConfig(
    baseUrl: 'https://gateway-$suffix.example.com',
    username: 'user-$suffix',
    token: 'token-$suffix',
  );
}

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/widgets/antigravity_account_panel.dart';

Future<void> openMore(WidgetTester tester, String id) async {
  final more = find.byKey(Key('antigravity-$id-more'));
  await tester.ensureVisible(more);
  await tester.pumpAndSettle();
  await tester.tap(more);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('Antigravity 单账号兜底模式支持登录、备注、退出', (tester) async {
    final api = _FakeAntigravityAccountApi();
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: AntigravityAccountPanel(
              config: _config,
              providerId: 'agy-1',
              repository: repo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('使用 Google 账号登录 Antigravity CLI。'), findsOneWidget);
    expect(find.text('登录 Google 账号'), findsOneWidget);

    await tester.tap(find.byKey(const Key('antigravity-account-login-btn')));
    await tester.pumpAndSettle();

    expect(find.text('打开授权页面'), findsOneWidget);
    expect(find.text('复制授权链接'), findsOneWidget);
    expect(
      find.byKey(const Key('antigravity-account-code-field')),
      findsOneWidget,
    );

    await tester.enterText(
      find.byKey(const Key('antigravity-account-code-field')),
      'auth-code-xyz',
    );
    await tester.tap(find.byKey(const Key('antigravity-account-submit-btn')));
    await tester.pumpAndSettle();

    expect(
      find.text('Antigravity 账号已登录 · Google AI Pro · v1.5.20'),
      findsOneWidget,
    );
    expect(find.text('切换账号'), findsOneWidget);
    expect(find.text('退出账号'), findsOneWidget);
    expect(api.submittedCodes, ['login-1:auth-code-xyz']);

    await tester.enterText(
      find.byKey(const Key('antigravity-account-label-field')),
      '个人 Pro 号',
    );
    await tester.tap(
      find.byKey(const Key('antigravity-account-save-label-btn')),
    );
    await tester.pumpAndSettle();
    expect(find.text('账号备注已保存'), findsOneWidget);
    expect(api.accountLabel, '个人 Pro 号');

    await tester.tap(find.byKey(const Key('antigravity-account-logout-btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('退出'));
    await tester.pumpAndSettle();

    expect(find.text('使用 Google 账号登录 Antigravity CLI。'), findsOneWidget);
    expect(api.logoutCalls, 1);
  });

  testWidgets('Antigravity 多账号支持新增、loggedIn兜底、一键切换、改备注、单槽位刷额度与删除确认', (
    tester,
  ) async {
    final api = _FakeAntigravityAccountApi(multiAccountMode: true);
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: AntigravityAccountPanel(
              config: _config,
              providerId: 'agy-1',
              repository: repo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 验证 loggedIn ?? hasCredentials 兜底：acc-work 缺省 loggedIn 且 hasCredentials=true 仍判定已登录并允许切换
    expect(find.textContaining('2/2 已登录'), findsOneWidget);
    expect(find.text('个人主号'), findsOneWidget);
    expect(find.text('工作备用号'), findsOneWidget);
    expect(find.text('5h · 剩余 82%'), findsOneWidget);
    expect(find.text('周额度 · 剩余 95%'), findsOneWidget);
    expect(find.text('移除账号'), findsNothing);
    expect(find.text('重新授权当前账号'), findsNothing);
    await openMore(tester, 'acc-default');
    expect(find.text('退出登录'), findsOneWidget);
    expect(find.text('移除账号'), findsNothing);
    await tester.tapAt(const Offset(1, 1));
    await tester.pumpAndSettle();
    // 1. 切换当前账号 -> acc-work
    await tester.tap(
      find.byKey(const Key('antigravity-account-switch-acc-work')),
    );
    await tester.pumpAndSettle();
    expect(api.switchedTo, ['acc-work']);
    expect(api.activeAccountId, 'acc-work');

    // 2. 编辑行内备注 -> acc-work
    await openMore(tester, 'acc-work');
    await tester.tap(find.byKey(const Key('antigravity-acc-work-edit')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('antigravity-note-acc-work-field')),
      '公司 Ultra 号',
    );
    await tester.tap(find.byKey(const Key('antigravity-note-acc-work-save')));
    await tester.pumpAndSettle();
    expect(find.text('公司 Ultra 号'), findsOneWidget);

    // 3. 单槽位刷新额度
    await openMore(tester, 'acc-work');
    await tester.tap(find.byKey(const Key('antigravity-acc-work-refresh')));
    await tester.pumpAndSettle();
    expect(api.refreshedQuotaTargets, ['acc-work']);

    // 4. 新增账号 OAuth（带备注）
    await tester.tap(find.byKey(const Key('antigravity-account-add-btn')));
    await tester.pumpAndSettle();
    expect(api.startedModes, ['new']);
    expect(find.text('正在授权新增账号'), findsOneWidget);
    await tester.enterText(
      find.byKey(const Key('antigravity-account-pending-label-field')),
      '新测试号',
    );
    await tester.enterText(
      find.byKey(const Key('antigravity-account-code-field')),
      'new-code-999',
    );
    await tester.tap(find.byKey(const Key('antigravity-account-submit-btn')));
    await tester.pumpAndSettle();
    expect(api.submittedCodes, ['login-new:new-code-999:新测试号']);
    expect(find.text('新测试号'), findsOneWidget);

    // 5. runtime_busy 时温和提示且不篡改原激活账号
    api.throwBusyOnNextSwitch = true;
    await tester.tap(
      find.byKey(const Key('antigravity-account-switch-acc-default')),
    );
    await tester.pumpAndSettle();
    expect(
      find.textContaining('Antigravity CLI 正在执行对话或工具调用，已保留当前生效账号'),
      findsOneWidget,
    );
    expect(api.activeAccountId, isNot('acc-default'));

    // 6. 删除非默认账号槽位（二次确认）
    await openMore(tester, 'acc-work');
    await tester.tap(find.byKey(const Key('antigravity-acc-work-remove')));
    await tester.pumpAndSettle();
    expect(find.text('移除账号'), findsOneWidget);
    await tester.tap(find.text('移除'));
    await tester.pumpAndSettle();
    expect(api.removedIds, ['acc-work']);
    expect(
      find.byKey(const Key('antigravity-account-row-acc-work')),
      findsNothing,
    );
  });

  testWidgets('Antigravity 停用时禁用登录并展示提示', (tester) async {
    final api = _FakeAntigravityAccountApi();
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AntigravityAccountPanel(
            config: _config,
            providerId: 'agy-1',
            repository: repo,
            providerEnabled: false,
            pendingEnableSave: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('启用设置尚未保存，请先点击“保存”后再登录。'), findsOneWidget);
    expect(api.statusCalls, 0);
    final loginBtn = tester.widget<FilledButton>(
      find.byKey(const Key('antigravity-account-login-btn')),
    );
    expect(loginBtn.onPressed, isNull);
  });

  testWidgets('Antigravity 非激活未登录槽位、已登录槽位与全局未登录均支持重登并透传 accountId', (
    tester,
  ) async {
    final api = _FakeAntigravityAccountApi(
      multiAccountMode: true,
      globalLoggedInOverride: false,
      activeAccountIdOverride: '',
    );
    api._accounts[0]['loggedIn'] = false;
    api._accounts[0]['hasCredentials'] = false;
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: AntigravityAccountPanel(
              config: _config,
              providerId: 'agy-1',
              repository: repo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 1. 全局未登录且 activeAccountId 为空时仅保留行内登录
    expect(
      find.byKey(const Key('antigravity-account-reauth-btn')),
      findsNothing,
    );
    expect(find.text('重新登录当前账号'), findsNothing);

    // 2. 非激活未登录槽位行内只有一个登录入口，且能直接点击
    expect(find.text('尚未完成 Google 授权登录，无法读取模型额度。'), findsOneWidget);
    expect(find.text('立即重登'), findsNothing);
    await tester.tap(
      find.byKey(const Key('antigravity-account-login-acc-default')),
    );
    await tester.pumpAndSettle();

    expect(api.startedAccountIds.last, 'acc-default');
    expect(find.text('正在授权登录 · 个人主号'), findsOneWidget);
    // 重登默认回填原备注
    expect(
      tester
          .widget<TextField>(
            find.byKey(const Key('antigravity-account-pending-label-field')),
          )
          .controller!
          .text,
      '个人主号',
    );
    await tester.tap(find.text('取消授权'));
    await tester.pumpAndSettle();

    // 3. 已登录槽位行内也可直接点击「重登」并透传对应 accountId
    await openMore(tester, 'acc-work');
    await tester.tap(find.byKey(const Key('antigravity-acc-work-login')));
    await tester.pumpAndSettle();
    expect(api.startedAccountIds.last, 'acc-work');
    expect(find.text('正在授权登录 · 工作备用号'), findsOneWidget);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

class _FakeAntigravityAccountApi extends GatewayApi {
  _FakeAntigravityAccountApi({
    this.multiAccountMode = false,
    this.globalLoggedInOverride,
    String? activeAccountIdOverride,
  }) : activeAccountId = activeAccountIdOverride ?? 'acc-default';

  final bool multiAccountMode;
  final bool? globalLoggedInOverride;
  bool loggedIn = false;
  int statusCalls = 0;
  int logoutCalls = 0;
  bool throwBusyOnNextSwitch = false;
  String? accountLabel;
  String activeAccountId;
  final List<String> startedModes = [];
  final List<String?> startedAccountIds = [];
  final List<String> submittedCodes = [];
  final List<String> switchedTo = [];
  final List<String?> refreshedQuotaTargets = [];
  final List<String> removedIds = [];

  final List<Map<String, dynamic>> _accounts = [
    {
      'id': 'acc-default',
      'label': '个人主号',
      'tierName': 'Google AI Pro',
      'isDefault': true,
      'loggedIn': true,
      'hasCredentials': true,
      'quota': {
        'installed': true,
        'groups': [
          {
            'name': 'Gemini Pro',
            'buckets': [
              {'id': '5h', 'window': '5h', 'remainingPercent': 82},
            ],
          },
        ],
      },
    },
    {
      'id': 'acc-work',
      'label': '工作备用号',
      'tierName': 'Google AI Ultra',
      'isDefault': false,
      // 故意不返回 loggedIn，验证 hasCredentials 兜底逻辑
      'hasCredentials': true,
      'quota': {
        'installed': true,
        'groups': [
          {
            'name': 'Claude / Gemini',
            'buckets': [
              {'id': 'weekly', 'window': 'weekly', 'remainingPercent': 95},
            ],
          },
        ],
      },
    },
  ];

  Map<String, dynamic> _buildMultiState() => {
    'installed': true,
    'loggedIn': globalLoggedInOverride ?? true,
    'tierName': 'Google AI Pro',
    'version': '1.6.0',
    'activeAccountId': activeAccountId,
    'accounts': _accounts.map((e) => Map<String, dynamic>.from(e)).toList(),
  };

  @override
  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async {
    statusCalls += 1;
    if (multiAccountMode) {
      return _buildMultiState();
    }
    return {
      'installed': true,
      'loggedIn': loggedIn,
      'version': '1.5.20',
      if (loggedIn) 'tierName': 'Google AI Pro',
      if (loggedIn && accountLabel != null) 'accountLabel': accountLabel,
    };
  }

  @override
  Future<Map<String, dynamic>> startAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String mode = 'active',
    String? accountId,
    String? accountLabel,
  }) async {
    startedModes.add(mode);
    startedAccountIds.add(accountId);
    return {
      'loginId': mode == 'new' ? 'login-new' : 'login-1',
      'mode': mode,
      'accountId': ?accountId,
      'verificationUrl': 'https://accounts.google.com/o/oauth2/auth?state=ok',
      'expiresAt': '2026-11-30T09:00:00.000Z',
    };
  }

  @override
  Future<Map<String, dynamic>> submitAntigravityLoginCode(
    AuthConfig config,
    String providerId,
    String loginId,
    String code, {
    String? accountLabel,
  }) async {
    submittedCodes.add(
      accountLabel != null ? '$loginId:$code:$accountLabel' : '$loginId:$code',
    );
    loggedIn = true;
    if (multiAccountMode && loginId == 'login-new') {
      _accounts.add({
        'id': 'acc-new',
        'label': accountLabel ?? '新账号',
        'tierName': 'Google AI Pro',
        'isDefault': false,
        'loggedIn': true,
        'hasCredentials': true,
      });
      activeAccountId = 'acc-new';
    }
    return {'ok': true, 'loggedIn': true};
  }

  @override
  Future<void> cancelAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String? loginId,
  }) async {}

  @override
  Future<void> logoutAntigravityAccount(
    AuthConfig config,
    String providerId, {
    String? accountId,
  }) async {
    logoutCalls += 1;
    loggedIn = false;
    accountLabel = null;
  }

  @override
  Future<Map<String, dynamic>> updateAntigravityAccountLabel(
    AuthConfig config,
    String providerId,
    String label, {
    String? accountId,
  }) async {
    final trimmed = label.trim();
    if (multiAccountMode && accountId != null) {
      for (final acc in _accounts) {
        if (acc['id'] == accountId) {
          acc['label'] = trimmed;
          acc['accountLabel'] = trimmed;
        }
      }
      return {'ok': true, 'accountLabel': trimmed};
    }
    accountLabel = trimmed.isEmpty ? null : trimmed;
    return {'ok': true, if (accountLabel != null) 'accountLabel': accountLabel};
  }

  @override
  Future<Map<String, dynamic>> switchAntigravityAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) async {
    if (throwBusyOnNextSwitch) {
      throwBusyOnNextSwitch = false;
      throw const GatewayApiException(
        message: 'Antigravity CLI 正在执行任务',
        statusCode: 409,
        code: 'antigravity_runtime_busy',
      );
    }
    switchedTo.add(accountId);
    activeAccountId = accountId;
    return _buildMultiState();
  }

  @override
  Future<Map<String, dynamic>> refreshAntigravityQuotas(
    AuthConfig config,
    String providerId, {
    String? accountId,
  }) async {
    refreshedQuotaTargets.add(accountId);
    return _buildMultiState();
  }

  @override
  Future<Map<String, dynamic>> removeAntigravityAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) async {
    removedIds.add(accountId);
    _accounts.removeWhere((acc) => acc['id'] == accountId);
    return _buildMultiState();
  }
}

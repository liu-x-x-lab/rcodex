import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_extension.dart';
import 'package:remote_vibecoding_mobile/models/extension_center.dart';
import 'package:remote_vibecoding_mobile/screens/codex_extensions_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_app_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/codex_extension_center/extension_category_bar.dart';

import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);

  testWidgets('展开和取消不请求目录，切换来源只加载对应 Provider 一次', (tester) async {
    final api = _ScopedExtensionApi();
    api.sources = [...api.sources, _providerSource('second', '第二个 Provider')];
    await _pump(tester, api);
    final anchor = find.byKey(const ValueKey('extension-source-selector'));
    await tester.tap(anchor);
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await _selectSource(tester, 'Compatible Codex');
    expect(api.sourcesCalls, 1);
    expect(api.pluginsCalls, 1);
    expect(api.selectedProvider, 'compatible');

    await _selectSource(tester, '第二个 Provider');
    expect(api.sourcesCalls, 1);
    expect(api.pluginsCalls, 1);
    expect(api.skillsCalls, 1);
    expect(api.selectedProvider, 'second');
    expect(api.runtimeCalls, isEmpty);
  });

  testWidgets('搜索后打开来源菜单收起键盘并保留搜索内容', (tester) async {
    await _pump(tester, _FakeExtensionApi());
    final input = find.byType(TextField);
    await tester.enterText(input, 'systematic');
    await tester.pumpAndSettle();
    expect(tester.testTextInput.isVisible, isTrue);
    await tester.tap(find.byKey(const ValueKey('extension-source-selector')));
    await tester.pumpAndSettle();
    expect(tester.testTextInput.isVisible, isFalse);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(
      tester.widget<EditableText>(find.byType(EditableText)).controller.text,
      'systematic',
    );
    expect(find.text('Systematic Debugging'), findsOneWidget);
  });

  final themes = {
    'light': AppThemeFactory.professionalLight(),
    'warmPaper': AppThemeFactory.warmPaper(),
    'dark': AppThemeFactory.developerDark(),
  };
  for (final entry in themes.entries) {
    for (final width in [320.0, 390.0]) {
      testWidgets('扩展完整页面 ${entry.key} ${width.toInt()}dp 顶部来源与分类保持间距', (
        tester,
      ) async {
        tester.view.physicalSize = Size(width, 844);
        tester.view.devicePixelRatio = 1;
        tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        addTearDown(tester.view.resetPadding);
        final api = _ScopedExtensionApi();
        api.sources = [
          _providerSource('compatible', 'OpenAI Compatible 团队工作空间（上海）'),
          _providerSource('second', '备用开发 Provider'),
        ];
        final key = GlobalKey();
        await _pump(
          tester,
          api,
          theme: entry.value,
          scale: width == 320 ? 2 : 1,
          repaintKey: key,
        );
        final anchor = find.byKey(const ValueKey('extension-source-selector'));
        final anchorRect = tester.getRect(anchor);
        expect(
          anchorRect.top,
          greaterThanOrEqualTo(
            tester.getRect(find.byType(AppFloatingAppBar)).bottom + 12,
          ),
        );
        expect(
          tester.getRect(find.byType(ExtensionCategoryBar)).top,
          greaterThanOrEqualTo(anchorRect.bottom + 10),
        );
        expect(anchorRect.left, greaterThanOrEqualTo(16));
        expect(anchorRect.right, lessThanOrEqualTo(width - 16));
        await captureSettingsReview(
          tester,
          key,
          'extensions-page-${entry.key}-${width.toInt()}',
        );
        await tester.tap(anchor);
        await tester.pumpAndSettle();
        await captureSettingsReview(
          tester,
          key,
          'extensions-page-${entry.key}-${width.toInt()}-menu',
        );
        expect(tester.takeException(), isNull);
      });
    }
  }

  testWidgets('兼容 Provider 来源使用 Codex 插件界面并绑定自身配置', (tester) async {
    final api = _ScopedExtensionApi();
    await _pump(tester, api);
    expect(find.text('Compatible Codex'), findsWidgets);
    expect(api.selectedProvider, 'compatible');
    expect(api.pluginsCalls, 1);
    expect(api.runtimeCalls, isEmpty);
  });

  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('扩展中心展示五个分类并按需加载当前分类', (tester) async {
    final api = _FakeExtensionApi();
    await _pump(tester, api);

    expect(find.text('Skills'), findsOneWidget);
    expect(find.text('插件'), findsOneWidget);
    expect(find.text('Apps'), findsOneWidget);
    expect(find.text('MCP'), findsOneWidget);
    expect(find.text('Hooks'), findsOneWidget);
    expect(find.text('Systematic Debugging'), findsOneWidget);
    expect(api.skillsCalls, 1);
    expect(api.pluginsCalls, 0);

    await tester.tap(find.byKey(const ValueKey('extension-category-plugins')));
    await tester.pumpAndSettle();

    expect(find.text('Official Plugin'), findsOneWidget);
    expect(find.textContaining('Git'), findsOneWidget);
    expect(find.textContaining('本地 1.1.0 · 最新 1.2.0'), findsOneWidget);
    expect(api.pluginsCalls, 1);
    expect(api.pluginsWorkspacePath, '/data/project');
  });

  testWidgets('各扩展分类展示运行状态并支持 MCP 手动刷新', (tester) async {
    final api = _FakeExtensionApi();
    await _pump(tester, api);

    await tester.tap(find.byKey(const ValueKey('extension-category-apps')));
    await tester.pumpAndSettle();
    expect(find.text('Example App'), findsOneWidget);
    expect(find.text('可调用'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('extension-category-mcp')));
    await tester.pumpAndSettle();
    expect(find.text('Example MCP'), findsOneWidget);
    expect(find.text('OAuth 已连接'), findsOneWidget);

    await tester.tap(find.byTooltip('刷新'));
    await tester.pumpAndSettle();
    expect(api.mcpRefreshCalls, 1);

    await tester.tap(find.byKey(const ValueKey('extension-category-hooks')));
    await tester.pumpAndSettle();
    expect(find.text('quality-check'), findsOneWidget);
    expect(find.text('已启用'), findsOneWidget);
  });

  testWidgets('Apps 空列表区分 API Key 账号、能力不支持和普通空状态', (tester) async {
    final apiKeyApi = _FakeExtensionApi(
      appsResult: const CodexExtensionListModel(
        items: [],
        truncated: false,
        errors: [],
        accountType: 'apiKey',
        emptyReason: 'account_has_no_apps',
      ),
    );
    await _pump(tester, apiKeyApi);
    await tester.tap(find.byKey(const ValueKey('extension-category-apps')));
    await tester.pumpAndSettle();
    expect(find.text('当前 Codex 账号没有可访问的 Apps'), findsOneWidget);
    expect(find.text('Apps 取决于当前 Codex 登录账号和工作区权限'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    final unsupportedApi = _FakeExtensionApi(
      appsResult: const CodexExtensionListModel(
        items: [],
        truncated: false,
        errors: [],
        supported: false,
        emptyReason: 'unsupported',
      ),
    );
    await _pump(tester, unsupportedApi);
    await tester.tap(find.byKey(const ValueKey('extension-category-apps')));
    await tester.pumpAndSettle();
    expect(find.text('当前 Codex 不支持 Apps'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await _pump(
      tester,
      _FakeExtensionApi(
        appsResult: const CodexExtensionListModel(
          items: [],
          truncated: false,
          errors: [],
          emptyReason: 'no_apps',
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('extension-category-apps')));
    await tester.pumpAndSettle();
    expect(find.text('当前没有可用的 Apps'), findsOneWidget);
  });

  testWidgets('扩展搜索和窄屏布局不会溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await _pump(tester, _FakeExtensionApi());
    await tester.enterText(find.byType(TextField), 'missing');
    await tester.pump(const Duration(milliseconds: 220));

    expect(find.text('没有找到 Skill'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('扩展窄屏双倍字号和键盘下仍可搜索并滚动列表', (tester) async {
    tester.view.physicalSize = const Size(320, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await _pump(tester, _FakeExtensionApi());
    // 系统键盘出现后，筛选头允许滚出视口，扩展仍由内层列表懒构建。
    tester.view.viewInsets = const FakeViewPadding(bottom: 280);
    addTearDown(tester.view.resetViewInsets);
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byType(TextField));
    await tester.enterText(find.byType(TextField), 'systematic');
    await tester.pumpAndSettle();
    await tester.drag(find.byType(NestedScrollView), const Offset(0, -450));
    await tester.pumpAndSettle();
    expect(find.text('Systematic Debugging').hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('扩展中心按来源展示 DSH、PI Agent 与 Claude Code 能力', (tester) async {
    final api = _FakeExtensionApi(sources: _runtimeSources);
    await _pump(tester, api);

    expect(find.text('扩展能力'), findsOneWidget);
    expect(find.text('Codex（Gateway 环境）'), findsOneWidget);

    await _selectSource(tester, '本机 DSH');
    expect(find.text('Agent 模式'), findsOneWidget);
    expect(find.text('Apps'), findsNothing);
    expect(find.text('DSH Plugin'), findsOneWidget);

    await tester.tap(
      find.byKey(const ValueKey('extension-category-agent-presets')),
    );
    await tester.pumpAndSettle();
    expect(find.text('创造模式'), findsOneWidget);

    await _selectSource(tester, '本机 PI');
    expect(find.text('Extensions'), findsOneWidget);
    expect(find.text('提示词'), findsOneWidget);
    expect(find.text('PI Extension'), findsOneWidget);

    await _selectSource(tester, 'Claude 工作区');
    expect(find.text('Agents'), findsOneWidget);
    expect(find.text('MCP'), findsOneWidget);
    expect(find.text('/review'), findsOneWidget);
    expect(find.textContaining('全局'), findsWidgets);
    expect(api.runtimeCalls, contains('claude-code:claude-1/skills'));

    await tester.tap(find.byKey(const ValueKey('extension-category-agents')));
    await tester.pumpAndSettle();
    expect(find.text('reviewer'), findsOneWidget);
    expect(find.textContaining('模型 sonnet'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('extension-category-mcp')));
    await tester.pumpAndSettle();
    expect(find.text('github'), findsOneWidget);
    expect(find.textContaining('需要授权'), findsOneWidget);
  });

  testWidgets('刷新后已删除的来源自动回退到 Codex', (tester) async {
    final api = _FakeExtensionApi(sources: _runtimeSources);
    await _pump(tester, api);
    await _selectSource(tester, '本机 DSH');
    expect(find.text('DSH Plugin'), findsOneWidget);

    api.sources = const [_codexSource];
    await tester.tap(find.byTooltip('刷新'));
    await tester.pumpAndSettle();

    expect(find.text('Codex（Gateway 环境）'), findsOneWidget);
    expect(find.text('Systematic Debugging'), findsOneWidget);
    expect(find.text('DSH Plugin'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('英文模式本地化 Codex Gateway 来源', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    await _pump(tester, _FakeExtensionApi());

    expect(find.text('Codex (Gateway environment)'), findsOneWidget);
    expect(find.text('Codex（Gateway 环境）'), findsNothing);
  });
}

Future<void> _selectSource(WidgetTester tester, String sourceName) async {
  await tester.tap(find.byKey(const ValueKey('extension-source-selector')));
  await tester.pumpAndSettle();
  await tester.tap(find.text(sourceName).last);
  await tester.pumpAndSettle();
}

Future<void> _pump(
  WidgetTester tester,
  _FakeExtensionApi api, {
  ThemeData? theme,
  double? scale,
  GlobalKey? repaintKey,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: theme,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: scale == null ? null : TextScaler.linear(scale)),
        child: repaintKey == null
            ? child!
            : RepaintBoundary(key: repaintKey, child: child!),
      ),
      home: CodexExtensionsScreen(
        config: _config,
        workspacePath: '/data/project',
        gatewayApi: api,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _FakeExtensionApi extends GatewayApi {
  _FakeExtensionApi({
    this.appsResult = _appsResult,
    this.sources = const [_codexSource],
  });

  final CodexExtensionListModel<CodexAppModel> appsResult;
  List<ExtensionSourceModel> sources;
  int sourcesCalls = 0;
  int skillsCalls = 0;
  int pluginsCalls = 0;
  int mcpRefreshCalls = 0;
  String? pluginsWorkspacePath;
  final List<String> runtimeCalls = [];

  @override
  Future<List<ExtensionSourceModel>> fetchExtensionSources(
    AuthConfig config,
  ) async {
    sourcesCalls++;
    return sources;
  }

  @override
  Future<RuntimeExtensionListModel> fetchRuntimeExtensions(
    AuthConfig config, {
    required String sourceId,
    required String category,
    String? workspacePath,
    bool refresh = false,
  }) async {
    runtimeCalls.add('$sourceId/$category');
    final item = switch ('$sourceId/$category') {
      'deepseek-harness:dsh-1/plugins' => const RuntimeExtensionItemModel(
        kind: 'deepseek-plugin',
        id: 'dsh-plugin',
        name: 'dsh-plugin',
        displayName: 'DSH Plugin',
        description: '已由 Harness 加载',
        enabled: true,
      ),
      'deepseek-harness:dsh-1/agent-presets' => const RuntimeExtensionItemModel(
        kind: 'deepseek-agent-preset',
        id: 'creator',
        name: '创造模式',
        displayName: '创造模式',
        description: '适合创作任务',
        isDefault: true,
        authorable: true,
      ),
      'claude-code:claude-1/skills' => const RuntimeExtensionItemModel(
        kind: 'claude-skill',
        id: 'skill:global:review',
        name: 'review',
        displayName: '/review',
        description: '审查当前改动',
        scope: 'global',
        modelInvocable: true,
      ),
      'claude-code:claude-1/agents' => const RuntimeExtensionItemModel(
        kind: 'claude-agent',
        id: 'agent:reviewer',
        name: 'reviewer',
        description: '代码审查',
        scope: 'global',
        model: 'sonnet',
      ),
      'claude-code:claude-1/mcp' => const RuntimeExtensionItemModel(
        kind: 'claude-mcp',
        id: 'mcp:global:github',
        name: 'github',
        scope: 'global',
        status: 'needs-auth',
        enabled: true,
      ),
      'pi-agent:pi-1/extensions' => const RuntimeExtensionItemModel(
        kind: 'pi-extension',
        id: 'pi-extension',
        name: 'PI Extension',
        displayName: 'PI Extension',
        scope: 'workspace',
      ),
      _ => RuntimeExtensionItemModel(
        kind: 'runtime-status',
        id: '$sourceId:status',
        name: sourceId,
        displayName: sourceId,
        description: '当前使用独立运行配置，未加载本机或工作区扩展。',
        status: 'isolated',
      ),
    };
    return RuntimeExtensionListModel(
      sourceId: sourceId,
      category: category,
      mode: category == 'status'
          ? ExtensionCategoryMode.unavailable
          : ExtensionCategoryMode.read,
      items: [item],
      truncated: false,
      errors: const [],
      statusMessage: category == 'status' ? '当前使用独立运行配置，未加载本机或工作区扩展。' : null,
    );
  }

  @override
  Future<CodexExtensionListModel<CodexSkillModel>> fetchCodexSkills(
    AuthConfig config, {
    required String workspacePath,
    bool refresh = false,
  }) async {
    skillsCalls += 1;
    return const CodexExtensionListModel(
      items: [
        CodexSkillModel(
          id: 'skill-1',
          name: 'systematic-debugging',
          displayName: 'Systematic Debugging',
          description: 'Debug carefully',
          enabled: true,
          scope: 'user',
          dependencies: [],
        ),
      ],
      truncated: false,
      errors: [],
    );
  }

  @override
  Future<CodexExtensionListModel<CodexPluginModel>> fetchCodexPlugins(
    AuthConfig config, {
    String? workspacePath,
    bool refresh = false,
  }) async {
    pluginsCalls += 1;
    pluginsWorkspacePath = workspacePath;
    return const CodexExtensionListModel(
      items: [
        CodexPluginModel(
          id: 'plugin-1',
          name: 'official-plugin',
          displayName: 'Official Plugin',
          marketplaceName: 'Official',
          installed: false,
          enabled: false,
          installPolicy: 'AVAILABLE',
          capabilities: ['skills'],
          keywords: [],
          version: '1.2.0',
          localVersion: '1.1.0',
          sourceType: 'git',
        ),
      ],
      truncated: false,
      errors: [],
    );
  }

  @override
  Future<CodexExtensionListModel<CodexAppModel>> fetchCodexApps(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    return appsResult;
  }

  @override
  Future<CodexExtensionListModel<CodexMcpServerModel>> fetchCodexMcpServers(
    AuthConfig config,
  ) async {
    return _mcpResult;
  }

  @override
  Future<CodexExtensionListModel<CodexMcpServerModel>> refreshCodexMcpServers(
    AuthConfig config,
  ) async {
    mcpRefreshCalls += 1;
    return _mcpResult;
  }

  @override
  Future<CodexExtensionListModel<CodexHookModel>> fetchCodexHooks(
    AuthConfig config, {
    required String workspacePath,
    bool refresh = false,
  }) async {
    return const CodexExtensionListModel(
      items: [
        CodexHookModel(
          id: 'hook-1',
          name: 'quality-check',
          eventName: 'afterTool',
          handlerType: 'command',
          enabled: true,
          managed: true,
          source: 'plugin',
          trustStatus: 'trusted',
          timeoutSec: 10,
        ),
      ],
      truncated: false,
      errors: [],
    );
  }
}

ExtensionSourceModel _providerSource(String id, String name) =>
    ExtensionSourceModel(
      sourceId: 'codex:$id',
      providerId: id,
      providerType: 'openai-compatible',
      runtime: ExtensionRuntimeType.codex,
      displayName: name,
      enabled: true,
      availability: ExtensionSourceAvailability.available,
      categories: _codexSource.categories,
    );

const _mcpResult = CodexExtensionListModel<CodexMcpServerModel>(
  items: [
    CodexMcpServerModel(
      name: 'example-mcp',
      title: 'Example MCP',
      authStatus: 'oAuth',
      toolCount: 3,
      resourceCount: 1,
    ),
  ],
  truncated: false,
  errors: [],
);

const _appsResult = CodexExtensionListModel<CodexAppModel>(
  items: [
    CodexAppModel(
      id: 'app-1',
      name: 'Example App',
      isAccessible: true,
      isEnabled: true,
      runtimeEnabled: true,
      callable: true,
      pluginDisplayNames: ['Official Plugin'],
    ),
  ],
  truncated: false,
  errors: [],
);

const _runtimeSources = [
  _codexSource,
  ExtensionSourceModel(
    sourceId: 'deepseek-harness:dsh-1',
    providerId: 'dsh-1',
    providerType: 'deepseek-harness',
    runtime: ExtensionRuntimeType.deepSeekHarness,
    displayName: '本机 DSH',
    enabled: true,
    availability: ExtensionSourceAvailability.available,
    categories: [
      ExtensionCategoryModel(
        id: 'plugins',
        label: '插件',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: false,
      ),
      ExtensionCategoryModel(
        id: 'agent-presets',
        label: 'Agent 模式',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: false,
      ),
      ExtensionCategoryModel(
        id: 'skills',
        label: 'Skills',
        mode: ExtensionCategoryMode.contextRequired,
        requiresWorkspace: true,
      ),
    ],
  ),
  ExtensionSourceModel(
    sourceId: 'pi-agent:pi-1',
    providerId: 'pi-1',
    providerType: 'pi-agent',
    runtime: ExtensionRuntimeType.piAgent,
    displayName: '本机 PI',
    enabled: true,
    availability: ExtensionSourceAvailability.available,
    categories: [
      ExtensionCategoryModel(
        id: 'extensions',
        label: 'Extensions',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: true,
      ),
      ExtensionCategoryModel(
        id: 'skills',
        label: 'Skills',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: true,
      ),
      ExtensionCategoryModel(
        id: 'prompts',
        label: '提示词',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: true,
      ),
    ],
  ),
  ExtensionSourceModel(
    sourceId: 'claude-code:claude-1',
    providerId: 'claude-1',
    providerType: 'claude-code',
    runtime: ExtensionRuntimeType.claudeCode,
    displayName: 'Claude 工作区',
    enabled: true,
    availability: ExtensionSourceAvailability.available,
    categories: [
      ExtensionCategoryModel(
        id: 'skills',
        label: 'Skills',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: true,
      ),
      ExtensionCategoryModel(
        id: 'agents',
        label: 'Agents',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: true,
      ),
      ExtensionCategoryModel(
        id: 'mcp',
        label: 'MCP',
        mode: ExtensionCategoryMode.read,
        requiresWorkspace: true,
      ),
    ],
  ),
];

const _codexSource = ExtensionSourceModel(
  sourceId: ExtensionSourceModel.codexSourceId,
  runtime: ExtensionRuntimeType.codex,
  displayName: 'Codex（Gateway 环境）',
  enabled: true,
  availability: ExtensionSourceAvailability.available,
  categories: [
    ExtensionCategoryModel(
      id: 'plugins',
      label: '插件',
      mode: ExtensionCategoryMode.manage,
      requiresWorkspace: true,
    ),
    ExtensionCategoryModel(
      id: 'skills',
      label: 'Skills',
      mode: ExtensionCategoryMode.manage,
      requiresWorkspace: true,
    ),
    ExtensionCategoryModel(
      id: 'apps',
      label: 'Apps',
      mode: ExtensionCategoryMode.read,
      requiresWorkspace: false,
    ),
    ExtensionCategoryModel(
      id: 'mcp',
      label: 'MCP',
      mode: ExtensionCategoryMode.manage,
      requiresWorkspace: false,
    ),
    ExtensionCategoryModel(
      id: 'hooks',
      label: 'Hooks',
      mode: ExtensionCategoryMode.read,
      requiresWorkspace: true,
    ),
  ],
);

class _ScopedExtensionApi extends _FakeExtensionApi {
  _ScopedExtensionApi()
    : super(
        sources: const [
          ExtensionSourceModel(
            sourceId: 'codex:compatible',
            providerId: 'compatible',
            providerType: 'openai-compatible',
            runtime: ExtensionRuntimeType.codex,
            displayName: 'Compatible Codex',
            enabled: true,
            availability: ExtensionSourceAvailability.available,
            categories: [
              ExtensionCategoryModel(
                id: 'plugins',
                label: '插件',
                mode: ExtensionCategoryMode.manage,
                requiresWorkspace: false,
              ),
            ],
          ),
        ],
      );
  String? selectedProvider;
  @override
  GatewayApi forProvider(String? id) {
    selectedProvider = id;
    return this;
  }
}

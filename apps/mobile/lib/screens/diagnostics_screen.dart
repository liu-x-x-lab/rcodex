import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/auth_config.dart';
import '../models/diagnostics_info.dart';
import '../widgets/gateway_connection_path_status.dart';
import '../widgets/settings_ui.dart';
import '../widgets/diagnostics_runtime_panel.dart';
import '../widgets/diagnostics_connection_panel.dart';
import '../widgets/app_toast.dart';
import '../widgets/app_dialog.dart';
import '../features/settings/state/diagnostics_controller.dart';
import '../di/app_scope.dart';
part '../features/settings/ui/diagnostics_probe_card.dart';

class DiagnosticsScreen extends StatefulWidget {
  const DiagnosticsScreen({
    super.key,
    required this.config,
    required this.connectionLabel,
    required this.lastRefreshAt,
    this.gatewayApi = const GatewayApi(),
    this.namespaceId,
    this.spaceName,
    this.connectionQuality,
    this.p2pProbeService,
    this.p2pTunnelService,
  });

  final AuthConfig config;
  final String connectionLabel;
  final DateTime? lastRefreshAt;
  final GatewayApi gatewayApi;
  final String? namespaceId, spaceName;
  final GatewayConnectionQuality? connectionQuality;
  final P2pProbeService? p2pProbeService;
  final P2pTunnelService? p2pTunnelService;

  @override
  State<DiagnosticsScreen> createState() => _DiagnosticsScreenState();
}

class _DiagnosticsScreenState extends State<DiagnosticsScreen> {
  late DiagnosticsController _c;
  void _bind() {
    final deps = AppScope.read(context);
    _c = DiagnosticsController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      quality: widget.connectionQuality ?? deps.connectionQuality,
      p2pTunnel: widget.p2pTunnelService ?? deps.p2pTunnel,
      p2pService:
          widget.p2pProbeService ??
          P2pProbeService(gatewayApi: widget.gatewayApi),
      pathTracker: deps.connectionPathTracker,
    );
    _c.loadDiagnostics();
    _c.loadAppVersion();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(covariant DiagnosticsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.gatewayApi != widget.gatewayApi ||
        oldWidget.p2pProbeService != widget.p2pProbeService ||
        oldWidget.p2pTunnelService != widget.p2pTunnelService ||
        oldWidget.connectionQuality != widget.connectionQuality) {
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _previewSummary() async {
    final summary = _c.summary();
    final copy = await showDialog<bool>(
      context: context,
      builder: (context) => AppDialog(
        icon: Icons.description_outlined,
        title: Text(context.tr('诊断摘要（已脱敏）')),
        content: ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 420, maxWidth: 560),
          child: SingleChildScrollView(child: SelectableText(summary)),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(context.tr('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(context.tr('复制摘要')),
          ),
        ],
      ),
    );
    if (!mounted || copy != true) return;
    try {
      await Clipboard.setData(ClipboardData(text: summary));
      if (mounted) {
        AppToast.showSuccess(context, context.tr('诊断摘要已复制'));
      }
    } catch (_) {
      if (mounted) {
        AppToast.showError(context, context.tr('复制失败，请重试'));
      }
    }
  }

  Future<void> _probe() async {
    if (widget.config.isDemo) {
      AppToast.show(context, demoUnavailableMessage());
      return;
    }
    await _c.runP2pProbe();
  }

  String _formatTimeLabel(String value) {
    final dateTime = DateTime.tryParse(value);
    if (dateTime == null) {
      return AppText.current('时间未知');
    }

    final local = dateTime.toLocal();
    return '${local.year}-${local.month.toString().padLeft(2, '0')}-'
        '${local.day.toString().padLeft(2, '0')} '
        '${local.hour.toString().padLeft(2, '0')}:'
        '${local.minute.toString().padLeft(2, '0')}';
  }

  Widget _buildMetaCard(BuildContext context) {
    final diagnostics = _c.diagnostics;
    if (diagnostics == null) {
      return const SizedBox.shrink();
    }

    return Padding(
      padding: const EdgeInsets.all(2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SettingsSectionLabel(context.tr('连接诊断')),
          SettingsPanel(
            children: [
              _MetaLine(
                icon: Icons.dns_outlined,
                label: context.tr('服务端名称'),
                value: diagnostics.gatewayName,
              ),
              _MetaLine(
                icon: Icons.info_outline_rounded,
                label: context.tr('服务端版本'),
                value: diagnostics.gatewayVersion,
              ),
              _MetaLine(
                icon: Icons.link_rounded,
                label: context.tr('服务端地址'),
                value: widget.config.baseUrl,
              ),
              _MetaLine(
                icon: Icons.account_circle_outlined,
                label: context.tr('当前账号'),
                value: widget.config.username,
              ),
              _MetaLine(
                icon: Icons.forum_outlined,
                label: context.tr('会话状态'),
                value: SessionText.diagnosticsSessionStatus(
                  total: diagnostics.sessionCount,
                  running: diagnostics.runningCount,
                  pendingApproval: diagnostics.pendingApprovalCount,
                ),
              ),
              _MetaLine(
                icon: Icons.lock_outline_rounded,
                label: context.tr('会话锁'),
                value: diagnostics.sessionRuntime.turnLock.lockedCount == 0
                    ? context.tr('无排他中的继续请求')
                    : SessionText.exclusiveContinueRequests(
                        diagnostics.sessionRuntime.turnLock.lockedCount,
                      ),
              ),
              for (final provider in diagnostics.agentProviders.items)
                _MetaLine(
                  icon: Icons.smart_toy_outlined,
                  label: provider.displayName,
                  value: _providerStatusLabel(context, provider),
                ),
              _MetaLine(
                icon: Icons.refresh_rounded,
                label: context.tr('最近刷新'),
                value: widget.lastRefreshAt == null
                    ? context.tr('尚未成功刷新')
                    : _formatTimeLabel(widget.lastRefreshAt!.toIso8601String()),
              ),
              _MetaLine(
                icon: Icons.schedule_rounded,
                label: context.tr('诊断时间'),
                value: _formatTimeLabel(diagnostics.timestamp),
              ),
            ],
          ),
        ],
      ),
    );
  }

  String _providerStatusLabel(
    BuildContext context,
    AgentProviderDiagnosticModel provider,
  ) {
    if (!provider.enabled) {
      return context.tr('未启用');
    }
    final label = switch (provider.status) {
      'ready' => context.tr('配置完整'),
      'needs-config' => context.tr('需要配置'),
      'on-demand' => context.tr('首次使用时准备'),
      _ => context.tr('状态未知'),
    };
    final message = provider.message?.trim() ?? '';
    return message.isEmpty ? label : '$label · $message';
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    final latency = _c.quality.snapshot(widget.config).latestLatencyMs;
    final verdict = context.tr(
      _c.errorMessage != null
          ? '连接异常'
          : _c.diagnostics == null
          ? '等待确认'
          : '连接正常',
    );
    final isInitialLoading =
        _c.loading && _c.diagnostics == null && _c.errorMessage == null;

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('连接诊断')),
        actions: [
          IconButton(
            key: const ValueKey('diagnostics-copy-summary'),
            tooltip: context.tr('复制诊断报告'),
            onPressed: _previewSummary,
            icon: const Icon(Icons.copy_all_outlined),
          ),
          IconButton(
            tooltip: context.tr('重新检测'),
            onPressed: _c.loading ? null : _c.loadDiagnostics,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: isInitialLoading
          ? SettingsLoadingState(label: context.tr('正在准备服务诊断'))
          : SettingsPageBody(
              onRefresh: _c.loadDiagnostics,
              children: [
                if (_c.errorMessage != null && _c.diagnostics == null)
                  SettingsErrorState(
                    title: context.tr('当前无法读取服务端诊断信息'),
                    message: _c.errorMessage,
                    onRetry: _c.loading ? null : _c.loadDiagnostics,
                    icon: Icons.medical_information_outlined,
                  )
                else if (_c.errorMessage != null)
                  SettingsNotice(
                    message: context.tr('刷新失败，当前显示上次读取的数据。'),
                    tone: SettingsNoticeTone.warning,
                  )
                else
                  const SizedBox.shrink(),
                SettingsSectionLabel(
                  [
                    verdict,
                    widget.connectionLabel,
                    if (latency != null) '$latency ms',
                  ].join(' · '),
                ),
                SettingsPanel(
                  children: [
                    SettingsInfoRow(
                      icon: Icons.workspaces_outline,
                      title: context.tr('当前空间'),
                      value: widget.spaceName ?? widget.config.baseUrl,
                    ),
                    ListenableBuilder(
                      listenable: _c.pathTracker,
                      builder: (context, _) {
                        final tracker = _c.pathTracker;
                        return SettingsInfoRow(
                          icon: Icons.link,
                          title: context.tr('连接通道'),
                          value: tracker.matches(widget.config)
                              ? gatewayConnectionPathLabel(tracker.value.kind)
                              : widget.connectionLabel,
                        );
                      },
                    ),
                    if (_c.diagnostics case final data?) ...[
                      SettingsInfoRow(
                        icon: Icons.dns_outlined,
                        title: context.tr('服务端版本'),
                        subtitle: data.gatewayName.trim().isEmpty
                            ? null
                            : data.gatewayName.trim(),
                        subtitleMaxLines: 1,
                        value: data.gatewayVersion.trim().isEmpty
                            ? '—'
                            : 'v${data.gatewayVersion.trim().replaceFirst(RegExp(r'^[vV]+'), '')}',
                      ),
                      SettingsInfoRow(
                        icon: Icons.play_circle_outline,
                        title: context.tr('活跃会话'),
                        value: data.runningCount.toString(),
                      ),
                    ],
                  ],
                ),
                const SettingsSectionGap(),
                SettingsDisclosure(
                  title: Text(context.tr('高级网络与服务端详情')),
                  children: [
                    _buildMetaCard(context),
                    _buildP2pProbeCard(context),
                    DiagnosticsConnectionPanel(
                      config: widget.config,
                      quality: _c.quality,
                    ),
                    if (_c.diagnostics != null)
                      DiagnosticsRuntimePanel(
                        health: _c.diagnostics?.serverHealth,
                        clients: _c.diagnostics?.clients,
                      ),
                    const SettingsPreferenceSwitch(),
                  ],
                ),
              ],
            ),
    );
  }
}

class _MetaLine extends StatelessWidget {
  const _MetaLine({
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return SettingsInfoRow(icon: icon, title: label, value: value);
  }
}

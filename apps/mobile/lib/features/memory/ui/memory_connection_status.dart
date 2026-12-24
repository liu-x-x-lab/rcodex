part of 'memory_entry_sheets.dart';

class MemoryConnectionStatus extends StatefulWidget {
  const MemoryConnectionStatus({
    super.key,
    required this.config,
    required this.gatewayApi,
  });

  final AuthConfig config;
  final MemoryApi gatewayApi;

  @override
  State<MemoryConnectionStatus> createState() => _MemoryConnectionStatusState();
}

class _MemoryConnectionStatusState extends State<MemoryConnectionStatus> {
  bool _loading = true;
  bool _testing = false;
  String? _error;
  OpenVikingComponentSnapshotModel? _snapshot;
  OpenVikingTestResultModel? _testResult;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final snap = await MemoryEntryController(
        widget.gatewayApi,
        widget.config,
      ).probe();
      if (!mounted) return;
      setState(() {
        _snapshot = snap;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  Future<void> _testConnection() async {
    if (_testing) return;
    setState(() => _testing = true);
    try {
      final result = await MemoryEntryController(
        widget.gatewayApi,
        widget.config,
      ).test();
      if (!mounted) return;
      setState(() {
        _testResult = result;
        _testing = false;
      });
      if (result.healthy) {
        AppToast.showSuccess(
          context,
          BotMemoryText.memoryOpenVikingConnected(result.latencyMs),
        );
      } else {
        AppToast.showError(context, context.tr('连接异常'));
      }
    } catch (error) {
      if (!mounted) return;
      setState(() => _testing = false);
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final snap = _snapshot;

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('连接状态'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              FilledButton.tonalIcon(
                key: const ValueKey('openviking-test-button'),
                onPressed: _testing || _loading
                    ? null
                    : () => unawaited(_testConnection()),
                icon: _testing
                    ? const SizedBox.square(
                        dimension: 14,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.network_check_rounded, size: 16),
                label: Text(context.tr(_testing ? '检测中…' : '测试连通')),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (_loading && snap == null)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_error != null && snap == null)
            SettingsNotice(
              title: context.tr('读取组件状态失败'),
              message: _error!,
              tone: SettingsNoticeTone.danger,
            )
          else if (snap != null) ...[
            if (!snap.enabled)
              SettingsNotice(
                title: context.tr('长期记忆服务未启用，当前为本地模式'),
                message: context.tr('在电脑端控制台启用长期记忆后即可跨设备同步。'),
                tone: SettingsNoticeTone.info,
              )
            else
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: tokens.surfaceSoft,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr(snap.status == 'healthy' ? '已连接' : '连接异常'),
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 4),
                    if (snap.baseUrl.isNotEmpty)
                      Text(
                        BotMemoryText.memoryOpenVikingUrlLine(snap.baseUrl),
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    if (snap.version != null)
                      Text(
                        BotMemoryText.memoryOpenVikingVersionLine(snap.version!),
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    if (snap.lastError?.trim().isNotEmpty == true)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          context.tr('连接异常'),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: tokens.danger),
                        ),
                      ),
                  ],
                ),
              ),
          ],
          if (_testResult != null) ...[
            const SizedBox(height: 10),
            SettingsNotice(
              title: _testResult!.healthy
                  ? BotMemoryText.memoryOpenVikingTestPassed(_testResult!.latencyMs)
                  : context.tr('连通测试失败'),
              message: context.tr(_testResult!.healthy ? '已连接' : '连接异常'),
              tone: _testResult!.healthy
                  ? SettingsNoticeTone.success
                  : SettingsNoticeTone.warning,
            ),
          ],
        ],
      ),
    );
  }
}

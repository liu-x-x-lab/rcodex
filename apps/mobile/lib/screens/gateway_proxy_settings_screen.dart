import 'package:flutter/material.dart';
import '../features/settings/state/gateway_proxy_controller.dart';
import '../features/settings/ui/gateway_proxy_form.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/compact_settings_widgets.dart';
import '../widgets/settings_scaffold.dart';

class GatewayProxyRow extends StatefulWidget {
  const GatewayProxyRow({super.key, required this.config, required this.open});
  final AuthConfig config;
  final Future<void> Function(Widget) open;
  @override
  State<GatewayProxyRow> createState() => _GatewayProxyRowState();
}

class _GatewayProxyRowState extends State<GatewayProxyRow> {
  late Future<NetworkProxySettingsModel> snapshot = _load();
  Future<NetworkProxySettingsModel> _load() =>
      const GatewayApi().fetchSystemProxySettings(widget.config);
  @override
  Widget build(BuildContext context) => FutureBuilder(
    future: snapshot,
    builder: (context, result) {
      final mode = result.data?.mode;
      return CompactSettingsRow(
        icon: Icons.lan_outlined,
        title: context.tr('网络代理'),
        trailingLabel: mode == null
            ? null
            : context.tr(switch (mode) {
                NetworkProxyMode.env => '环境变量',
                NetworkProxyMode.manual => '已启用',
                NetworkProxyMode.off => '未启用',
              }),
        trailingTone: mode == NetworkProxyMode.manual
            ? CompactSettingsStatusTone.ok
            : null,
        onTap: () async {
          await widget.open(GatewayProxySettingsScreen(config: widget.config));
          if (mounted) setState(() => snapshot = _load());
        },
      );
    },
  );
}

class GatewayProxySettingsScreen extends StatefulWidget {
  const GatewayProxySettingsScreen({
    super.key,
    required this.config,
    this.api = const GatewayApi(),
  });
  final AuthConfig config;
  final GatewayApi api;
  @override
  State<GatewayProxySettingsScreen> createState() =>
      _GatewayProxySettingsScreenState();
}

class _GatewayProxySettingsScreenState
    extends State<GatewayProxySettingsScreen> {
  late Future<NetworkProxySettingsModel> load = _fetch();
  Future<NetworkProxySettingsModel> _fetch() =>
      widget.api.fetchSystemProxySettings(widget.config);
  @override
  void didUpdateWidget(GatewayProxySettingsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.config != oldWidget.config || widget.api != oldWidget.api) {
      load = _fetch();
    }
  }

  @override
  Widget build(BuildContext context) => SettingsScaffold(
    appBar: AppFloatingAppBar(title: Text(context.tr('网络代理'))),
    body: FutureBuilder(
      key: ObjectKey(load),
      future: load,
      builder: (context, res) {
        if (res.hasError) {
          return Center(
            child: TextButton(
              onPressed: () => setState(() => load = _fetch()),
              child: Text(context.tr('加载失败，点击重试')),
            ),
          );
        }
        if (!res.hasData) {
          return const Center(child: CircularProgressIndicator());
        }
        return GatewayProxyForm(
          config: widget.config,
          api: widget.api,
          initial: res.requireData,
        );
      },
    ),
  );
}

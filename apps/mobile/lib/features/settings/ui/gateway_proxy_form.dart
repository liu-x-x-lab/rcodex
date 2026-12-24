import 'dart:convert';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/settings_ui.dart';
import '../state/gateway_proxy_controller.dart';

class GatewayProxyForm extends StatefulWidget {
  const GatewayProxyForm({
    super.key,
    required this.config,
    required this.api,
    required this.initial,
  });
  final AuthConfig config;
  final GatewayApi api;
  final NetworkProxySettingsModel initial;
  @override
  State<GatewayProxyForm> createState() => _GatewayProxyFormState();
}

class _GatewayProxyFormState extends State<GatewayProxyForm> {
  late NetworkProxySettingsModel saved;
  late NetworkProxyMode mode;
  late bool bypass, relay;
  bool clear = false, visible = false, warning = false, success = false;
  String busy = '', baseline = '';
  String? feedback;
  final http = TextEditingController(),
      https = TextEditingController(),
      all = TextEditingController(),
      overrideUrl = TextEditingController(),
      user = TextEditingController(),
      password = TextEditingController(),
      rules = TextEditingController(),
      target = TextEditingController();
  @override
  void initState() {
    super.initState();
    _restore(widget.initial);
  }

  @override
  void dispose() {
    for (final c in [
      http,
      https,
      all,
      overrideUrl,
      user,
      password,
      rules,
      target,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  void _restore(NetworkProxySettingsModel s) {
    saved = s;
    mode = s.mode;
    bypass = s.bypassPrivateNetworks;
    relay = s.proxyRelayWs;
    http.text = s.httpProxy;
    https.text = s.httpsProxy;
    all.text = s.allProxy;
    overrideUrl.clear();
    user.text = s.auth.username;
    password.clear();
    rules.text = s.noProxy.join(', ');
    visible = clear = false;
    baseline = jsonEncode(input);
  }

  NetworkProxyUpdateInput get input => NetworkProxyUpdateInput(
    mode: mode,
    httpProxy: http.text,
    httpsProxy: https.text,
    allProxy: overrideUrl.text.isEmpty ? all.text : overrideUrl.text,
    username: user.text,
    password: password.text,
    clearAuth: clear,
    noProxy: rules.text
        .split(RegExp(r'[,，\n]'))
        .map((e) => e.trim())
        .where((e) => e.isNotEmpty)
        .toList(),
    bypassPrivateNetworks: bypass,
    proxyRelayWs: relay,
  );
  bool get dirty => jsonEncode(input) != baseline;
  bool _invalid(TextEditingController c) {
    if (c == user) {
      return !clear &&
          user.text.isEmpty &&
          (password.text.isNotEmpty || saved.auth.hasPassword);
    }
    if (c == all &&
        mode == NetworkProxyMode.manual &&
        [all, http, https, overrideUrl].every((e) => e.text.isEmpty)) {
      return true;
    }
    if (c.text.isEmpty || c == password || c == rules) return false;
    final uri = Uri.tryParse(c.text);
    return uri == null ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        RegExp(r'\s').hasMatch(c.text) ||
        !(c == target
                ? ['http', 'https']
                : ['http', 'https', 'socks5', 'socks5h'])
            .contains(uri.scheme) ||
        (uri.hasPort && (uri.port < 1 || uri.port > 65535)) ||
        (c != target &&
            (uri.hasQuery ||
                uri.hasFragment ||
                (uri.path.isNotEmpty && uri.path != '/')));
  }

  bool get blocked =>
      busy.isNotEmpty || [all, http, https, overrideUrl, user].any(_invalid);
  void change(VoidCallback fn) => setState(() {
    fn();
    feedback = null;
  });
  Future<void> run(bool test) async {
    if (blocked || test && _invalid(target)) return;
    change(() => busy = test ? 'test' : 'save');
    try {
      if (test) {
        final r = await widget.api.testSystemProxySettings(
          widget.config,
          draft: input,
          targetUrl: target.text,
        );
        if (!mounted) return;
        success = r.ok;
        feedback = r.ok
            ? '${r.proxyProtocol?.toUpperCase() ?? context.tr("直连")} · HTTP ${r.statusCode} · ${r.latencyMs} ms'
            : [r.message, ?r.hint].join(' — ');
      } else {
        final snapshot = await widget.api.updateSystemProxySettings(
          widget.config,
          input,
        );
        if (!mounted) return;
        _restore(snapshot);
        warning = saved.activeLongLivedRuntimes.isNotEmpty;
        feedback = context.tr('已保存');
        success = true;
      }
    } catch (_) {
      if (mounted) {
        success = false;
        feedback = context.tr('请求失败，请检查网络和代理设置后重试');
      }
    } finally {
      if (mounted) setState(() => busy = '');
    }
  }

  Future<void> _relay(bool value) async {
    final remote = isRelayGatewayForProxy(widget.config);
    if (value && remote) {
      // 只有显式点击「先测试」才发送探测，返回或点遮罩不产生网络请求。
      final yes = await showDialog<bool>(
        context: context,
        builder: (ctx) => AppDialog(
          icon: Icons.warning_amber_rounded,
          title: Text(context.tr('Relay 远程隧道走代理')),
          content: Text(context.tr('代理异常可能导致远程连接中断')),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(context.tr('先测试')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(context.tr('仍要开启')),
            ),
          ],
        ),
      );
      if (!mounted || yes == null) return;
      if (!yes) {
        await run(true);
        return;
      }
    }
    change(() => relay = value);
  }

  Widget field(
    String label,
    TextEditingController c, {
    String? hint,
    String? description,
  }) {
    final secret = c == password;
    return SettingsFormBlock(
      label: context.tr(label),
      description: description,
      child: TextField(
        controller: c,
        enabled: busy.isEmpty && !(clear && (secret || c == user)),
        autocorrect: false,
        enableSuggestions: false,
        obscureText: secret && !visible,
        maxLines: c == rules ? 3 : 1,
        onChanged: (_) => change(() {}),
        decoration: InputDecoration(
          hintText: hint,
          errorMaxLines: 3,
          errorText: _invalid(c)
              ? context.tr(c == user ? '请填写用户名或清除认证' : '请填写有效地址，账号密码请单独填写')
              : null,
          suffixIcon: secret
              ? IconButton(
                  tooltip: context.tr('显示密码'),
                  icon: Icon(visible ? Icons.visibility_off : Icons.visibility),
                  onPressed: () => setState(() => visible = !visible),
                )
              : null,
        ),
      ),
    );
  }

  Widget toggle(String label, bool value, ValueChanged<bool> action) =>
      SettingsSwitchRow(
        icon: Icons.tune_rounded,
        title: context.tr(label),
        value: value,
        enabled: busy.isEmpty,
        onChanged: action,
      );
  @override
  Widget build(BuildContext context) {
    final env = saved.envPreview;
    final summary = [
      if (!clear && (saved.auth.hasPassword || user.text.isNotEmpty))
        context.tr('已配置认证'),
      if (input.noProxy.isNotEmpty)
        '${context.tr("直连规则")} · ${input.noProxy.length}',
      if (relay) 'Relay',
    ].take(2).join(' · ');
    return SettingsDraftGuard(
      dirty: () => dirty,
      busy: busy.isNotEmpty,
      child: SettingsPageBody(
        children: [
          SettingsSectionLabel(context.tr('配置当前网关访问外网的全局代理')),
          if (saved.effectiveSource == 'env')
            SettingsNotice(
              message: [
                context.tr('当前正使用宿主机环境变量代理（只读）'),
                ?env.httpProxyMasked,
                ?env.httpsProxyMasked,
                ?env.allProxyMasked,
              ].join('\n'),
            ),
          if (warning)
            Row(
              children: [
                Expanded(
                  child: SettingsNotice(
                    tone: SettingsNoticeTone.warning,
                    message:
                        '${context.tr("新请求已生效，常驻进程将在下一回合或重启网关后使用新代理")}（${saved.activeLongLivedRuntimes.join("、")}）',
                  ),
                ),
                IconButton(
                  tooltip: context.tr('关闭'),
                  onPressed: () => setState(() => warning = false),
                  icon: const Icon(Icons.close),
                ),
              ],
            ),
          SettingsPanel(
            children: [
              toggle(
                '启用网络代理',
                mode != NetworkProxyMode.off,
                (v) => change(
                  () =>
                      mode = v ? NetworkProxyMode.manual : NetworkProxyMode.off,
                ),
              ),
              field(
                '代理地址',
                all,
                hint: context.tr(
                  'http://127.0.0.1:7890 或 socks5://127.0.0.1:7891',
                ),
              ),
              if (mode == NetworkProxyMode.env)
                TextButton(
                  onPressed: busy.isEmpty
                      ? () => change(() => mode = NetworkProxyMode.manual)
                      : null,
                  child: Text(context.tr('使用手动配置')),
                ),
              if (feedback != null)
                SettingsNotice(
                  tone: success
                      ? SettingsNoticeTone.success
                      : SettingsNoticeTone.danger,
                  message: feedback!,
                ),
              SettingsFormBlock(
                child: Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    OutlinedButton(
                      onPressed: blocked || _invalid(target)
                          ? null
                          : () => run(true),
                      child: Text(context.tr(busy == 'test' ? '测试中' : '测试连通性')),
                    ),
                    FilledButton(
                      onPressed: blocked || !dirty ? null : () => run(false),
                      child: Text(context.tr(busy == 'save' ? '保存中…' : '保存设置')),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsDisclosure(
            maintainState: true,
            title: Text(
              [context.tr('高级设置'), if (summary.isNotEmpty) summary].join(' · '),
            ),
            children: [
              field('HTTP 代理', http, hint: all.text),
              field(
                'HTTPS 代理',
                https,
                hint: http.text.isEmpty ? all.text : http.text,
              ),
              field('ALL / SOCKS5 代理', overrideUrl, hint: all.text),
              field('用户名', user),
              field(
                '密码',
                password,
                hint: saved.auth.hasPassword
                    ? context.tr('已保存密码，留空保持不变')
                    : null,
              ),
              if (saved.auth.hasPassword)
                toggle('清除已保存认证', clear, (v) => change(() => clear = v)),
              toggle('局域网地址直连', bypass, (v) => change(() => bypass = v)),
              field(
                '附加直连域名（NO_PROXY）',
                rules,
                hint: 'internal.company.com, *.corp.local',
                description: context.tr(
                  '目标地址为本机 127.0.0.1 时始终直连；代理地址本身支持本机地址（如 127.0.0.1:7890）。',
                ),
              ),
              toggle('Relay 远程隧道走代理', relay, _relay),
              if (relay)
                SettingsNotice(
                  tone: SettingsNoticeTone.warning,
                  message: context.tr('代理异常可能导致远程连接中断'),
                ),
              field('自定义测试地址', target),
            ],
          ),
        ],
      ),
    );
  }
}

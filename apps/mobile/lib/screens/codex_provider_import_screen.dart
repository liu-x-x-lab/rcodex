import '../features/providers/state/codex_provider_import_controller.dart';
import '../widgets/target_controller_state.dart';
import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';

class CodexProviderImportScreen extends StatefulWidget {
  const CodexProviderImportScreen({
    super.key,
    required this.api,
    required this.config,
  });
  final GatewayApi api;
  final AuthConfig config;
  @override
  State<CodexProviderImportScreen> createState() => _CodexProviderImportState();
}

class _CodexProviderImportState extends State<CodexProviderImportScreen>
    with
        TargetControllerState<
          CodexProviderImportScreen,
          CodexProviderImportController
        > {
  CodexProviderImportController get c => controller;
  @override
  Object identityOf(CodexProviderImportScreen page) => (page.config, page.api);
  @override
  CodexProviderImportController createController() =>
      CodexProviderImportController(
        config: widget.config,
        api: widget.api,
        imported: (value) => Navigator.of(context).pop(value),
      );
  @override
  Widget buildPage(
    BuildContext context,
    CodexProviderImportController c,
  ) => PopScope(
    canPop: !c.saving,
    child: Scaffold(
      appBar: AppBar(title: Text(context.tr('从 Codex 导入'))),
      body: SafeArea(
        top: false,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            SegmentedButton<bool>(
              segments: [
                ButtonSegment(
                  value: false,
                  label: Text(context.tr('Gateway 主机')),
                ),
                ButtonSegment(value: true, label: Text(context.tr('粘贴配置片段'))),
              ],
              selected: {c.paste},
              onSelectionChanged: c.busy
                  ? null
                  : (v) {
                      c.change(() {
                        c.paste = v.first;
                        c.reset();
                      });
                      if (!c.paste) c.request();
                    },
            ),
            if (c.paste)
              TextField(
                controller: c.text,
                enabled: !c.busy,
                minLines: 3,
                maxLines: 7,
                decoration: InputDecoration(
                  labelText: context.tr('粘贴已移除密钥的 TOML 片段'),
                ),
                onChanged: (_) => c.change(c.reset),
              ),
            TextButton.icon(
              onPressed: c.busy ? null : () => c.request(),
              icon: const Icon(Icons.refresh),
              label: Text(context.tr('预览配置')),
            ),
            if (c.busy) const LinearProgressIndicator(),
            for (final r in c.rows)
              ListTile(
                selected: identical(r, c.selected),
                enabled: !c.busy && r['reason'] == '',
                leading: Icon(
                  identical(r, c.selected)
                      ? Icons.radio_button_checked
                      : Icons.radio_button_unchecked,
                ),
                title: Text(
                  '${r['displayName']}${r['active'] == true ? ' (${context.tr('当前')})' : ''}',
                ),
                subtitle: Text(
                  [
                    r['baseUrl'],
                    r['model'],
                    if (r['key'] != r['target'])
                      '${context.tr('另存为')} ${r['target']}',
                    if (r['reason'] != '')
                      r['reason']
                    else
                      context.tr(
                        r['hasKey'] == true ? '同时导入此服务的密钥' : '未导入密钥，可在导入后填写',
                      ),
                  ].where((v) => v != '').join('\n'),
                ),
                onTap: () => c.change(() => c.selected = r),
              ),
            if (c.message != null) Text(context.tr(c.message!)),
            FilledButton(
              onPressed: c.busy || c.selected == null
                  ? null
                  : () => c.request(confirm: true),
              child: Text(context.tr('确认导入')),
            ),
          ],
        ),
      ),
    ),
  );
}

import '../features/workspace/state/directory_picker_controller.dart';
import '../widgets/target_controller_state.dart';
import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/app_floating_bottom_bar.dart';
import '../theme/app_floating_style.dart';
import '../constants/default_paths.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/auth_config.dart';
import '../models/workspace_roots.dart';
import '../widgets/app_toast.dart';

class DirectoryPickerScreen extends StatefulWidget {
  const DirectoryPickerScreen({
    super.key,
    required this.config,
    required this.initialPath,
    this.gatewayApi = const GatewayApi(),
    this.allowedRoots = const [],
    this.defaultRoot = defaultWorkspacePath,
    this.allowAddingRoots = true,
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;
  final String initialPath;
  final List<String> allowedRoots;
  final String defaultRoot;
  final bool allowAddingRoots;

  @override
  State<DirectoryPickerScreen> createState() => _DirectoryPickerScreenState();
}

class _DirectoryPickerScreenState extends State<DirectoryPickerScreen>
    with
        TargetControllerState<
          DirectoryPickerScreen,
          DirectoryPickerController
        > {
  DirectoryPickerController get c => controller;
  @override
  Object identityOf(DirectoryPickerScreen page) => (
    page.config,
    page.gatewayApi,
    page.initialPath,
    Object.hashAll(page.allowedRoots),
    page.defaultRoot,
    page.allowAddingRoots,
  );
  @override
  DirectoryPickerController createController() => DirectoryPickerController(
    config: widget.config,
    gatewayApi: widget.gatewayApi,
    initialPath: widget.initialPath,
    allowedRoots: widget.allowedRoots,
    defaultRoot: widget.defaultRoot,
    allowAddingRoots: widget.allowAddingRoots,
  );
  Future<void> _confirmCurrentPath() async {
    final c = this.c;
    final added = !c.withinRoots;
    final path = await c.confirm();
    if (!mounted ||
        !c.active ||
        path == null ||
        ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    if (added) AppToast.showSuccess(context, context.tr('已自动加入可授权工作区'));
    Navigator.of(context).pop(path);
  }

  @override
  Widget buildPage(BuildContext context, DirectoryPickerController c) {
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(context.trCompact('选择工作区目录')),
        actions: [
          IconButton(
            onPressed:
                c.busy ||
                    (c.parentPath?.isEmpty ?? true) ||
                    c.parentPath == c.currentPath
                ? null
                : () => c.loadDirectory(c.parentPath!),
            icon: const Icon(Icons.arrow_upward),
            tooltip: context.trCompact('上一级'),
          ),
          IconButton(
            onPressed: c.busy ? null : c.openEnteredPath,
            icon: const Icon(Icons.refresh),
            tooltip: context.trCompact('刷新'),
          ),
        ],
      ),
      bottomNavigationBar: AppFloatingBottomBar(
        child: ValueListenableBuilder<TextEditingValue>(
          valueListenable: c.pathController,
          builder: (context, value, _) => FilledButton(
            onPressed:
                c.busy ||
                    !c.listed ||
                    value.text != c.currentPath ||
                    (!c.withinRoots && !widget.allowAddingRoots)
                ? null
                : _confirmCurrentPath,
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(
                AppFloatingStyle.controlHeight,
              ),
              shape: const StadiumBorder(),
            ),
            child: c.submitting
                ? const SizedBox.square(
                    dimension: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Text(
                    SessionText.useCurrentFolder(c.currentPath),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
          ),
        ),
      ),
      body: SafeArea(
        top: false,
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.all(16),
              sliver: SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          TextField(
                            controller: c.pathController,
                            enabled: !c.busy,
                            textInputAction: TextInputAction.go,
                            decoration: InputDecoration(
                              labelText: context.tr('目录路径'),
                              hintText: widget.defaultRoot.trim().isEmpty
                                  ? defaultWorkspacePath
                                  : widget.defaultRoot,
                              suffixIcon: IconButton(
                                tooltip: context.tr('打开目录'),
                                icon: const Icon(Icons.arrow_forward),
                                onPressed: c.busy ? null : c.openEnteredPath,
                              ),
                            ),
                            onSubmitted: (_) => c.openEnteredPath(),
                          ),
                          if (c.roots.roots.isNotEmpty) ...[
                            const SizedBox(height: 12),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: c.roots.roots
                                  .map(
                                    (root) => ChoiceChip(
                                      label: Text(root),
                                      selected:
                                          c.listed &&
                                          c.withinRoots &&
                                          WorkspaceRootsModel.rootCoversPath(
                                            root,
                                            c.currentPath,
                                          ),
                                      onSelected: c.busy
                                          ? null
                                          : (_) => c.loadDirectory(root),
                                    ),
                                  )
                                  .toList(),
                            ),
                          ],
                          if (c.listed && !c.withinRoots) ...[
                            const SizedBox(height: 12),
                            Text(
                              context.tr(
                                widget.allowAddingRoots
                                    ? '该目录尚未授权，选中后将自动加入授权工作区'
                                    : '该目录尚未授权',
                              ),
                            ),
                          ],
                          if (c.truncated) ...[
                            const SizedBox(height: 12),
                            Text(context.tr('仅显示前 500 个子目录，可输入完整路径直达')),
                          ],
                          const SizedBox(height: 12),
                          Align(
                            alignment: Alignment.centerRight,
                            child: Text(
                              SessionText.currentFolder(c.currentPath),
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (c.errorMessage != null) ...[
                      const SizedBox(height: 16),
                      Text(
                        c.errorMessage!,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ],
                    const SizedBox(height: 16),
                    if (c.loading)
                      const Center(
                        child: Padding(
                          padding: EdgeInsets.all(24),
                          child: CircularProgressIndicator(),
                        ),
                      )
                    else if (c.listed && c.entries.isEmpty)
                      Padding(
                        padding: const EdgeInsets.all(18),
                        child: Text(context.tr('当前目录没有子目录。')),
                      ),
                  ],
                ),
              ),
            ),
            // 目录返回数量受服务端约束；这里只创建视口附近的行。
            if (!c.loading && c.entries.isNotEmpty)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                sliver: SliverList.separated(
                  itemCount: c.entries.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (context, index) {
                    final entry = c.entries[index];
                    return ListTile(
                      onTap: c.busy ? null : () => c.loadDirectory(entry.path),
                      leading: const Icon(Icons.folder),
                      title: Text(
                        entry.name,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      subtitle: Text(
                        entry.path,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: const Icon(Icons.chevron_right),
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}

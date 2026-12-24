import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../di/app_scope.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/auth_config.dart';
import '../models/directory_entry.dart';
import '../models/session_change.dart';
import '../models/workspace_file_reference.dart';
import '../widgets/app_anchored_menu.dart';
import '../widgets/app_anchored_menu_items.dart';
import '../widgets/directory_upload.dart';
import '../widgets/app_dialog.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/navigation_guard.dart';
import '../widgets/app_toast.dart';
import '../widgets/remote_content_preview_navigator.dart';
import '../widgets/workspace_git_panel.dart';
import 'session_file_diff_screen.dart';
import '../features/workspace/state/workspace_file_browser_controller.dart';
import '../routing/app_router.dart';
part '../features/workspace/ui/workspace_file_tabs.dart';

enum WorkspaceFileBrowserInitialTab { changes, files, git }

class WorkspaceFileBrowserScreen extends StatefulWidget {
  const WorkspaceFileBrowserScreen({
    super.key,
    required this.config,
    required this.sessionId,
    required this.workspacePath,
    this.initialTab = WorkspaceFileBrowserInitialTab.files,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final String sessionId;
  final String workspacePath;
  final WorkspaceFileBrowserInitialTab initialTab;
  final GatewayApi gatewayApi;

  @override
  State<WorkspaceFileBrowserScreen> createState() =>
      _WorkspaceFileBrowserScreenState();
}

class _WorkspaceFileBrowserScreenState extends State<WorkspaceFileBrowserScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabController;
  bool _gitActive = false;
  UploadDirectory get _target =>
      UploadDirectory.workspace(widget.workspacePath, _c.currentPath);
  int _gitRefreshVersion = 0;
  final AsyncActionGate _openGate = AsyncActionGate();

  late DirectoryUploadController _uploads;
  late WorkspaceFileBrowserController _c;
  void _bind() {
    _c = WorkspaceFileBrowserController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      workspacePath: widget.workspacePath,
      sessionId: widget.sessionId,
      locate: (items, name) =>
          _uploads.locate(items, name, (item) => item.name),
    );
    _uploads = DirectoryUploadController(_c.gatewayApi, widget.config, (
      target,
      name,
      view,
    ) {
      if (!view && _c.requestedPath != target.path) return;
      _c.loadDirectory(target.path, highlight: name);
    }, binding: AppScope.read(context).binding);
    _c.loadDirectory('');
    _c.loadChanges();
  }

  @override
  void initState() {
    super.initState();
    _tabController = TabController(
      length: 3,
      vsync: this,
      initialIndex: widget.initialTab.index,
    );
    _gitActive = _tabController.index == 2;
    _tabController.addListener(_onTabChanged);
    _bind();
  }

  @override
  void didUpdateWidget(covariant WorkspaceFileBrowserScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.gatewayApi != widget.gatewayApi ||
        oldWidget.workspacePath != widget.workspacePath ||
        oldWidget.sessionId != widget.sessionId) {
      _uploads.dispose();
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _uploads.dispose();
    _c.dispose();
    _tabController.dispose();
    super.dispose();
  }

  void _onTabChanged() {
    final active = _tabController.index == 2;
    setState(() => _gitActive = active);
  }

  String _displayPath() =>
      _c.currentPath.isEmpty ? './' : './${_c.currentPath}';

  String _formatSize(int? bytes) {
    if (bytes == null) {
      return '';
    }
    if (bytes < 1024) {
      return '$bytes B';
    }
    final kb = bytes / 1024;
    if (kb < 1024) {
      return '${kb.toStringAsFixed(kb >= 100 ? 0 : 1)} KB';
    }
    final mb = kb / 1024;
    return '${mb.toStringAsFixed(mb >= 100 ? 0 : 1)} MB';
  }

  Future<void> _copyPath(String path) async {
    await Clipboard.setData(ClipboardData(text: path));
    if (!mounted) {
      return;
    }
    AppToast.showSuccess(context, context.tr('已复制路径'));
  }

  void _returnReference(WorkspaceFileReferenceModel reference) {
    Navigator.of(context).pop(reference);
  }

  Future<void> _openFile(DirectoryEntryModel entry) async {
    final owner = _c;
    var closed = false;
    void closeLoading() {
      if (!closed && mounted) {
        closed = true;
        Navigator.of(context, rootNavigator: true).pop();
      }
    }

    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AppDialog(
        title: Row(
          children: [
            const SizedBox(
              width: 22,
              height: 22,
              child: CircularProgressIndicator(strokeWidth: 2.4),
            ),
            const SizedBox(width: 14),
            Flexible(child: Text(context.tr('正在加载文件'))),
          ],
        ),
      ),
    ).whenComplete(() => closed = true);

    try {
      final document = await owner.readFile(entry.path);
      if (!mounted || closed) {
        return;
      }
      closeLoading();
      if (owner != _c) return;
      await openResolvedTextContentPreview(
        context,
        document: document,
        path: entry.path,
        displayTitle: entry.name,
        gatewayConfig: widget.config,
        sessionId: widget.sessionId,
        gatewayApi: _c.gatewayApi,
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      closeLoading();
      if (owner != _c) return;
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  Future<void> _openEntry(BuildContext anchor, DirectoryEntryModel entry) =>
      _openGate.run(() async {
        if (!mounted) return;
        if (entry.isDirectory) {
          await _c.loadDirectory(entry.path);
          return;
        }

        final owner = _c;
        final action = await showAppAnchoredMenu<String>(
          context: anchor,
          menuKey: const ValueKey('workspace-entry-menu'),
          minWidth: 196,
          maxWidth: 248,
          horizontalAlignment: AppAnchoredMenuHorizontalAlignment.end,
          gap: 6,
          builder: (ctx) => AppAnchoredMenuList(
            children: [
              AppAnchoredMenuHeader(entry.name),
              AppAnchoredMenuItem(
                value: 'view',
                icon: const Icon(Icons.visibility_outlined),
                title: ctx.tr('查看'),
              ),
              AppAnchoredMenuItem(
                value: 'reference',
                icon: const Icon(Icons.alternate_email_rounded),
                title: ctx.tr('引用'),
              ),
              AppAnchoredMenuItem(
                value: 'copy',
                icon: const Icon(Icons.copy_rounded),
                title: ctx.tr('复制路径'),
              ),
            ],
          ),
        );

        if (!mounted) {
          return;
        }
        if (owner != _c) return;
        if (action == 'view') {
          await _openFile(entry);
        } else if (action == 'reference') {
          _returnReference(
            WorkspaceFileReferenceModel(
              name: entry.name,
              path: entry.path,
              size: entry.size ?? 0,
              modifiedAt: entry.modifiedAt,
            ),
          );
        } else if (action == 'copy') {
          await _copyPath(entry.path);
        }
      });

  Future<void> _openChangedFile(SessionChangedFileModel file) =>
      _openGate.run(() async {
        if (!mounted) return;
        final owner = _c;
        final reference = await AppRouter.pushPage<WorkspaceFileReferenceModel>(
          context,
          (context) => SessionFileDiffScreen(
            config: widget.config,
            sessionId: widget.sessionId,
            workspacePath: widget.workspacePath,
            file: file,
            gatewayApi: _c.gatewayApi,
          ),
        );
        if (!mounted || owner != _c || reference == null) {
          return;
        }
        _returnReference(reference);
      });

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(context.trCompact('文件')),
        bottom: TabBar(
          controller: _tabController,
          tabs: [
            Tab(text: context.trCompact('改动')),
            Tab(text: context.trCompact('文件')),
            const Tab(text: 'Git'),
          ],
        ),
        actions: [
          if (_tabController.index == 1)
            _uploads.button(
              _target,
              enabled: !_c.loadingDirectory && _c.directoryErrorMessage == null,
            ),
          IconButton(
            onPressed: () {
              if (_tabController.index == 0) {
                _c.loadChanges();
              } else if (_tabController.index == 2) {
                setState(() => _gitRefreshVersion++);
              } else {
                _c.loadDirectory(_c.currentPath);
              }
            },
            icon: const Icon(Icons.refresh_rounded),
            tooltip: context.trCompact('刷新'),
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: TabBarView(
          controller: _tabController,
          children: [
            _buildChangesTab(),
            _buildFilesTab(),
            WorkspaceGitPanel(
              config: widget.config,
              workspacePath: widget.workspacePath,
              gatewayApi: _c.gatewayApi,
              active: _gitActive,
              refreshVersion: _gitRefreshVersion,
            ),
          ],
        ),
      ),
    );
  }
}

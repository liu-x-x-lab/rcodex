import '../features/session_detail/state/session_file_diff_controller.dart';
import '../widgets/target_controller_state.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/session_change.dart';
import '../models/workspace_file_reference.dart';
import '../widgets/app_dialog.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../widgets/app_toast.dart';
import '../widgets/code_document_view.dart';

class SessionFileDiffScreen extends StatefulWidget {
  const SessionFileDiffScreen({
    super.key,
    required this.config,
    required this.sessionId,
    required this.workspacePath,
    required this.file,
    this.gatewayApi = const GatewayApi(),
  });
  final AuthConfig config;
  final String sessionId;
  final String workspacePath;
  final SessionChangedFileModel file;
  final GatewayApi gatewayApi;

  @override
  State<SessionFileDiffScreen> createState() => _SessionFileDiffScreenState();
}

class _SessionFileDiffScreenState extends State<SessionFileDiffScreen>
    with
        SingleTickerProviderStateMixin,
        TargetControllerState<
          SessionFileDiffScreen,
          SessionFileDiffController
        > {
  SessionFileDiffController get c => controller;
  @override
  Object identityOf(SessionFileDiffScreen page) => (
    page.config,
    page.gatewayApi,
    page.sessionId,
    page.workspacePath,
    page.file.path,
    page.file.updatedAt,
    page.file.hasLargeDiff,
  );
  @override
  SessionFileDiffController createController() => SessionFileDiffController(
    config: widget.config,
    gatewayApi: widget.gatewayApi,
    sessionId: widget.sessionId,
    workspacePath: widget.workspacePath,
    file: widget.file,
  );
  late final _tabs = TabController(length: 2, vsync: this);
  @override
  void initState() {
    super.initState();
    _tabs.addListener(_onTabChanged);
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  void _onTabChanged() {
    c.selectTab(_tabs.index);
  }

  @override
  void didUpdateWidget(SessionFileDiffScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    c.selectTab(_tabs.index);
  }

  Future<void> _copyPath() async {
    await Clipboard.setData(ClipboardData(text: widget.file.path));
    if (mounted) AppToast.showSuccess(context, context.tr('已复制路径'));
  }

  void _referenceFile() {
    try {
      Navigator.of(context).pop(
        WorkspaceFileReferenceModel(
          name: widget.file.path.replaceAll('\\', '/').split('/').last,
          path: c.relativePath(),
          size: 0,
          modifiedAt: widget.file.updatedAt?.toIso8601String(),
        ),
      );
    } catch (error) {
      _showError(c.errorText(error));
    }
  }

  void _showError(String error) {
    showDialog<void>(
      context: context,
      builder: (context) => AppDialog(
        title: Text(context.tr('无法读取文件')),
        content: SelectableText(error),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(context.tr('关闭')),
          ),
        ],
      ),
    );
  }

  Widget _status(
    String title, {
    String? error,
    String? action,
    VoidCallback? onAction,
  }) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(context.tr(title), textAlign: TextAlign.center),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              alignment: WrapAlignment.center,
              children: [
                if (error != null)
                  TextButton(
                    onPressed: () => _showError(error),
                    child: Text(context.tr('查看详情')),
                  ),
                if (onAction != null)
                  FilledButton.tonal(
                    onPressed: onAction,
                    child: Text(context.tr(action ?? '重试')),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _diffView() {
    if (!c.diffLoaded) {
      if (c.loadingDiff) {
        return const Center(child: CircularProgressIndicator());
      }
      if (c.diffError != null) {
        return _status('差异加载失败', error: c.diffError, onAction: c.loadDiff);
      }
      return _status('差异较大，可分段阅读', action: '加载差异', onAction: c.loadDiff);
    }
    return Column(
      children: [
        if (c.diffError != null)
          TextButton(
            onPressed: () => _showError(c.diffError!),
            child: Text(context.tr('加载失败，查看详情')),
          ),
        Expanded(
          child: CodeDocumentView(
            key: const ValueKey('diff-reader'),
            content: c.diff,
            path: widget.file.path,
            isDiff: true,
          ),
        ),
        if (c.nextCursor != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
            child: TextButton.icon(
              onPressed: c.loadingDiff
                  ? null
                  : () => c.loadDiff(cursor: c.nextCursor!),
              icon: const Icon(Icons.expand_more_rounded),
              label: Text(context.tr(c.loadingDiff ? '加载中' : '加载更多')),
            ),
          ),
      ],
    );
  }

  Widget _codeView() {
    if (c.loadingCode && c.code == null) {
      return const Center(child: CircularProgressIndicator());
    }
    if (c.codeError != null) {
      return _status(
        '当前文件暂时无法读取，可切回差异查看改动',
        error: c.codeError,
        onAction: c.loadCode,
      );
    }
    if (c.code == null) return const SizedBox.shrink();
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Align(
            alignment: Alignment.centerLeft,
            child: Text(
              context.tr('工作区当前文件'),
              style: Theme.of(context).textTheme.labelSmall,
            ),
          ),
        ),
        if (c.loadingCode) const LinearProgressIndicator(minHeight: 2),
        Expanded(
          child: CodeDocumentView(
            key: const ValueKey('current-code-reader'),
            content: c.code!,
            path: widget.file.path,
          ),
        ),
      ],
    );
  }

  @override
  Widget buildPage(BuildContext context, SessionFileDiffController c) {
    final status = switch (widget.file.status) {
      'added' => '新增',
      'deleted' => '删除',
      'renamed' => '重命名',
      'modified' => '修改',
      _ => '变更',
    };
    final loading = c.tab == 0 ? c.loadingDiff : c.loadingCode;
    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(
          context.trCompact('文件改动'),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          IconButton(
            onPressed: loading
                ? null
                : () {
                    if (_tabs.index == 0) {
                      c.loadDiff();
                    } else {
                      c.loadCode();
                    }
                  },
            icon: const Icon(Icons.refresh_rounded),
            tooltip: context.tr('刷新'),
          ),
          PopupMenuButton<String>(
            tooltip: context.tr('更多'),
            onSelected: (value) {
              if (value == 'copy') {
                _copyPath();
              } else {
                _referenceFile();
              }
            },
            itemBuilder: (context) => [
              PopupMenuItem(value: 'copy', child: Text(context.tr('复制路径'))),
              PopupMenuItem(
                value: 'reference',
                child: Text(context.tr('引用此文件追问')),
              ),
            ],
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 6, 16, 4),
              child: Text(
                widget.file.path,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.titleSmall,
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Text(
                '${context.tr(status)}  +${widget.file.insertions}  −${widget.file.deletions}',
                style: Theme.of(context).textTheme.labelSmall,
              ),
            ),
            TabBar(
              controller: _tabs,
              dividerHeight: 0,
              tabs: [
                Tab(text: context.tr('差异')),
                Tab(text: context.trCompact('当前代码')),
              ],
            ),
            Expanded(
              child: IndexedStack(
                index: c.tab,
                children: [_diffView(), _codeView()],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

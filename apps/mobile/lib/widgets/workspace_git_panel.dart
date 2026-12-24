import 'dart:async';
import 'package:flutter/material.dart';
import '../di/app_scope.dart';
import '../features/workspace/state/document_access.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import 'workspace_git_rows.dart';
import 'workspace_git_list_state.dart';
import 'workspace_git_summary.dart';

class WorkspaceGitPanel extends StatefulWidget {
  const WorkspaceGitPanel({
    super.key,
    required this.config,
    required this.workspacePath,
    required this.active,
    this.gatewayApi = const GatewayApi(),
    this.refreshVersion = 0,
  });
  final AuthConfig config;
  final String workspacePath;
  final bool active;
  final GatewayApi gatewayApi;
  final int refreshVersion;
  @override
  State<WorkspaceGitPanel> createState() => _WorkspaceGitPanelState();
}

class _WorkspaceGitPanelState extends State<WorkspaceGitPanel>
    with AutomaticKeepAliveClientMixin {
  final _scrolls = [ScrollController(), ScrollController()];
  final _gestures = [false, false];
  final _requested = [false, false];
  late WorkspaceGitController _controller;
  bool _files = false;
  int _viewGeneration = 0;
  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _createController();
  }

  void _createController() {
    _controller = WorkspaceGitController(widget.gatewayApi);
    _controller.configure(
      widget.config,
      widget.workspacePath,
      active: widget.active,
    );
    _controller.addListener(_changed);
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void didUpdateWidget(covariant WorkspaceGitPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget.config;
    final current = widget.config;
    final changed =
        oldWidget.workspacePath != widget.workspacePath ||
        old.baseUrl != current.baseUrl ||
        old.token != current.token ||
        old.username != current.username ||
        old.lanBaseUrl != current.lanBaseUrl ||
        old.connectionMode != current.connectionMode ||
        oldWidget.gatewayApi != widget.gatewayApi;
    if (changed) {
      _viewGeneration++;
      _files = false;
      _gestures.fillRange(0, 2, false);
      _requested.fillRange(0, 2, false);
      if (oldWidget.gatewayApi != widget.gatewayApi) {
        _controller.removeListener(_changed);
        _controller.dispose();
        _createController();
      } else {
        _controller.configure(
          current,
          widget.workspacePath,
          active: widget.active,
        );
      }
      AppScope.read(context).binding.addPostFrameCallback((_) {
        if (mounted) _jumpToTop();
      });
    } else {
      _controller.configure(
        current,
        widget.workspacePath,
        active: widget.active,
      );
      if (widget.active && oldWidget.refreshVersion != widget.refreshVersion) {
        unawaited(_refresh());
      }
    }
  }

  void _jumpToTop({bool history = true, bool files = true}) {
    for (var index = 0; index < _scrolls.length; index++) {
      if ((index == 0 ? history : files) && _scrolls[index].hasClients) {
        _scrolls[index].jumpTo(0);
      }
    }
  }

  Future<void> _refresh() async {
    final generation = _viewGeneration;
    await _controller.refresh();
    if (!mounted || generation != _viewGeneration) return;
    // 只有成功刷新才回到对应列表顶部，失败保留用户已读位置和旧内容。
    _jumpToTop(
      history: _controller.historyError == null && _controller.history != null,
      files: _controller.filesError == null && _controller.status != null,
    );
  }

  bool _onScroll(ScrollNotification notification, bool files) {
    if (notification.depth != 0 || !widget.active || _files != files) {
      return false;
    }
    final index = files ? 1 : 0;
    if (notification is ScrollStartNotification &&
        notification.dragDetails != null) {
      _gestures[index] = true;
      _requested[index] = false;
    }
    if (notification is ScrollEndNotification) _gestures[index] = false;
    final upward =
        (notification is ScrollUpdateNotification &&
            (notification.scrollDelta ?? 0) > 0) ||
        (notification is OverscrollNotification && notification.overscroll > 0);
    // 只由真实上滑手势（含惯性）触发；重布局、程序跳转或切换页不预读。
    // 一次手势最多一页，避免短列表和快速回包形成自动连读。
    if (_gestures[index] &&
        !_requested[index] &&
        upward &&
        notification.metrics.extentAfter < 200) {
      _requested[index] = true;
      unawaited(
        files ? _controller.loadMoreFiles() : _controller.loadMoreHistory(),
      );
    }
    return false;
  }

  Widget _placeholder(bool files) {
    final pageReady = files
        ? _controller.status != null
        : _controller.history != null;
    final error = files ? _controller.filesError : _controller.historyError;
    final loading = files
        ? _controller.filesLoading
        : _controller.historyLoading;
    final repository = files
        ? _controller.status?.isRepository
        : _controller.history?.isRepository;
    final truncated = files
        ? _controller.status?.truncated == true
        : _controller.history?.truncated == true;
    final message = !pageReady
        ? loading
              ? (files ? '正在读取 Git 状态' : '正在读取提交记录')
              : (files ? '无法读取 Git 状态' : '无法读取提交记录')
        : repository == false
        ? '该工作区不是可访问的 Git 仓库。'
        : truncated
        ? (files ? '本次未读取到文件状态。' : '本次未读取到提交记录。')
        : files
        ? '当前没有文件变化。'
        : '仓库暂无提交记录。';
    return WorkspaceGitPlaceholder(
      message: AppText.current(message),
      loading: !pageReady && loading,
      error: pageReady ? null : error,
      onRetry: !loading && (!pageReady || repository == false)
          ? () => unawaited(_refresh())
          : null,
    );
  }

  Widget _list(bool files) {
    final count = files ? _controller.files.length : _controller.commits.length;
    return NotificationListener<ScrollNotification>(
      onNotification: (notification) => _onScroll(notification, files),
      child: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView.builder(
          key: ValueKey(
            files ? 'workspace-git-files-list' : 'workspace-git-history-list',
          ),
          controller: _scrolls[files ? 1 : 0],
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.symmetric(horizontal: 18),
          addAutomaticKeepAlives: false,
          itemCount: count == 0 ? 1 : count + 1,
          itemBuilder: (context, index) {
            if (count == 0) return _placeholder(files);
            if (index == count) {
              return WorkspaceGitListFooter(
                files: files,
                count: count,
                hasMore:
                    count < 2000 &&
                    (files
                        ? _controller.status?.hasMore == true
                        : _controller.history?.hasMore == true),
                truncated:
                    (files
                        ? _controller.status?.truncated == true
                        : _controller.history?.truncated == true) ||
                    (count >= 2000 &&
                        (files
                            ? _controller.status?.hasMore == true
                            : _controller.history?.hasMore == true)),
                loading: files
                    ? _controller.filesLoadingMore
                    : _controller.historyLoadingMore,
                error: files
                    ? _controller.filesMoreError
                    : _controller.historyMoreError,
                onRetry: () => unawaited(
                  files
                      ? _controller.loadMoreFiles(retry: true)
                      : _controller.loadMoreHistory(retry: true),
                ),
              );
            }
            if (files) {
              final entry = _controller.files[index];
              return WorkspaceGitFileRow(
                key: ValueKey('workspace-git-file-${entry.path}'),
                entry: entry,
              );
            }
            final commit = _controller.commits[index];
            return WorkspaceGitCommitRow(
              key: ValueKey('workspace-git-commit-${commit.hash}'),
              commit: commit,
              first: index == 0,
              last: index == count - 1,
            );
          },
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    if (!widget.active &&
        _controller.status == null &&
        _controller.history == null) {
      return const SizedBox.shrink();
    }
    final loading = _controller.filesLoading || _controller.historyLoading;
    final stale =
        (_controller.filesError != null && _controller.status != null) ||
        (_controller.historyError != null && _controller.history != null);
    return Column(
      children: [
        WorkspaceGitSummary(
          page: _controller.status,
          workspace: widget.workspacePath,
        ),
        WorkspaceGitViewSwitch(
          files: _files,
          onChanged: (files) {
            if (files == _files) return;
            _gestures.fillRange(0, 2, false);
            setState(() => _files = files);
          },
        ),
        if (loading) const LinearProgressIndicator(minHeight: 2),
        if (stale)
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 2, 18, 8),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Expanded(
                  child: Text(
                    AppText.current('刷新失败，当前显示上次读取的数据。'),
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                ),
                TextButton(
                  onPressed: loading ? null : () => unawaited(_refresh()),
                  child: Text(AppText.current('刷新')),
                ),
              ],
            ),
          ),
        Expanded(
          child: IndexedStack(
            index: _files ? 1 : 0,
            children: [_list(false), _list(true)],
          ),
        ),
      ],
    );
  }

  @override
  void dispose() {
    _viewGeneration++;
    _controller.removeListener(_changed);
    _controller.dispose();
    for (final scroll in _scrolls) {
      scroll.dispose();
    }
    super.dispose();
  }
}

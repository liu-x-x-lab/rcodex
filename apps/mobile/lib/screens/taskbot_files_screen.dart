import '../di/app_scope.dart';
import '../features/taskbots/state/taskbot_files_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/taskbot.dart';
import '../models/taskbot_worklog.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/navigation_guard.dart';
import '../widgets/compact_file_browser_widgets.dart';
import '../widgets/directory_upload.dart';
import '../widgets/gateway_file_actions.dart';
import '../widgets/motion/morphing_download_icon.dart';

/// 数字员工工作区与个人目录浏览器：支持工作区/个人目录切换、逐级钻取、文本/图片预览及下载。
class TaskBotFilesScreen extends StatefulWidget {
  const TaskBotFilesScreen({
    super.key,
    required this.config,
    required this.bot,
    this.gatewayApi = const GatewayApi(),
    this.initialScope = TaskBotFileScope.workspace,
  });

  final AuthConfig config;
  final TaskBotModel bot;
  final GatewayApi gatewayApi;
  final TaskBotFileScope initialScope;

  @override
  State<TaskBotFilesScreen> createState() => _TaskBotFilesScreenState();
}

class _TaskBotFilesScreenState extends State<TaskBotFilesScreen>
    with TargetControllerState<TaskBotFilesScreen, TaskBotFilesController> {
  TaskBotFilesController get c => controller;
  @override
  Object identityOf(TaskBotFilesScreen page) => (
    page.config,
    page.gatewayApi,
    page.bot.id,
    page.initialScope,
    page.bot.workspacePath,
  );
  @override
  TaskBotFilesController createController() => TaskBotFilesController(
    config: widget.config,
    gatewayApi: widget.gatewayApi,
    initialScope: widget.initialScope,
    targetId: widget.bot.id,
    locate: (entries, name) =>
        _uploads.locate(entries, name, (entry) => entry.name),
  );
  late DirectoryUploadController _uploads;
  late CompactFileInlineDownloadController _downloadController;
  late AsyncActionGate _openGate;
  void _bind() {
    _uploads = DirectoryUploadController(
      widget.gatewayApi,
      widget.config,
      _afterUpload,
      binding: AppScope.read(context).binding,
    );
    _downloadController = CompactFileInlineDownloadController();
    _openGate = AsyncActionGate();
  }

  void _release() {
    _uploads.dispose();
    _downloadController.dispose();
  }

  @override
  void initState() {
    _bind();
    super.initState();
  }

  @override
  void didUpdateWidget(TaskBotFilesScreen oldWidget) {
    if (identityOf(widget) != identityOf(oldWidget)) {
      _release();
      _bind();
    }
    super.didUpdateWidget(oldWidget);
  }

  @override
  void dispose() {
    _release();
    super.dispose();
  }

  UploadDirectory? get _target =>
      c.scope != TaskBotFileScope.workspace ||
          (widget.bot.workspacePath ?? '').trim().isEmpty
      ? null
      : UploadDirectory.bot(widget.bot, c.currentPath);

  void _afterUpload(UploadDirectory target, String? name, bool view) {
    final scope = TaskBotFileScope.fromWire(target.query['scope']);
    if (!view && (scope != c.scope || c.currentPath != target.path)) return;
    if (view && c.scope != scope) c.change(() => c.scope = scope);
    unawaited(c.loadDirectory(target.path, highlight: name));
  }

  Future<void> _openEntry(
    TaskBotFileEntryModel entry,
  ) => _openGate.run(() async {
    if (!mounted) return;
    if (entry.isDirectory) {
      await c.loadDirectory(entry.path);
      return;
    }

    if (entry.isImage) {
      final encodedBotId = Uri.encodeComponent(widget.bot.id);
      await openRemoteImageViewer(
        context,
        buildGatewayPathImageSource(
          config: widget.config,
          originalSource:
              'taskbot-file://${widget.bot.id}/${c.scope.wireValue}/${entry.path}',
          displayLabel: entry.effectiveLabel,
          apiPath: '/taskbots/$encodedBotId/workspace-files/download',
          queryParameters: {
            'scope': c.scope.wireValue,
            'path': entry.path,
            'inline': '1',
          },
        ),
      );
      return;
    }

    if (entry.isTextPreviewable) {
      final c = this.c;
      final scope = c.scope;
      await openRemoteTextDocumentPreview(
        context,
        fileName: entry.name,
        isTargetCurrent: () => c.active && c.scope == scope,
        filePath: entry.path,
        gatewayConfig: widget.config,
        taskBotId: widget.bot.id,
        gatewayApi: widget.gatewayApi,
        fetchDocument: () => c.gatewayApi.fetchTaskBotTextFile(
          c.config,
          botId: c.targetId,
          scope: scope,
          path: entry.path,
        ),
        onFallbackDownload: () async {
          if (c.active && c.scope == scope) await _downloadEntry(entry);
        },
        onDownload: (_) async {
          if (c.active && c.scope == scope) await _downloadEntry(entry);
        },
      );
      return;
    }

    await _downloadEntry(entry);
  });

  Future<void> _downloadEntry(TaskBotFileEntryModel entry) {
    return downloadAndSaveRemoteFile(
      context,
      fileName: entry.effectiveLabel,
      download: (cancellation, onProgress) =>
          widget.gatewayApi.downloadTaskBotWorkspaceFile(
            widget.config,
            botId: widget.bot.id,
            scope: c.scope,
            path: entry.path,
            fileName: entry.effectiveLabel,
            cancellation: cancellation,
            onProgress: onProgress,
          ),
    );
  }

  @override
  Widget buildPage(BuildContext context, TaskBotFilesController c) {
    final tokens = context.appThemeTokens;
    final listing = c.listing;
    final pathDisplay = c.currentPath.isEmpty ? './' : './${c.currentPath}';

    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 46,
        titleSpacing: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              context.tr('工作区文件'),
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                fontSize: 15,
                fontWeight: FontWeight.w600,
              ),
            ),
            Text(
              widget.bot.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 11,
                color: tokens.textMuted,
              ),
            ),
          ],
        ),
        actions: [
          _uploads.button(
            _target,
            enabled: !c.loading && c.error == null && listing != null,
          ),
          IconButton(
            tooltip: context.tr('刷新'),
            visualDensity: VisualDensity.compact,
            onPressed: c.loading
                ? null
                : () => unawaited(c.loadDirectory(c.currentPath)),
            icon: const Icon(Icons.refresh_rounded, size: 19),
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            CompactFileScopeBar<TaskBotFileScope>(
              key: const ValueKey('taskbot-files-scope-selector'),
              options: TaskBotFileScope.values
                  .map(
                    (scope) => CompactFileScopeOption<TaskBotFileScope>(
                      value: scope,
                      label: context.tr(scope.label),
                    ),
                  )
                  .toList(growable: false),
              selected: c.scope,
              onChanged: c.switchScope,
            ),
            CompactFilePathBar(
              pathDisplay: pathDisplay,
              canGoUp: listing?.parentPath != null || c.currentPath.isNotEmpty,
              loading: c.loading,
              upButtonKey: const ValueKey('taskbot-files-up-button'),
              onGoUp: () =>
                  unawaited(c.loadDirectory(listing?.parentPath ?? '')),
              itemCount: listing?.totalCount,
            ),
            if (_target == null)
              Center(
                child: Text(
                  context.tr('当前目录只读'),
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ),
            _uploads.panel(),
            if (listing?.truncated == true)
              CompactFileTruncatedBanner(
                totalCount: listing!.totalCount,
                visibleCount: listing.entries.length,
              ),
            if (c.loading && listing != null)
              const LinearProgressIndicator(minHeight: 2),
            Expanded(child: _buildBody(context, listing)),
          ],
        ),
      ),
    );
  }

  Widget _buildBody(
    BuildContext context,
    TaskBotDirectoryListingModel? listing,
  ) {
    final tokens = context.appThemeTokens;

    if (c.loading && listing == null) {
      return const CompactFileListStateView.loading();
    }

    if (c.error != null) {
      return CompactFileListStateView.error(
        error: c.error!,
        onRetry: () => unawaited(c.loadDirectory(c.currentPath)),
      );
    }

    final entries = c.entries;
    if (entries.isEmpty) {
      if (_target != null && !c.loading) return _uploads.empty(_target!);
      return CompactFileListStateView.empty(
        onRefresh: () => c.loadDirectory(c.currentPath),
      );
    }

    return RefreshIndicator(
      onRefresh: () => c.loadDirectory(c.currentPath),
      child: ListView.separated(
        controller: _uploads.scroll,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(10, 2, 10, 16),
        itemCount: entries.length,
        separatorBuilder: (_, _) =>
            Divider(height: 1, color: tokens.border.withValues(alpha: 0.35)),
        itemBuilder: (context, index) {
          final entry = entries[index];
          final dateLabel = formatCompactFileDate(entry.modifiedAt);
          final subtitleParts = <String>[
            if (!entry.isDirectory && entry.readableSize.isNotEmpty)
              entry.readableSize,
            if (dateLabel.isNotEmpty) dateLabel,
          ];

          final entryKey = '${c.scope.wireValue}:${entry.path}';
          return _uploads.mark(
            entry.name,
            ListenableBuilder(
              listenable: _downloadController,
              builder: (context, _) {
                return CompactFileEntryTile(
                  key: ValueKey('taskbot-file-entry-${entry.path}'),
                  label: entry.effectiveLabel,
                  isDirectory: entry.isDirectory,
                  isImage: entry.isImage,
                  isTextPreviewable: entry.isTextPreviewable,
                  subtitle: subtitleParts.join(' · '),
                  downloadButtonKey: ValueKey(
                    'taskbot-file-download-${entry.path}',
                  ),
                  downloadState: _downloadController.stateFor(entryKey),
                  onDownload: () => unawaited(
                    _downloadController.triggerOrCancel(
                      context: context,
                      key: entryKey,
                      fileName: entry.effectiveLabel,
                      download: (cancellation, onProgress) =>
                          widget.gatewayApi.downloadTaskBotWorkspaceFile(
                            widget.config,
                            botId: widget.bot.id,
                            scope: c.scope,
                            path: entry.path,
                            fileName: entry.effectiveLabel,
                            cancellation: cancellation,
                            onProgress: onProgress,
                          ),
                    ),
                  ),
                  onTap: () => unawaited(_openEntry(entry)),
                );
              },
            ),
          );
        },
      ),
    );
  }
}

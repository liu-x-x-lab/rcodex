import '../di/app_scope.dart';
import '../routing/app_router.dart';
import '../features/botgroups/state/botgroup_files_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/botgroup.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/navigation_guard.dart';
import '../widgets/gateway_file_actions.dart'
    show openRemoteTextDocumentPreview;
import '../widgets/botgroups/botgroup_file_actions.dart';
import '../widgets/chat_image_viewer.dart';
import '../widgets/compact_file_browser_widgets.dart';
import '../widgets/directory_upload.dart';
import '../widgets/motion/morphing_download_icon.dart';

/// 研发群文件与交付物浏览器：支持在交付物 / 工作区 / 群附件间切换、逐级进入目录及预览下载。
class BotGroupFilesScreen extends StatefulWidget {
  const BotGroupFilesScreen({
    super.key,
    required this.config,
    required this.group,
    this.namespaceId,
    this.gatewayApi = const GatewayApi(),
    this.initialScope = BotGroupFileScope.deliverables,
  });

  final AuthConfig config;
  final BotGroupModel group;
  final String? namespaceId;
  final GatewayApi gatewayApi;
  final BotGroupFileScope initialScope;

  @override
  State<BotGroupFilesScreen> createState() => _BotGroupFilesScreenState();
}

class _BotGroupFilesScreenState extends State<BotGroupFilesScreen>
    with TargetControllerState<BotGroupFilesScreen, BotGroupFilesController> {
  BotGroupFilesController get c => controller;
  @override
  Object identityOf(BotGroupFilesScreen page) => (
    page.config,
    page.gatewayApi,
    page.group.id,
    page.initialScope,
    page.namespaceId,
  );
  @override
  BotGroupFilesController createController() => BotGroupFilesController(
    config: widget.config,
    gatewayApi: widget.gatewayApi,
    initialScope: widget.initialScope,
    targetId: widget.group.id,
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
  void didUpdateWidget(BotGroupFilesScreen oldWidget) {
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

  UploadDirectory? get _target => c.scope == BotGroupFileScope.attachments
      ? null
      : UploadDirectory.group(widget.group.id, c.scope, c.currentPath);

  void _afterUpload(UploadDirectory target, String? name, bool view) {
    final scope = BotGroupFileScope.fromWire(target.query['scope']);
    if (!view && (scope != c.scope || c.currentPath != target.path)) return;
    if (view && c.scope != scope) c.change(() => c.scope = scope);
    unawaited(c.loadDirectory(target.path, highlight: name));
  }

  Future<void> _openEntry(BotGroupFileEntryModel entry) =>
      _openGate.run(() async {
        if (!mounted) return;
        if (entry.isDirectory) {
          await c.loadDirectory(entry.path);
          return;
        }

        if (entry.isImage) {
          final source = buildBotGroupFileImageSource(
            config: widget.config,
            groupId: widget.group.id,
            scope: c.scope,
            entry: entry,
            namespaceId: widget.namespaceId,
          );
          await AppRouter.pushPage<void>(
            context,
            (_) => ChatImageViewerScreen(source: source),
          );
          return;
        }

        if (entry.isTextPreviewable) {
          await _openTextPreview(entry);
          return;
        }

        await _downloadEntry(entry);
      });

  Future<void> _openTextPreview(BotGroupFileEntryModel entry) {
    final c = this.c;
    final scope = c.scope;
    return openRemoteTextDocumentPreview(
      context,
      fileName: entry.effectiveLabel,
      filePath: entry.path,
      gatewayConfig: c.config,
      botGroupId: c.targetId,
      namespaceId: widget.namespaceId,
      gatewayApi: c.gatewayApi,
      isTargetCurrent: () => c.active && c.scope == scope,
      fetchDocument: () => c.gatewayApi.fetchBotGroupTextFile(
        c.config,
        groupId: c.targetId,
        scope: scope,
        path: entry.path,
      ),
      onFallbackDownload: () async {
        if (c.active && c.scope == scope) await _downloadEntry(entry);
      },
    );
  }

  Future<void> _downloadEntry(BotGroupFileEntryModel entry) async {
    await downloadAndSaveBotGroupBinary(
      context,
      fileName: entry.effectiveLabel,
      download: (cancellation, onProgress) =>
          widget.gatewayApi.downloadBotGroupFile(
            widget.config,
            groupId: widget.group.id,
            scope: c.scope,
            path: entry.path,
            fileName: entry.effectiveLabel,
            cancellation: cancellation,
            onProgress: onProgress,
          ),
    );
  }

  @override
  Widget buildPage(BuildContext context, BotGroupFilesController c) {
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
              context.tr('群文件与交付物'),
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                fontSize: 15,
                fontWeight: FontWeight.w600,
              ),
            ),
            Text(
              widget.group.name,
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
            CompactFileScopeBar<BotGroupFileScope>(
              key: const ValueKey('botgroup-files-scope-selector'),
              options: BotGroupFileScope.values
                  .map(
                    (scope) => CompactFileScopeOption<BotGroupFileScope>(
                      value: scope,
                      label: context.tr(scope.label),
                    ),
                  )
                  .toList(growable: false),
              selected: c.scope,
              onChanged: c.switchScope,
            ),
            if (c.scope != BotGroupFileScope.attachments)
              CompactFilePathBar(
                pathDisplay: pathDisplay,
                canGoUp:
                    listing?.parentPath != null || c.currentPath.isNotEmpty,
                loading: c.loading,
                upButtonKey: const ValueKey('botgroup-files-up-button'),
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
    BotGroupDirectoryListingModel? listing,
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
                  key: ValueKey('botgroup-file-entry-${entry.path}'),
                  label: entry.effectiveLabel,
                  isDirectory: entry.isDirectory,
                  isImage: entry.isImage,
                  isTextPreviewable: entry.isTextPreviewable,
                  subtitle: subtitleParts.join(' · '),
                  downloadButtonKey: ValueKey(
                    'botgroup-file-download-${entry.path}',
                  ),
                  downloadState: _downloadController.stateFor(entryKey),
                  onDownload: () => unawaited(
                    _downloadController.triggerOrCancel(
                      context: context,
                      key: entryKey,
                      fileName: entry.effectiveLabel,
                      download: (cancellation, onProgress) =>
                          widget.gatewayApi.downloadBotGroupFile(
                            widget.config,
                            groupId: widget.group.id,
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

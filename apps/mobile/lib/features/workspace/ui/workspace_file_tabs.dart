part of '../../../screens/workspace_file_browser_screen.dart';

extension on _WorkspaceFileBrowserScreenState {
  Widget _buildChangedFileTile(SessionChangedFileModel file) {
    final colorScheme = Theme.of(context).colorScheme;
    final statusLabel = switch (file.status) {
      'added' => context.tr('新增'),
      'deleted' => context.tr('删除'),
      'renamed' => context.tr('重命名'),
      'modified' => context.tr('修改'),
      _ => context.tr('变更'),
    };

    return ListTile(
      dense: true,
      minLeadingWidth: 22,
      minVerticalPadding: 8,
      horizontalTitleGap: 8,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
      leading: SizedBox(
        width: 22,
        child: Icon(
          file.hasLargeDiff
              ? Icons.data_object_rounded
              : Icons.difference_outlined,
          size: 19,
          color: colorScheme.primary,
        ),
      ),
      title: Text(file.path, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Text(
        '$statusLabel · +${file.insertions} / -${file.deletions}'
        '${file.hasLargeDiff ? context.tr(' · 大 diff') : ''}',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
      trailing: const Icon(Icons.chevron_right_rounded, size: 18),
      onTap: () => _openChangedFile(file),
    );
  }

  Widget _buildEntryTile(DirectoryEntryModel entry) {
    final colorScheme = Theme.of(context).colorScheme;
    final subtitle = entry.isDirectory
        ? context.tr('目录')
        : _formatSize(entry.size).isEmpty
        ? context.tr('文件')
        : _formatSize(entry.size);

    return Builder(
      key: ValueKey(entry.path),
      builder: (anchor) => ListTile(
        dense: true,
        minLeadingWidth: 22,
        minVerticalPadding: 8,
        horizontalTitleGap: 8,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
        leading: SizedBox(
          width: 22,
          child: Icon(
            entry.isDirectory
                ? Icons.folder_outlined
                : Icons.description_outlined,
            size: 19,
            color: entry.isDirectory
                ? colorScheme.primary
                : colorScheme.tertiary,
          ),
        ),
        title: Text(entry.name, maxLines: 1, overflow: TextOverflow.ellipsis),
        subtitle: Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis),
        trailing: Icon(
          entry.isDirectory
              ? Icons.chevron_right_rounded
              : Icons.more_horiz_rounded,
          size: 18,
        ),
        onTap: () => _openEntry(anchor, entry),
      ),
    );
  }

  Widget _buildChangesTab() {
    if (_c.loadingChanges) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_c.changesErrorMessage != null) {
      return _ErrorPanel(
        message: _c.changesErrorMessage!,
        onRetry: _c.loadChanges,
      );
    }
    if (_c.changes.files.isEmpty) {
      return _EmptyPanel(
        icon: Icons.difference_outlined,
        message: context.tr('当前会话还没有可审阅的文件改动。'),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          decoration: BoxDecoration(
            color: context.appThemeTokens.surface,
            borderRadius: AppSettingsStyle.panelRadius,
          ),
          padding: const EdgeInsets.all(16),
          child: Text(
            SessionText.workspaceChangeSummary(
              fileCount: _c.changes.changedFilesCount,
              insertions: _c.changes.insertions,
              deletions: _c.changes.deletions,
              hasLargeDiff: _c.changes.hasLargeDiff,
            ),
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w800),
          ),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _c.loadChanges,
            child: ListView.builder(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
              itemCount: _c.changes.files.length,
              itemBuilder: (context, index) =>
                  _buildChangedFileTile(_c.changes.files[index]),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildFilesTab() {
    final colorScheme = Theme.of(context).colorScheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          decoration: BoxDecoration(
            color: context.appThemeTokens.surface,
            borderRadius: AppSettingsStyle.panelRadius,
          ),
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              IconButton(
                onPressed: _c.loadingDirectory || _c.parentPath == null
                    ? null
                    : () => _c.loadDirectory(_c.parentPath!),
                icon: const Icon(Icons.arrow_upward_rounded),
                tooltip: context.trCompact('上一级'),
              ),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _displayPath(),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      context.tr('文件可直接查看，也可引用给会话。'),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.2,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        _uploads.panel(),
        Expanded(
          child: _c.loadingDirectory
              ? const Center(child: CircularProgressIndicator())
              : _c.directoryErrorMessage != null
              ? _ErrorPanel(
                  message: _c.directoryErrorMessage!,
                  onRetry: () => _c.loadDirectory(_c.requestedPath),
                )
              : _c.entries.isEmpty
              ? _uploads.empty(_target)
              : RefreshIndicator(
                  onRefresh: () => _c.loadDirectory(_c.currentPath),
                  child: ListView.builder(
                    controller: _uploads.scroll,
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                    itemCount: _c.entries.length,
                    itemBuilder: (context, index) => _uploads.mark(
                      _c.entries[index].name,
                      _buildEntryTile(_c.entries[index]),
                    ),
                  ),
                ),
        ),
      ],
    );
  }
}

class _EmptyPanel extends StatelessWidget {
  const _EmptyPanel({required this.icon, required this.message});

  final IconData icon;
  final String message;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 42, color: colorScheme.onSurfaceVariant),
            const SizedBox(height: 12),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ErrorPanel extends StatelessWidget {
  const _ErrorPanel({required this.message, required this.onRetry});

  final String message;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.error_outline_rounded,
              size: 42,
              color: colorScheme.error,
            ),
            const SizedBox(height: 12),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 14),
            OutlinedButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh_rounded),
              label: Text(context.trCompact('重试')),
            ),
          ],
        ),
      ),
    );
  }
}

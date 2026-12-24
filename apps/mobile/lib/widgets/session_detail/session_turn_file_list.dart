import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../l10n/domains/session_text.dart';
import '../../models/session_change.dart';
import '../../theme/app_theme_tokens.dart';

class SessionTurnFileList extends StatelessWidget {
  const SessionTurnFileList({
    super.key,
    required this.turnId,
    required this.totalCount,
    required this.summary,
    required this.expanded,
    required this.onToggle,
    required this.onOpenFile,
    required this.onReviewAll,
    this.onUndo,
    this.undoEnabled = true,
    this.undone = false,
  });

  static const int collapsedLimit = 5;
  static const int maximumFiles = 32;

  final String turnId;
  final int totalCount;
  final SessionTurnFileChangesModel? summary;
  final bool expanded;
  final VoidCallback onToggle;
  final ValueChanged<SessionChangedFileModel> onOpenFile;
  final VoidCallback onReviewAll;
  final VoidCallback? onUndo;
  final bool undoEnabled;
  final bool undone;

  @override
  Widget build(BuildContext context) {
    final boundedFiles = (summary?.files ?? const <SessionChangedFileModel>[])
        .take(maximumFiles)
        .toList(growable: false);
    final normalizedTotal = math.max(
      math.max(totalCount, summary?.totalCount ?? 0),
      boundedFiles.length,
    );
    if (normalizedTotal <= 0) {
      return const SizedBox.shrink();
    }

    final tokens = context.appThemeTokens;
    final visibleCount = expanded
        ? boundedFiles.length
        : math.min(collapsedLimit, boundedFiles.length);
    final hiddenLoadedCount = boundedFiles.length - visibleCount;
    final unavailableCount = math.max(0, normalizedTotal - boundedFiles.length);
    final hasDetailedFiles = boundedFiles.isNotEmpty;

    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _TurnFileHeader(
          title: SessionText.turnFileListTitle(normalizedTotal),
          showChevron: !hasDetailedFiles,
          onUndo: onUndo,
          undoEnabled: undoEnabled,
          undone: undone,
        ),
        if (hasDetailedFiles) ...[
          const SizedBox(height: 4),
          for (var index = 0; index < visibleCount; index++)
            _TurnFileRow(
              key: ValueKey('turn-file-row-$index'),
              file: boundedFiles[index],
              onTap: () => onOpenFile(boundedFiles[index]),
            ),
          if (boundedFiles.length > collapsedLimit)
            _TurnFileAction(
              key: const ValueKey('turn-file-toggle'),
              label: expanded
                  ? SessionText.turnFileListCollapseLabel
                  : SessionText.turnFileListExpandLabel(hiddenLoadedCount),
              icon: expanded
                  ? Icons.keyboard_arrow_up_rounded
                  : Icons.keyboard_arrow_down_rounded,
              onTap: onToggle,
            ),
          if (unavailableCount > 0)
            _TurnFileAction(
              key: const ValueKey('turn-file-review-all'),
              label: SessionText.turnFileListRemainingLabel(unavailableCount),
              trailingLabel: SessionText.turnFileListReviewAllLabel,
              icon: Icons.chevron_right_rounded,
              onTap: onReviewAll,
            ),
        ] else
          _TurnFileAction(
            key: const ValueKey('turn-file-review-all'),
            label: SessionText.turnFileListReviewAllLabel,
            icon: Icons.chevron_right_rounded,
            onTap: onReviewAll,
          ),
      ],
    );

    return Container(
      key: ValueKey('turn-file-list-$turnId'),
      width: double.infinity,
      margin: const EdgeInsets.only(top: 2, bottom: 12),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft.withValues(alpha: 0.72),
        borderRadius: BorderRadius.circular(12),
      ),
      clipBehavior: Clip.antiAlias,
      child: Material(color: Colors.transparent, child: content),
    );
  }
}

class _TurnFileHeader extends StatelessWidget {
  const _TurnFileHeader({
    required this.title,
    required this.showChevron,
    this.onUndo,
    required this.undoEnabled,
    required this.undone,
  });

  final String title;
  final bool showChevron;
  final VoidCallback? onUndo;
  final bool undoEnabled;
  final bool undone;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 11, 10, 7),
      child: Row(
        children: [
          Container(
            width: 28,
            height: 28,
            decoration: BoxDecoration(
              color: tokens.primarySoft.withValues(alpha: 0.9),
              borderRadius: BorderRadius.circular(8),
            ),
            alignment: Alignment.center,
            child: Icon(
              Icons.difference_outlined,
              size: 17,
              color: tokens.primary,
            ),
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelLarge?.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          if (onUndo != null)
            IconButton(
              key: const ValueKey('turn-file-undo'),
              tooltip: undone ? context.tr('恢复本轮修改') : context.tr('撤销本轮修改'),
              onPressed: undoEnabled ? onUndo : null,
              constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
              icon: Icon(
                undone ? Icons.redo_rounded : Icons.undo_rounded,
                size: 20,
              ),
            ),
          if (showChevron)
            Icon(
              Icons.chevron_right_rounded,
              size: 19,
              color: tokens.textMuted,
            ),
        ],
      ),
    );
  }
}

class _TurnFileRow extends StatelessWidget {
  const _TurnFileRow({super.key, required this.file, required this.onTap});

  final SessionChangedFileModel file;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final path = _splitPath(file.path);
    final status = _statusPresentation(file.status, tokens);

    return Semantics(
      button: true,
      label: file.path,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 46),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Row(
              children: [
                Container(
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    color: status.background,
                    borderRadius: BorderRadius.circular(7),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    status.letter,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: status.foreground,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const SizedBox(width: 9),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        path.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textPrimary,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      if (path.directory.isNotEmpty)
                        Text(
                          path.directory,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: tokens.textMuted, height: 1.15),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 82),
                  child: Text(
                    '+${file.insertions}  -${file.deletions}',
                    maxLines: 1,
                    overflow: TextOverflow.fade,
                    softWrap: false,
                    textAlign: TextAlign.end,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.textSecondary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                const SizedBox(width: 2),
                Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: tokens.textMuted.withValues(alpha: 0.72),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _TurnFileAction extends StatelessWidget {
  const _TurnFileAction({
    super.key,
    required this.label,
    required this.icon,
    required this.onTap,
    this.trailingLabel,
  });

  final String label;
  final String? trailingLabel;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Semantics(
      button: true,
      label: label,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 40),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Row(
              children: [
                const SizedBox(width: 35),
                Expanded(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.textMuted,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                if (trailingLabel != null) ...[
                  const SizedBox(width: 8),
                  Text(
                    trailingLabel!,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
                const SizedBox(width: 2),
                Icon(icon, size: 18, color: tokens.textMuted),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

({String name, String directory}) _splitPath(String rawPath) {
  final normalized = rawPath.trim().replaceAll('\\', '/');
  final separator = normalized.lastIndexOf('/');
  if (separator < 0) {
    return (name: normalized, directory: '');
  }
  return (
    name: normalized.substring(separator + 1),
    directory: normalized.substring(0, separator),
  );
}

({String letter, Color foreground, Color background}) _statusPresentation(
  String rawStatus,
  AppThemeTokens tokens,
) {
  return switch (rawStatus.trim().toLowerCase()) {
    'added' => (
      letter: 'A',
      foreground: tokens.success,
      background: tokens.successSoft,
    ),
    'deleted' => (
      letter: 'D',
      foreground: tokens.danger,
      background: tokens.dangerSoft,
    ),
    'renamed' => (
      letter: 'R',
      foreground: tokens.accent,
      background: tokens.accentSoft,
    ),
    _ => (
      letter: 'M',
      foreground: tokens.primary,
      background: tokens.primarySoft,
    ),
  };
}

import 'package:flutter/material.dart';

import 'desktop_code_block.dart';
import 'desktop_controls.dart';
import 'desktop_icon.dart';
import 'desktop_primitives.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

String formatDesktopFileSize(int? bytes) {
  if (bytes == null || bytes <= 0) return '';
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(1)} KB';
  return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
}

/// 统一非 HTML 文件制品卡：文件名 + 大小 + 预览/下载操作（CR-02 / CR-04）。
final class DesktopFileArtifactCard extends StatelessWidget {
  const DesktopFileArtifactCard({
    super.key,
    required this.fileName,
    this.displayPath,
    this.sizeBytes,
    this.busy = false,
    this.onPreview,
    this.onDownload,
    this.onSecondaryTapDown,
  });

  final String fileName;
  final String? displayPath;
  final int? sizeBytes;
  final bool busy;
  final VoidCallback? onPreview;
  final VoidCallback? onDownload;
  final GestureTapDownCallback? onSecondaryTapDown;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final sizeLabel = formatDesktopFileSize(sizeBytes);
    final primaryTap = onPreview ?? onDownload;

    return Tooltip(
      message: displayPath?.trim().isNotEmpty == true ? displayPath! : fileName,
      child: GestureDetector(
        behavior: HitTestBehavior.translucent,
        onSecondaryTapDown: onSecondaryTapDown,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: tokens.card.withValues(alpha: 0.85),
          borderRadius: BorderRadius.circular(DesktopRadius.md),
          border: Border.all(color: tokens.border),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            InkWell(
              onTap: busy ? null : primaryTap,
              borderRadius: BorderRadius.circular(DesktopRadius.sm),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (busy)
                    const DesktopSpinner(size: 13)
                  else
                    DesktopIcon(
                      DesktopGlyph.fileDiff,
                      size: 14,
                      color: tokens.textMuted,
                    ),
                  const SizedBox(width: 6),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 176),
                    child: Text(
                      fileName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.caption.copyWith(
                        fontWeight: FontWeight.w500,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                  if (sizeLabel.isNotEmpty) ...[
                    const SizedBox(width: 6),
                    Text(
                      sizeLabel,
                      style: DesktopType.micro.copyWith(
                        color: tokens.textMuted,
                        fontFeatures: DesktopType.figures,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            if (onPreview != null) ...[
              const SizedBox(width: 8),
              DesktopButton(
                height: 24,
                kind: DesktopButtonKind.outline,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                onPressed: busy ? null : onPreview,
                child: const Text('预览', style: DesktopType.micro),
              ),
            ],
            if (onDownload != null) ...[
              const SizedBox(width: 4),
              DesktopButton(
                height: 24,
                padding: const EdgeInsets.symmetric(horizontal: 6),
                onPressed: busy ? null : onDownload,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    DesktopIcon(
                      DesktopGlyph.download,
                      size: 12,
                      color: tokens.textMuted,
                    ),
                    const SizedBox(width: 4),
                    Text(
                      '下载',
                      style: DesktopType.micro.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
      ),
    );
  }
}

/// 交付目录 HTML 视觉稿制品卡（CR-02）：minHeight 54, rounded-xl。
final class DesktopHtmlArtifactCard extends StatelessWidget {
  const DesktopHtmlArtifactCard({
    super.key,
    required this.fileName,
    this.pathLabel,
    required this.onPreview,
    this.onDownload,
    this.onSecondaryTapDown,
  });

  final String fileName;
  final String? pathLabel;
  final VoidCallback onPreview;
  final VoidCallback? onDownload;
  final GestureTapDownCallback? onSecondaryTapDown;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final info = tokens.semantic(DesktopTone.info);
    return GestureDetector(
      behavior: HitTestBehavior.translucent,
      onSecondaryTapDown: onSecondaryTapDown,
      child: DesktopCard(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      radius: DesktopRadius.xl,
      onTap: onPreview,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 34),
        child: Row(
          children: [
            Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(
                color: info.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
                border: Border.all(color: info.border),
              ),
              alignment: Alignment.center,
              child: Text(
                'HTML',
                style: DesktopType.micro.copyWith(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w700,
                  color: info.foreground,
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    fileName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.ui.copyWith(fontWeight: FontWeight.w600),
                  ),
                  if (pathLabel?.trim().isNotEmpty == true)
                    Text(
                      pathLabel!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.micro.copyWith(color: tokens.textMuted),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            DesktopButton(
              height: 26,
              kind: DesktopButtonKind.outline,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              onPressed: onPreview,
              child: const Text('沙箱预览', style: DesktopType.micro),
            ),
            if (onDownload != null) ...[
              const SizedBox(width: 4),
              DesktopButton(
                tooltip: '下载',
                height: 26,
                padding: const EdgeInsets.symmetric(horizontal: 6),
                onPressed: onDownload,
                child: const DesktopIcon(DesktopGlyph.download, size: 13),
              ),
            ],
          ],
        ),
      ),
      ),
    );
  }
}

/// 回合改动文件条目数据（CR-04）。
@immutable
final class DesktopSessionTurnFileItem {
  const DesktopSessionTurnFileItem({
    required this.path,
    this.status = 'unknown',
    this.insertions = 0,
    this.deletions = 0,
  });

  final String path;
  final String status;
  final int insertions;
  final int deletions;
}

/// 逐轮修改文件列表卡片（CR-04）：默认显示最多 12 行，支持折叠、展开剩余与直达 Diff。
final class DesktopSessionTurnFilesCard extends StatefulWidget {
  const DesktopSessionTurnFilesCard({
    super.key,
    required this.files,
    this.totalCount,
    required this.onOpenFile,
    required this.onReviewAll,
  });

  static const int defaultVisibleLimit = 12;

  final List<DesktopSessionTurnFileItem> files;
  final int? totalCount;
  final ValueChanged<DesktopSessionTurnFileItem> onOpenFile;
  final VoidCallback onReviewAll;

  @override
  State<DesktopSessionTurnFilesCard> createState() =>
      _DesktopSessionTurnFilesCardState();
}

final class _DesktopSessionTurnFilesCardState
    extends State<DesktopSessionTurnFilesCard> {
  bool _collapsed = false;
  bool _showAll = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final count = [
      widget.files.length,
      widget.totalCount ?? 0,
    ].reduce((a, b) => a > b ? a : b);
    if (count <= 0) return const SizedBox.shrink();

    final visibleFiles = _showAll
        ? widget.files
        : widget.files
              .take(DesktopSessionTurnFilesCard.defaultVisibleLimit)
              .toList(growable: false);
    final hiddenCount = (widget.files.length - visibleFiles.length).clamp(
      0,
      1 << 20,
    );
    final unavailableCount = (count - widget.files.length).clamp(0, 1 << 20);

    return Container(
      margin: const EdgeInsets.only(top: 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tokens.muted.withValues(alpha: 0.40),
        borderRadius: BorderRadius.circular(DesktopRadius.xl),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => setState(() => _collapsed = !_collapsed),
                  child: Row(
                    children: [
                      DesktopIcon(
                        _collapsed
                            ? DesktopGlyph.chevronRight
                            : DesktopGlyph.chevron,
                        size: 13,
                        color: tokens.textMuted,
                      ),
                      const SizedBox(width: 6),
                      DesktopIcon(
                        DesktopGlyph.fileDiff,
                        size: 13,
                        color: tokens.textMuted,
                      ),
                      const SizedBox(width: 6),
                      Text(
                        '本轮改动 · $count',
                        style: DesktopType.caption.copyWith(
                          fontWeight: FontWeight.w500,
                          color: tokens.textPrimary.withValues(alpha: 0.85),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              DesktopButton(
                height: 24,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                onPressed: widget.onReviewAll,
                child: Text(
                  '审阅全部',
                  style: DesktopType.micro.copyWith(color: tokens.textMuted),
                ),
              ),
            ],
          ),
          if (!_collapsed && visibleFiles.isNotEmpty) ...[
            const SizedBox(height: 6),
            for (final file in visibleFiles)
              _TurnFileRow(file: file, onTap: () => widget.onOpenFile(file)),
          ],
          if (!_collapsed &&
              (widget.files.length >
                      DesktopSessionTurnFilesCard.defaultVisibleLimit ||
                  unavailableCount > 0))
            Padding(
              padding: const EdgeInsets.only(top: 4, left: 4),
              child: Wrap(
                spacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if (widget.files.length >
                      DesktopSessionTurnFilesCard.defaultVisibleLimit)
                    DesktopButton(
                      height: 24,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      onPressed: () => setState(() => _showAll = !_showAll),
                      child: Text(
                        _showAll ? '收起文件列表' : '展开其余 $hiddenCount 个文件',
                        style: DesktopType.micro,
                      ),
                    ),
                  if (unavailableCount > 0)
                    Text(
                      '另有 $unavailableCount 个文件',
                      style: DesktopType.micro.copyWith(color: tokens.textMuted),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

final class _TurnFileRow extends StatelessWidget {
  const _TurnFileRow({required this.file, required this.onTap});

  final DesktopSessionTurnFileItem file;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final danger = tokens.semantic(DesktopTone.danger);
    final (badge, tone) = switch (file.status.toLowerCase()) {
      'added' || 'add' || 'untracked' || 'a' => ('A', DesktopTone.success),
      'modified' || 'modify' || 'm' => ('M', DesktopTone.info),
      'deleted' || 'delete' || 'removed' || 'd' => ('D', DesktopTone.danger),
      'renamed' || 'rename' || 'r' => ('R', DesktopTone.warning),
      _ => ('•', DesktopTone.neutral),
    };
    final sem = tokens.semantic(tone);
    final normalized = file.path.replaceAll('\\', '/');
    final slash = normalized.lastIndexOf('/');
    final name = slash >= 0 ? normalized.substring(slash + 1) : normalized;
    final dir = slash > 0 ? normalized.substring(0, slash) : '';
    final showCounts =
        file.status != 'unknown' && (file.insertions > 0 || file.deletions > 0);

    return Tooltip(
      message: file.path,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
          child: Row(
            children: [
              Container(
                width: 16,
                height: 16,
                decoration: BoxDecoration(
                  color: sem.soft,
                  borderRadius: BorderRadius.circular(4),
                  border: Border.all(color: sem.border),
                ),
                alignment: Alignment.center,
                child: Text(
                  badge,
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    height: 1,
                    color: sem.foreground,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Flexible(
                flex: 0,
                child: Text(
                  name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.code.copyWith(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
              if (dir.isNotEmpty) ...[
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    dir,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: DesktopType.code.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
              ] else
                const Spacer(),
              if (showCounts) ...[
                const SizedBox(width: 8),
                Text(
                  '+${file.insertions}',
                  style: DesktopType.code.copyWith(
                    fontSize: 11,
                    color: success.foreground,
                    fontFeatures: DesktopType.figures,
                  ),
                ),
                const SizedBox(width: 4),
                Text(
                  '−${file.deletions}',
                  style: DesktopType.code.copyWith(
                    fontSize: 11,
                    color: danger.foreground,
                    fontFeatures: DesktopType.figures,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// 会话错误提示卡（CR-04）：支持「重试 / 回填指令 / 查看详情」与 destructive 代码块展开。
final class DesktopSessionErrorCard extends StatefulWidget {
  const DesktopSessionErrorCard({
    super.key,
    required this.message,
    this.code,
    this.detail,
    this.promptText,
    this.retrying = false,
    this.compact = false,
    this.onRetry,
    this.onPrefill,
    this.codeSpanBuilder,
  });

  final String message;
  final String? code;
  final String? detail;
  final String? promptText;
  final bool retrying;
  final bool compact;
  final ValueChanged<String>? onRetry;
  final ValueChanged<String>? onPrefill;
  final DesktopCodeSpanBuilder? codeSpanBuilder;

  @override
  State<DesktopSessionErrorCard> createState() =>
      _DesktopSessionErrorCardState();
}

final class _DesktopSessionErrorCardState extends State<DesktopSessionErrorCard> {
  bool _detailOpen = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final cleanMsg = widget.message.trim();
    final cleanDetail = widget.detail?.trim() ?? '';
    final summary = cleanMsg.split(RegExp(r'\r?\n')).first;
    final expandable =
        cleanDetail.isNotEmpty && cleanDetail != summary
        ? cleanDetail
        : (cleanMsg.contains('\n') || cleanMsg.length > 96 ? cleanMsg : '');
    final cleanPrompt = widget.promptText?.trim() ?? '';

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: danger.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
        border: Border.all(color: danger.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: DesktopIcon(
                  DesktopGlyph.alertCircle,
                  size: 16,
                  color: danger.base,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      summary,
                      style: DesktopType.ui.copyWith(
                        fontSize: widget.compact ? 12 : 13.5,
                        fontWeight: FontWeight.w500,
                        color: danger.foreground,
                      ),
                    ),
                    if (widget.code?.trim().isNotEmpty == true)
                      DesktopBadge(widget.code!.trim(), tone: DesktopTone.danger),
                  ],
                ),
              ),
              if (cleanPrompt.isNotEmpty && widget.onRetry != null) ...[
                const SizedBox(width: 6),
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.outline,
                  onPressed: widget.retrying
                      ? null
                      : () => widget.onRetry!(cleanPrompt),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (widget.retrying)
                        const DesktopSpinner(size: 12)
                      else
                        const DesktopIcon(DesktopGlyph.refresh, size: 12),
                      const SizedBox(width: 4),
                      const Text('重试', style: DesktopType.micro),
                    ],
                  ),
                ),
              ],
              if (cleanPrompt.isNotEmpty && widget.onPrefill != null) ...[
                const SizedBox(width: 4),
                DesktopButton(
                  height: 26,
                  onPressed: () => widget.onPrefill!(cleanPrompt),
                  child: const Text('回填指令', style: DesktopType.micro),
                ),
              ],
              if (expandable.isNotEmpty) ...[
                const SizedBox(width: 4),
                DesktopButton(
                  height: 26,
                  onPressed: () => setState(() => _detailOpen = !_detailOpen),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        _detailOpen
                            ? DesktopGlyph.chevron
                            : DesktopGlyph.chevronRight,
                        size: 12,
                      ),
                      const SizedBox(width: 3),
                      Text(
                        _detailOpen ? '收起详情' : '查看详情',
                        style: DesktopType.micro,
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
          if (expandable.isNotEmpty && _detailOpen) ...[
            const SizedBox(height: 8),
            DesktopCodeBlock(
              code: expandable,
              size: DesktopCodeBlockSize.sm,
              variant: DesktopCodeBlockVariant.destructive,
              showHeader: false,
              wrapLines: true,
              showLineNumbers: false,
              maxHeight: widget.compact ? 144 : 224,
              spanBuilder: widget.codeSpanBuilder,
            ),
          ],
        ],
      ),
    );
  }
}

/// 待发附件 56×56px 缩略图瓷砖或圆角文件卡片（CR-05）。
final class DesktopPendingAttachmentTile extends StatelessWidget {
  const DesktopPendingAttachmentTile({
    super.key,
    required this.name,
    this.sizeBytes,
    this.imageProvider,
    this.onPreview,
    required this.onRemove,
  });

  final String name;
  final int? sizeBytes;
  final ImageProvider? imageProvider;
  final VoidCallback? onPreview;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (imageProvider != null) {
      return Stack(
        clipBehavior: Clip.none,
        children: [
          GestureDetector(
            onTap: onPreview,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Container(
                width: 56,
                height: 56,
                decoration: BoxDecoration(
                  color: tokens.muted,
                  border: Border.all(color: tokens.border),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Image(
                  image: imageProvider!,
                  fit: BoxFit.cover,
                  errorBuilder: (context, error, stackTrace) => Center(
                    child: DesktopIcon(
                      DesktopGlyph.fileDiff,
                      size: 18,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
              ),
            ),
          ),
          Positioned(
            top: -5,
            right: -5,
            child: _RemovePillButton(onRemove: onRemove),
          ),
        ],
      );
    }

    final sizeLabel = formatDesktopFileSize(sizeBytes);
    return Container(
      height: 40,
      padding: const EdgeInsets.only(left: 10, right: 6),
      decoration: BoxDecoration(
        color: tokens.muted.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: tokens.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          DesktopIcon(DesktopGlyph.paperclip, size: 13, color: tokens.textMuted),
          const SizedBox(width: 6),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 150),
            child: Text(
              name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption,
            ),
          ),
          if (sizeLabel.isNotEmpty) ...[
            const SizedBox(width: 6),
            Text(
              sizeLabel,
              style: DesktopType.micro.copyWith(color: tokens.textMuted),
            ),
          ],
          const SizedBox(width: 6),
          _RemovePillButton(onRemove: onRemove),
        ],
      ),
    );
  }
}

final class _RemovePillButton extends StatelessWidget {
  const _RemovePillButton({required this.onRemove});

  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        onTap: onRemove,
        child: Container(
          width: 18,
          height: 18,
          decoration: BoxDecoration(
            color: tokens.card,
            shape: BoxShape.circle,
            border: Border.all(color: tokens.border),
          ),
          alignment: Alignment.center,
          child: DesktopIcon(
            DesktopGlyph.close,
            size: 10,
            color: tokens.textSecondary,
          ),
        ),
      ),
    );
  }
}

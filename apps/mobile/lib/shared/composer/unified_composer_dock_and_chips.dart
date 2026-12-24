part of 'unified_chat_composer_view.dart';

/// 监听非瞬态底部悬浮区的实际排版高度（差值 > 0.5dp 时于帧末回调），用于列表留白与按钮定位。
class FloatingDockMeasurer extends StatefulWidget {
  const FloatingDockMeasurer({
    super.key,
    required this.onHeightChanged,
    required this.child,
  });

  final ValueChanged<double>? onHeightChanged;
  final Widget child;

  @override
  State<FloatingDockMeasurer> createState() => _FloatingDockMeasurerState();
}

class _FloatingDockMeasurerState extends State<FloatingDockMeasurer> {
  final GlobalKey _measureKey = GlobalKey();
  double? _lastReportedHeight;
  bool _measureScheduled = false;

  @override
  void initState() {
    super.initState();
    _scheduleMeasure();
  }

  @override
  void didUpdateWidget(covariant FloatingDockMeasurer oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.onHeightChanged != widget.onHeightChanged) {
      _lastReportedHeight = null;
      _scheduleMeasure();
    }
  }

  void _scheduleMeasure() {
    if (widget.onHeightChanged == null || _measureScheduled) return;
    _measureScheduled = true;
    AppScope.read(context).binding.addPostFrameCallback((_) {
      _measureScheduled = false;
      if (!mounted) return;
      final callback = widget.onHeightChanged;
      if (callback == null) return;
      final renderBox =
          _measureKey.currentContext?.findRenderObject() as RenderBox?;
      if (renderBox == null || !renderBox.hasSize) return;
      final nextHeight = renderBox.size.height;
      if (_lastReportedHeight == null ||
          (nextHeight - _lastReportedHeight!).abs() > 0.5) {
        _lastReportedHeight = nextHeight;
        callback(nextHeight);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final content = KeyedSubtree(key: _measureKey, child: widget.child);
    if (widget.onHeightChanged == null) {
      return content;
    }
    return NotificationListener<SizeChangedLayoutNotification>(
      onNotification: (_) {
        _scheduleMeasure();
        return false;
      },
      child: SizeChangedLayoutNotifier(child: content),
    );
  }
}

class UnifiedInlineAttachmentChip extends StatelessWidget {
  const UnifiedInlineAttachmentChip({
    super.key,
    this.chipKey,
    this.removeKey,
    required this.label,
    required this.icon,
    required this.iconColor,
    required this.backgroundColor,
    required this.enabled,
    required this.removeTooltip,
    this.onRemove,
  });

  final Key? chipKey;
  final Key? removeKey;
  final String label;
  final IconData icon;
  final Color iconColor;
  final Color backgroundColor;
  final bool enabled;
  final String removeTooltip;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      key: chipKey,
      height: 34,
      padding: const EdgeInsets.fromLTRB(9, 4, 4, 4),
      decoration: BoxDecoration(
        color: backgroundColor,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 15, color: iconColor),
          const SizedBox(width: 6),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 168),
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontSize: 12,
                color: tokens.textPrimary,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          if (onRemove != null) ...[
            const SizedBox(width: 4),
            SizedBox.square(
              dimension: 26,
              child: IconButton(
                key: removeKey,
                tooltip: removeTooltip,
                padding: EdgeInsets.zero,
                visualDensity: VisualDensity.compact,
                onPressed: enabled ? onRemove : null,
                icon: Icon(
                  Icons.close_rounded,
                  size: 14,
                  color: tokens.textMuted,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

extension _ComposerAttachments on _UnifiedChatComposerShellState {
  Widget _attachmentStrip(String keyPrefix, AppThemeTokens tokens) => Padding(
    padding: const EdgeInsets.fromLTRB(10, 8, 10, 4),
    child: SizedBox(
      width: double.infinity,
      child: SingleChildScrollView(
        key: widget.attachmentsStripKey,
        scrollDirection: Axis.horizontal,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (var i = 0; i < widget.pendingWorkspaceFileRefs.length; i += 1)
              Padding(
                padding: EdgeInsets.only(
                  right:
                      (i + 1 < widget.pendingWorkspaceFileRefs.length ||
                          widget.pendingAttachments.isNotEmpty)
                      ? 6
                      : 0,
                ),
                child: UnifiedInlineAttachmentChip(
                  label:
                      '${widget.pendingWorkspaceFileRefs[i].path} · ${widget.pendingWorkspaceFileRefs[i].readableSize}',
                  icon: Icons.alternate_email_rounded,
                  iconColor: tokens.accent,
                  backgroundColor: tokens.accentSoft,
                  enabled: widget.enabled && !widget.submitting,
                  removeTooltip: context.tr('移除引用'),
                  onRemove: widget.onRemoveWorkspaceFileRef == null
                      ? null
                      : () => widget.onRemoveWorkspaceFileRef!(i),
                ),
              ),
            for (var i = 0; i < widget.pendingAttachments.length; i += 1)
              Padding(
                padding: EdgeInsets.only(
                  right: i + 1 < widget.pendingAttachments.length ? 6 : 0,
                ),
                child: _pendingAttachment(i, keyPrefix, tokens),
              ),
          ],
        ),
      ),
    ),
  );

  Widget _pendingAttachment(int index, String prefix, AppThemeTokens tokens) {
    final item = widget.pendingAttachments[index];
    final enabled = widget.enabled && !widget.submitting;
    final remove = widget.onRemoveAttachment;
    final key = ValueKey('$prefix-$index');
    final removeKey = ValueKey('$prefix-remove-$index');
    final tooltip = context.tr('移除附件');
    if (isSupportedSessionImageAttachment(item.name)) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox.square(
            dimension: AppViewportHeight.of(context) < 460 ? 48 : 52,
            child: PendingImageTile(
              key: key,
              image: item,
              attachments: widget.pendingAttachments,
            ),
          ),
          IconButton(
            key: removeKey,
            tooltip: tooltip,
            icon: const Icon(Icons.cancel, size: 20),
            onPressed: enabled && remove != null ? () => remove(index) : null,
          ),
        ],
      );
    }
    return UnifiedInlineAttachmentChip(
      chipKey: key,
      removeKey: removeKey,
      label: '${item.name} · ${item.readableSize}',
      icon: Icons.insert_drive_file_outlined,
      iconColor: tokens.textSecondary,
      backgroundColor: tokens.surfaceSoft,
      enabled: enabled,
      removeTooltip: tooltip,
      onRemove: remove == null ? null : () => remove(index),
    );
  }
}

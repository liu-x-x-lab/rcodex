import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../l10n/app_text.dart';
import '../../models/extension_center.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';
import 'extension_source_labels.dart';
import 'extension_source_menu.dart';

class ExtensionSourceSelector extends StatefulWidget {
  const ExtensionSourceSelector({
    super.key,
    required this.sources,
    required this.selectedSourceId,
    required this.onSelected,
  });

  final List<ExtensionSourceModel> sources;
  final String selectedSourceId;
  final ValueChanged<String> onSelected;

  @override
  State<ExtensionSourceSelector> createState() =>
      _ExtensionSourceSelectorState();
}

class _ExtensionSourceSelectorState extends State<ExtensionSourceSelector> {
  bool _menuOpen = false;

  Future<void> _showMenu(ExtensionSourceModel selected) async {
    if (_menuOpen) return;
    AppScope.read(context).binding.focusManager.primaryFocus?.unfocus();
    setState(() => _menuOpen = true);
    try {
      final sourceId = await showExtensionSourceMenu(
        context: context,
        sources: widget.sources,
        selectedSourceId: selected.sourceId,
      );
      // 菜单打开期间来源可能刷新或页面关闭，只回传仍有效的新选择。
      if (!mounted ||
          sourceId == null ||
          sourceId == widget.selectedSourceId ||
          !widget.sources.any((source) => source.sourceId == sourceId)) {
        return;
      }
      widget.onSelected(sourceId);
    } finally {
      if (mounted) setState(() => _menuOpen = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.sources.isEmpty) return const SizedBox.shrink();
    final selected = widget.sources.firstWhere(
      (source) => source.sourceId == widget.selectedSourceId,
      orElse: () => widget.sources.first,
    );
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return Semantics(
      button: true,
      expanded: _menuOpen,
      child: Material(
        key: const ValueKey('extension-source-selector'),
        color: tokens.surface,
        borderRadius: AppSettingsStyle.panelRadius,
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          borderRadius: AppSettingsStyle.panelRadius,
          onTap: () => _showMenu(selected),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  context.tr('扩展来源'),
                  style: textTheme.labelMedium?.copyWith(
                    color: tokens.textMuted,
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    // 不限制行数和高度，避免紧凑下拉框把真实字体上下裁掉。
                    Expanded(
                      child: Text(
                        extensionSourceDisplayName(context, selected),
                        style: textTheme.bodyLarge?.copyWith(
                          color: tokens.textPrimary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Icon(
                      _menuOpen
                          ? Icons.keyboard_arrow_up_rounded
                          : Icons.keyboard_arrow_down_rounded,
                      size: 22,
                      color: tokens.textMuted,
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  extensionSourceSubtitle(context, selected),
                  style: textTheme.bodySmall?.copyWith(color: tokens.textMuted),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

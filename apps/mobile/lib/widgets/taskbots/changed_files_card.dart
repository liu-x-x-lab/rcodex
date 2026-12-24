import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';
import '../gateway_file_actions.dart';

class ChangedFilesCard extends StatefulWidget {
  const ChangedFilesCard({super.key, required this.files, this.onOpenFile});
  final List<String> files;
  final void Function(BuildContext, String)? onOpenFile;
  @override
  State<ChangedFilesCard> createState() => _ChangedFilesCardState();
}

class _ChangedFilesCardState extends State<ChangedFilesCard> {
  bool expanded = false;

  @override
  Widget build(BuildContext context) {
    final files = widget.files;
    if (files.isEmpty) return const SizedBox.shrink();
    final inline = files.length <= 5;
    final tokens = context.appThemeTokens;
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: BorderRadius.circular(12),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          InkWell(
            onTap: () {
              if (inline) {
                setState(() => expanded = !expanded);
                return;
              }
              showAppModalBottomSheet<void>(
                context: context,
                isScrollControlled: true,
                maxHeightRatio: 0.78,
                builder: (_) => _FileSearch(files, widget.onOpenFile),
              );
            },
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.difference_outlined,
                      size: 16,
                      color: tokens.textSecondary,
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        context.tr('改动文件'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(fontWeight: FontWeight.w600),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      '${files.length}',
                      style: TextStyle(
                        color: tokens.textSecondary,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    const SizedBox(width: 4),
                    Icon(
                      !inline
                          ? Icons.chevron_right
                          : expanded
                          ? Icons.expand_less
                          : Icons.expand_more,
                      size: 18,
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (inline)
            AnimatedSize(
              duration: AppMotion.resolve(context, AppMotion.fast),
              child: expanded
                  ? Column(
                      children: [
                        for (final path in files)
                          _PathRow(path, widget.onOpenFile),
                      ],
                    )
                  : const SizedBox.shrink(),
            ),
        ],
      ),
    );
  }
}

class _PathRow extends StatefulWidget {
  _PathRow(this.path, this.open) : super(key: ValueKey(path));
  final String path;
  final void Function(BuildContext, String)? open;
  @override
  State<_PathRow> createState() => _PathRowState();
}

class _PathRowState extends State<_PathRow> {
  Timer? reset;
  bool copied = false;
  @override
  void dispose() {
    reset?.cancel();
    super.dispose();
  }

  Future<void> copy() async {
    await Clipboard.setData(ClipboardData(text: widget.path));
    if (!mounted) return;
    HapticFeedback.selectionClick();
    AppToast.show(context, context.tr('路径已复制'));
    reset?.cancel();
    setState(() => copied = true);
    reset = Timer(const Duration(milliseconds: 1600), () {
      if (mounted) {
        setState(() => copied = false);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final path = widget.path;
    final split = path.lastIndexOf(RegExp(r'[/\\]')) + 1;
    final name = path.substring(split);
    final t = context.appThemeTokens;
    final open = widget.open;
    final icon = AnimatedSwitcher(
      duration: AppMotion.resolve(context, AppMotion.fast),
      child: Icon(
        copied ? Icons.check_rounded : Icons.copy_rounded,
        key: ValueKey(copied),
        size: 16,
        color: copied ? t.success : t.textSecondary,
      ),
    );
    return Column(
      children: [
        Divider(
          height: 1,
          thickness: .5,
          indent: 12,
          endIndent: 12,
          color: t.border.withValues(alpha: .45),
        ),
        Row(
          children: [
            Expanded(
              child: Semantics(
                button: true,
                label: open == null
                    ? context.tr('复制路径')
                    : "${context.tr('打开文件')} $name",
                child: InkWell(
                  onTap: open == null
                      ? copy
                      : () {
                          HapticFeedback.selectionClick();
                          open(context, path);
                        },
                  child: Container(
                    constraints: const BoxConstraints(minHeight: 44),
                    padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
                    child: Row(
                      children: [
                        Icon(
                          taskBotFileIcon(path),
                          size: 15,
                          color: t.textSecondary,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text.rich(
                            TextSpan(
                              children: [
                                TextSpan(
                                  text: name,
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w600,
                                    color: t.textPrimary,
                                  ),
                                ),
                                if (split > 0)
                                  TextSpan(
                                    text: '  ${path.substring(0, split)}',
                                    style: TextStyle(color: t.textSecondary),
                                  ),
                              ],
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontFamily: 'JetBrainsMono',
                              fontSize: 12,
                              fontWeight: FontWeight.w400,
                            ),
                          ),
                        ),
                        const SizedBox(width: 4),
                        if (open != null)
                          Icon(
                            Icons.chevron_right_rounded,
                            size: 15,
                            color: t.textMuted,
                          )
                        else
                          icon,
                      ],
                    ),
                  ),
                ),
              ),
            ),
            if (open != null) ...[
              Container(
                width: 1,
                height: 18,
                margin: const EdgeInsets.symmetric(horizontal: 2),
                color: t.border.withValues(alpha: .55),
              ),
              SizedBox.square(
                dimension: 44,
                child: IconButton(
                  tooltip: context.tr('复制路径'),
                  onPressed: copy,
                  icon: icon,
                ),
              ),
            ],
          ],
        ),
      ],
    );
  }
}

class _FileSearch extends StatefulWidget {
  const _FileSearch(this.files, this.onOpenFile);
  final List<String> files;
  final void Function(BuildContext, String)? onOpenFile;
  @override
  State<_FileSearch> createState() => _FileSearchState();
}

class _FileSearchState extends State<_FileSearch> {
  final input = TextEditingController();
  late List<String> matches = widget.files;
  void filter(String text) {
    final query = text.toLowerCase().trim();
    setState(
      () => matches = query.isEmpty
          ? widget.files
          : widget.files.where((p) => p.toLowerCase().contains(query)).toList(),
    );
  }

  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(12),
    child: Column(
      children: [
        Text(
          '${context.tr('改动文件')} · ${matches.length}',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        TextField(
          controller: input,
          onChanged: filter,
          decoration: InputDecoration(
            hintText: context.tr('搜索路径'),
            prefixIcon: const Icon(Icons.search),
            suffixIcon: input.text.isEmpty
                ? null
                : IconButton(
                    tooltip: context.tr('清空筛选'),
                    icon: const Icon(Icons.clear),
                    onPressed: () {
                      input.clear();
                      filter('');
                    },
                  ),
          ),
        ),
        Expanded(
          child: matches.isEmpty
              ? Center(child: Text(context.tr('没有匹配的文件')))
              : ListView.builder(
                  itemCount: matches.length,
                  itemBuilder: (_, i) =>
                      _PathRow(matches[i], widget.onOpenFile),
                ),
        ),
      ],
    ),
  );
}

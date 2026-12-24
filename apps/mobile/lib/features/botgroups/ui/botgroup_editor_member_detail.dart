part of 'botgroup_editor_sheet_view.dart';

TextStyle _caption(Color color) => TextStyle(
  color: color,
  fontSize: 12,
  fontFeatures: const [FontFeature.tabularFigures()],
);
String _model(BotGroupManualMemberDraftItem m) =>
    (m.bot.model ?? '').trim().isEmpty ? m.bot.provider : m.bot.model!;

Widget _pill(String text, Color bg, Color fg) => Container(
  decoration: BoxDecoration(
    color: bg,
    borderRadius: BorderRadius.circular(999),
  ),
  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
  child: Text(
    text,
    style: _caption(fg).copyWith(fontSize: 11, fontWeight: FontWeight.w600),
  ),
);

ThemeData _softTheme(BuildContext context, {bool nested = false}) {
  final theme = Theme.of(context);
  final t = context.appThemeTokens;
  final border = OutlineInputBorder(
    borderRadius: BorderRadius.circular(12),
    borderSide: BorderSide.none,
  );
  return theme.copyWith(
    inputDecorationTheme: theme.inputDecorationTheme.copyWith(
      filled: true,
      fillColor: nested ? t.surface : t.surfaceSoft,
      border: border,
      enabledBorder: border,
      focusedBorder: border.copyWith(
        borderSide: BorderSide(color: t.primary, width: 1.5),
      ),
    ),
  );
}

/// 直接编辑主表单持有的草稿，点遮罩或下滑也不会丢失已输入的专长。
class _MemberDetail extends StatefulWidget {
  const _MemberDetail({
    required this.item,
    required this.workspace,
    required this.last,
    required this.previousLead,
    required this.onPromote,
    required this.onWrite,
    required this.onEdit,
  });
  final BotGroupManualMemberDraftItem item;
  final bool workspace, last;
  final String? previousLead;
  final VoidCallback onPromote, onEdit;
  final ValueChanged<bool> onWrite;
  @override
  State<_MemberDetail> createState() => _MemberDetailState();
}

class _MemberDetailState extends State<_MemberDetail> {
  @override
  Widget build(BuildContext context) {
    final m = widget.item;
    final t = context.appThemeTokens;
    final original = m.bot.description.trim().characters.take(300).toString();
    final controller = m.focusController;
    return Theme(
      data: _softTheme(context),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                TaskBotAvatar(avatar: m.bot.avatar, size: 40),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        m.bot.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        _model(m),
                        style: _caption(t.textMuted),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                TextButton(
                  key: const ValueKey('botgroup-member-detail-done-btn'),
                  onPressed: () => Navigator.pop(context),
                  child: Text(context.tr('完成')),
                ),
              ],
            ),
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.only(top: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      decoration: BoxDecoration(
                        color: t.surfaceSoft,
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          ConstrainedBox(
                            constraints: const BoxConstraints(minHeight: 52),
                            child: Row(
                              children: [
                                Expanded(child: Text(context.tr('设为群负责人'))),
                                if (m.isLead)
                                  _pill(
                                    context.tr('当前负责人'),
                                    t.surface,
                                    t.primary,
                                  )
                                else
                                  Switch.adaptive(
                                    key: ValueKey(
                                      'botgroup-member-lead-switch-${m.bot.id}',
                                    ),
                                    value: false,
                                    onChanged: (_) {
                                      widget.onPromote();
                                      setState(() {});
                                    },
                                  ),
                              ],
                            ),
                          ),
                          if (m.isLead && widget.previousLead != null)
                            Text(
                              '${context.tr('原负责人')} · ${widget.previousLead}',
                              style: _caption(t.textSecondary),
                            ),
                          if (widget.workspace) ...[
                            Divider(
                              height: 0.5,
                              thickness: 0.5,
                              color: AppModalStyle.innerDividerColor(t),
                            ),
                            ConstrainedBox(
                              constraints: const BoxConstraints(minHeight: 52),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Text(context.tr('允许修改工作区文件')),
                                  ),
                                  Switch.adaptive(
                                    key: ValueKey(
                                      'botgroup-member-write-switch-${m.bot.id}',
                                    ),
                                    value:
                                        !m.isLead &&
                                        isWritableMemberRole(m.role),
                                    onChanged: m.isLead
                                        ? null
                                        : (v) {
                                            widget.onWrite(v);
                                            setState(() {});
                                          },
                                  ),
                                ],
                              ),
                            ),
                          ],
                          if (m.isLead)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: Text(
                                widget.workspace
                                    ? context.tr('群负责人默认只读，移交负责人后可开启')
                                    : context.tr('如需变更，请在其他成员中设为负责人'),
                                style: _caption(t.textMuted),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 8),
                    ValueListenableBuilder(
                      valueListenable: controller,
                      builder: (ctx, value, _) {
                        final n = value.text.characters.length;
                        return ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 48),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  context.tr('职能 / 专长（可选）'),
                                  style: _caption(t.textSecondary),
                                ),
                              ),
                              if (original.isNotEmpty && value.text != original)
                                TextButton(
                                  onPressed: () {
                                    controller.text = original;
                                    widget.onEdit();
                                  },
                                  child: Text(
                                    context.tr('恢复默认简介'),
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                ),
                              Text(
                                '$n/300',
                                style: _caption(
                                  n >= 270 ? t.warning : t.textMuted,
                                ),
                              ),
                            ],
                          ),
                        );
                      },
                    ),
                    TextField(
                      key: ValueKey('botgroup-member-focus-${m.bot.id}'),
                      controller: controller,
                      minLines: 4,
                      maxLines: 7,
                      maxLength: 300,
                      onChanged: (_) => widget.onEdit(),
                      decoration: InputDecoration(
                        counterText: '',
                        hintText: context.tr('例如：前端交互、API 设计与质量审查'),
                      ),
                    ),
                    const SizedBox(height: 16),
                    TextButton.icon(
                      key: const ValueKey('botgroup-member-detail-remove-btn'),
                      onPressed: widget.last
                          ? null
                          : () => Navigator.pop(context, true),
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 48),
                        backgroundColor: t.dangerSoft,
                        foregroundColor: t.danger,
                        disabledForegroundColor: t.danger.withValues(
                          alpha: 0.45,
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      icon: const Icon(Icons.person_remove_outlined),
                      label: Text(context.tr('移出群聊')),
                    ),
                    if (widget.last)
                      Text(
                        context.tr('群内至少保留 1 位成员'),
                        style: _caption(t.textMuted),
                        textAlign: TextAlign.center,
                      ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// 展示顺序与主草稿一致，移交时只更新角色标记。

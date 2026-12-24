part of 'session_input_bar_view.dart';

class _QuickPromptManagerResult {
  const _QuickPromptManagerResult({
    required this.customPrompts,
    required this.hiddenDefaultPrompts,
  });

  final List<String> customPrompts;
  final List<String> hiddenDefaultPrompts;
}

class _QuickPromptManagerSheet extends StatefulWidget {
  const _QuickPromptManagerSheet({
    required this.initialCustomPrompts,
    required this.initialHiddenDefaultPrompts,
    required this.storageService,
  });

  final List<String> initialCustomPrompts;
  final List<String> initialHiddenDefaultPrompts;
  final PromptStorage storageService;

  @override
  State<_QuickPromptManagerSheet> createState() =>
      _QuickPromptManagerSheetState();
}

class _QuickPromptManagerSheetState extends State<_QuickPromptManagerSheet> {
  late final _c = QuickPromptController(
    widget.storageService,
    custom: widget.initialCustomPrompts,
    hidden: widget.initialHiddenDefaultPrompts,
  );
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _body(context),
  );
  Widget _body(BuildContext context) {
    final tokens = context.appThemeTokens;
    final bottomInset = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + bottomInset),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('常用指令'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              IconButton(
                tooltip: context.tr('关闭'),
                onPressed: () => Navigator.of(context).pop(),
                icon: const Icon(Icons.close_rounded),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final prompt in _c.defaults)
                InputChip(
                  label: Text(SessionText.localizeDefaultQuickPrompt(prompt)),
                  visualDensity: VisualDensity.compact,
                  onDeleted: () => _c.deleteDefaultPrompt(prompt),
                  deleteIcon: const Icon(Icons.close_rounded, size: 16),
                ),
              if (_c.defaults.isEmpty)
                Text(
                  context.tr('系统预设已全部隐藏'),
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
                ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _c.input,
            maxLength: PromptStorage.maxSessionQuickPromptLength,
            decoration: InputDecoration(
              labelText: context.tr('自定义指令'),
              errorText: _c.error,
              suffixIcon: IconButton(
                tooltip: _c.editing == null
                    ? context.tr('新增')
                    : context.tr('保存'),
                onPressed: _c.saveDraft,
                icon: Icon(
                  _c.editing == null ? Icons.add_rounded : Icons.check_rounded,
                ),
              ),
            ),
            textInputAction: TextInputAction.done,
            onSubmitted: (_) => _c.saveDraft(),
          ),
          const SizedBox(height: 8),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 300),
            child: _c.custom.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    child: Text(
                      context.tr('暂无自定义指令'),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                  )
                : ListView.separated(
                    shrinkWrap: true,
                    itemCount: _c.custom.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 8),
                    itemBuilder: (context, index) {
                      final prompt = _c.custom[index];
                      return Material(
                        color: tokens.surfaceSoft,
                        borderRadius: AppSettingsStyle.controlRadius,
                        child: ListTile(
                          shape: const RoundedRectangleBorder(
                            borderRadius: AppSettingsStyle.controlRadius,
                          ),
                          title: Text(
                            prompt,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          trailing: Wrap(
                            spacing: 2,
                            children: [
                              IconButton(
                                tooltip: context.tr('上移'),
                                onPressed: index == 0
                                    ? null
                                    : () => _c.movePrompt(index, -1),
                                icon: const Icon(Icons.arrow_upward_rounded),
                              ),
                              IconButton(
                                tooltip: context.tr('下移'),
                                onPressed: index == _c.custom.length - 1
                                    ? null
                                    : () => _c.movePrompt(index, 1),
                                icon: const Icon(Icons.arrow_downward_rounded),
                              ),
                              IconButton(
                                tooltip: context.tr('编辑'),
                                onPressed: () => _c.editPrompt(index),
                                icon: const Icon(Icons.edit_rounded),
                              ),
                              IconButton(
                                tooltip: context.tr('删除'),
                                onPressed: () => _c.deletePrompt(index),
                                icon: const Icon(Icons.delete_outline_rounded),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: () => Navigator.of(context).pop(
                _QuickPromptManagerResult(
                  customPrompts: _c.custom,
                  hiddenDefaultPrompts: _c.hidden,
                ),
              ),
              child: Text(context.tr('完成')),
            ),
          ),
        ],
      ),
    );
  }
}

extension _PromptManager on _SessionInputBarState {
  Future<void> _openQuickPromptManager() async {
    final prompts = _prompts;
    final result = await showAppModalBottomSheet<_QuickPromptManagerResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) {
        return _QuickPromptManagerSheet(
          initialCustomPrompts: prompts.custom,
          initialHiddenDefaultPrompts: prompts.hidden,
          storageService: prompts.storage,
        );
      },
    );
    if (result != null && mounted && identical(prompts, _prompts)) {
      try {
        await prompts.save(result.customPrompts, result.hiddenDefaultPrompts);
      } catch (_) {
        if (mounted && identical(prompts, _prompts)) {
          AppToast.showError(context, context.tr('保存失败，请重试'));
          await prompts.load();
        }
      }
    }
  }
}

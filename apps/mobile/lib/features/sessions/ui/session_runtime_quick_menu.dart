part of 'session_runtime_quick_selector_view.dart';

extension _QuickMenu on _SessionRuntimeQuickSelectorState {
  static const double _menuTextMaxWidth = 184;
  Future<void> _selectReasoningEffort(String? reasoningEffort) async {
    final activeModel = _activeModel(_availableModels);
    await _saveWithFeedback(
      () => widget.onSelected(
        SessionRuntimeConfigDraft(
          model: widget.supportsModel
              ? _normalizeModel(widget.selectedModel)
              : null,
          reasoningEffort: widget.supportsReasoningEffort
              ? reasoningEffort
              : null,
          serviceTier: !widget.supportsServiceTier
              ? null
              : activeModel == null
              ? widget.serviceTier
              : normalizeServiceTierForModel(widget.serviceTier, activeModel),
          permissionMode: widget.includePermissionMode
              ? widget.permissionMode
              : null,
        ),
      ),
      closeAfterSelection: false,
    );
  }

  Future<void> _selectServiceTier(String? serviceTier) async {
    await _saveWithFeedback(
      () => widget.onSelected(
        SessionRuntimeConfigDraft(
          model: widget.supportsModel
              ? _normalizeModel(widget.selectedModel)
              : null,
          reasoningEffort: widget.supportsReasoningEffort
              ? widget.reasoningEffort
              : null,
          serviceTier: widget.supportsServiceTier ? serviceTier : null,
          permissionMode: widget.includePermissionMode
              ? widget.permissionMode
              : null,
        ),
      ),
      closeAfterSelection: false,
    );
  }

  Future<void> _selectModel(
    RuntimeModelOptionModel model, {
    required bool closeAfterSelection,
  }) async {
    final activeModel = model;
    await _saveWithFeedback(
      () => widget.onSelected(
        SessionRuntimeConfigDraft(
          model: widget.supportsModel ? model.id : null,
          reasoningEffort: widget.supportsReasoningEffort
              ? normalizeReasoningEffortForModel(
                  widget.reasoningEffort,
                  activeModel,
                )
              : null,
          serviceTier: widget.supportsServiceTier
              ? normalizeServiceTierForModel(widget.serviceTier, activeModel)
              : null,
          permissionMode: widget.includePermissionMode
              ? widget.permissionMode
              : null,
        ),
      ),
      closeAfterSelection: closeAfterSelection,
    );
  }

  List<Widget> _rootMenuChildren() {
    final activeModel = _activeModel(_availableModels);
    final efforts = activeModel == null
        ? const <String>[]
        : reasoningEffortsForModel(activeModel);
    final supportsFast =
        widget.supportsServiceTier &&
        activeModel?.supportedServiceTiers.contains('fast') == true;
    return [
      SessionRuntimeControlPanel(
        showSurface: false,
        modelLabel: compactModelLabel(widget.modelLabel),
        // 只列模型原生档位，未选择时不伪造 low 或 none。
        reasoningEffort: widget.supportsReasoningEffort
            ? widget.reasoningEffort
            : null,
        reasoningOptions: widget.supportsReasoningEffort
            ? [
                for (final effort in efforts)
                  SessionRuntimeReasoningOption(
                    value: effort,
                    label: reasoningEffortLabelForModel(activeModel, effort),
                  ),
              ]
            : const [],
        supportsModel: widget.supportsModel && widget.showModelSelector,
        supportsFast: supportsFast,
        fastEnabled: supportsFast && widget.serviceTier == 'fast',
        enabled: widget.enabled && !_savingModel,
        onModelPressed: widget.supportsModel && widget.showModelSelector
            ? () => _updateMenu(() => _showModels = true)
            : null,
        onReasoningChanged: (effort) =>
            unawaited(_selectReasoningEffort(effort)),
        onReasoningReselected: () {},
        onRefresh: () => unawaited(_refreshCatalog()),
        refreshing: _refreshing,
        onFastChanged: (enabled) =>
            unawaited(_selectServiceTier(enabled ? 'fast' : null)),
      ),
    ];
  }

  List<Widget> _modelMenuChildren(double maxHeight) {
    return [
      SessionRuntimeModelPanel(
        showSurface: false,
        models: _availableModels,
        providerLabel: _providerCatalog?.label,
        selectedModel: _feedbackModel ?? _normalizeModel(widget.selectedModel),
        enabled: widget.enabled && !_savingModel,
        maxHeight: maxHeight,
        onRefresh: () => unawaited(_refreshCatalog()),
        refreshing: _refreshing,
        onBack: () {
          if (widget.startWithModels) {
            _menuController.close();
          } else {
            _cancelSelectionClose();
            _updateMenu(() {
              _savingModel = false;
              _feedbackModel = null;
              _showModels = false;
            });
          }
        },
        onSelected: (model) {
          final hasReasoning =
              widget.supportsReasoningEffort &&
              reasoningEffortsForModel(model).isNotEmpty;
          if (!widget.enabled || _savingModel) return;
          // 无档位模型保留列表勾选反馈；有档位仍在同一浮层进入下一步。
          _updateMenu(() {
            _feedbackModel = model.id;
            if (hasReasoning) _showModels = false;
          });
          unawaited(_selectModel(model, closeAfterSelection: !hasReasoning));
        },
      ),
    ];
  }

  List<Widget> _menuChildren(double maxHeight) {
    if (_loading) {
      return const [
        SizedBox(
          width: 184,
          height: 48,
          child: Center(
            child: SizedBox.square(
              dimension: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
          ),
        ),
      ];
    }
    if (_loadFailed) {
      return [
        MenuItemButton(
          // 重试在原浮层内完成，不触发菜单自动关闭与异步重开之间的竞争。
          closeOnActivate: false,
          style: _menuItemStyle(36),
          onPressed: () => unawaited(_loadModelsAndOpen()),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.refresh_rounded, size: 18),
              const SizedBox(width: 6),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: _menuTextMaxWidth),
                child: Text(
                  context.tr('重新加载模型'),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
        _MenuFadeTail(color: context.appThemeTokens.surface),
      ];
    }
    if (widget.unifiedPanel) {
      final selectedId =
          _feedbackModel ??
          _normalizeModel(widget.selectedModel) ??
          _normalizeModel(_providerCatalog?.defaultModelOption?.id) ??
          _normalizeModel(widget.effectiveModel);
      final activeModel =
          _findModel(_availableModels, selectedId) ??
          _activeModel(_availableModels);
      final efforts = activeModel == null
          ? const <String>[]
          : reasoningEffortsForModel(activeModel);
      final supportsFast =
          widget.supportsServiceTier &&
          activeModel?.supportedServiceTiers.contains('fast') == true;
      return [
        SessionRuntimeUnifiedPanel(
          showSurface: true,
          models: _availableModels,
          selectedModel: selectedId,
          modelLabel: compactModelLabel(widget.modelLabel),
          providerHint: widget.providerHint ?? _providerCatalog?.provider,
          providerLabel: _providerCatalog?.label,
          reasoningEffort: widget.supportsReasoningEffort
              ? widget.reasoningEffort
              : null,
          reasoningOptions: widget.supportsReasoningEffort
              ? [
                  if (widget.allowUnsetReasoning && efforts.isNotEmpty)
                    SessionRuntimeReasoningOption(
                      value: '',
                      label: context.tr('不指定'),
                    ),
                  for (final effort in efforts)
                    SessionRuntimeReasoningOption(
                      value: effort,
                      label: reasoningEffortLabelForModel(activeModel, effort),
                    ),
                ]
              : const [],
          supportsModel: widget.supportsModel && widget.showModelSelector,
          supportsFast: supportsFast,
          fastEnabled: supportsFast && widget.serviceTier == 'fast',
          enabled: widget.enabled && !_savingModel,
          maxHeight: maxHeight,
          onRefresh: () => unawaited(_refreshCatalog()),
          refreshing: _refreshing,
          onModelSelected: (model) {
            if (!widget.enabled || _savingModel) return;
            final modelHasReasoning =
                widget.supportsReasoningEffort &&
                reasoningEffortsForModel(model).isNotEmpty;
            final modelHasFast =
                widget.supportsServiceTier &&
                model.supportedServiceTiers.contains('fast');
            final keepOpen = modelHasReasoning || modelHasFast;
            _updateMenu(() {
              _feedbackModel = model.id;
            });
            unawaited(_selectModel(model, closeAfterSelection: !keepOpen));
          },
          onReasoningChanged: (effort) => unawaited(
            _selectReasoningEffort((effort?.isEmpty ?? true) ? null : effort),
          ),
          onReasoningReselected: () {},
          onFastChanged: (enabled) =>
              unawaited(_selectServiceTier(enabled ? 'fast' : null)),
        ),
      ];
    }
    final showModels = _showModels && widget.supportsModel;
    return [
      SessionRuntimePanelSurface(
        contentPadding: EdgeInsets.zero,
        // 外壳保持同一个表面，切换时仅挂载当前步骤，关闭交由 MenuAnchor 原生动画统一退场。
        child: ClipRRect(
          borderRadius: SessionRuntimePanelSurface.borderRadius,
          child: AnimatedSize(
            key: const ValueKey('session-runtime-stage-size'),
            duration: sessionSelectionMotionDuration(context),
            curve: Curves.easeOutCubic,
            alignment: Alignment.bottomCenter,
            child: SessionSelectionTransition(
              stage: showModels ? 'models' : 'reasoning',
              offset: Offset(showModels ? 10 : -10, 0),
              child: showModels
                  ? _modelMenuChildren(maxHeight).single
                  : _rootMenuChildren().single,
            ),
          ),
        ),
      ),
    ];
  }

  Widget _buildContextUsageButton(BuildContext context, int percentage) {
    final tokens = context.appThemeTokens;
    final label = '${context.tr('上下文已用')} $percentage%';
    return MenuAnchor(
      controller: _contextUsageMenuController,
      useRootOverlay: true,
      alignmentOffset: const Offset(0, -4),
      style: MenuStyle(
        minimumSize: const WidgetStatePropertyAll(Size(0, 0)),
        maximumSize: const WidgetStatePropertyAll(Size(180, 64)),
        backgroundColor: WidgetStatePropertyAll(AppModalStyle.surface(tokens)),
        surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        shadowColor: WidgetStatePropertyAll(
          tokens.shadow.withValues(alpha: 0.12),
        ),
        elevation: const WidgetStatePropertyAll(2),
        side: const WidgetStatePropertyAll(BorderSide.none),
        padding: const WidgetStatePropertyAll(EdgeInsets.zero),
        shape: WidgetStatePropertyAll(AppModalStyle.shape(tokens, menu: true)),
        alignment: AlignmentDirectional.topStart,
      ),
      menuChildren: [
        Padding(
          key: const ValueKey('context-window-usage-popover'),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          child: Text(
            label,
            maxLines: 1,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textSecondary,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
      ],
      builder: (context, controller, child) {
        return Tooltip(
          message: context.tr('查看上下文用量'),
          child: Semantics(
            button: true,
            label: label,
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                key: const ValueKey('context-window-usage-button'),
                onTap: () {
                  if (_menuController.isOpen) {
                    _menuController.close();
                  }
                  if (controller.isOpen) {
                    controller.close();
                  } else {
                    controller.open();
                  }
                },
                borderRadius: BorderRadius.circular(8),
                child: SizedBox(
                  width: 28,
                  height: 36,
                  child: Center(
                    child: ContextWindowUsageIndicator(percentage: percentage),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _MenuFadeTail extends StatelessWidget {
  const _MenuFadeTail({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 28,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [color, color.withValues(alpha: 0)],
          ),
        ),
      ),
    );
  }
}

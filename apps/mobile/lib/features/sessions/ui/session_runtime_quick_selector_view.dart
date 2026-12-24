import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../utils/model_display.dart';
import '../../../widgets/context_window_usage_indicator.dart';
import '../../../widgets/provider_icon.dart';
import '../../../widgets/session_reasoning_effort_icon.dart';
import '../../../widgets/session_runtime_config_sheet.dart';
import '../../../widgets/session_runtime_control_panel.dart';
import '../../../widgets/session_runtime_model_panel.dart';
import '../../../widgets/session_runtime_panel_surface.dart';
import '../../../widgets/session_runtime_unified_panel.dart';
import '../../../widgets/session_selection_label.dart';
import '../../../di/app_scope.dart';

part 'session_runtime_quick_menu.dart';
part 'session_runtime_quick_controls.dart';

class SessionRuntimeQuickSelector extends StatefulWidget {
  const SessionRuntimeQuickSelector({
    super.key,
    this.providerConfigId,
    required this.modelLabel,
    required this.selectedModel,
    required this.effectiveModel,
    required this.reasoningEffort,
    this.serviceTier,
    this.permissionMode,
    this.includePermissionMode = true,
    this.supportsModel = true,
    this.supportsReasoningEffort = true,
    this.allowUnsetReasoning = false,
    this.openModelsWhenUnset = false,
    this.showModelSelector = true,
    this.startWithModels = false,
    this.supportsServiceTier = true,
    this.showContextUsage = true,
    this.minAnchorHeight = 36,
    this.menuHorizontalInset = 0,
    this.menuMaxWidth = double.infinity,
    this.unifiedPanel = false,
    this.alignMenuToStart = false,
    this.providerHint,
    this.contextUsedTokens,
    this.contextWindowTokens = 0,
    required this.enabled,
    required this.loadAvailableModels,
    this.loadProviderCatalog,
    this.onRefreshCatalog,
    required this.onSelected,
  });

  final String modelLabel;
  final String? providerConfigId;
  final String? selectedModel;
  final String effectiveModel;
  final String? reasoningEffort;
  final String? serviceTier;
  final String? permissionMode;
  final bool includePermissionMode;
  final bool supportsModel;
  final bool supportsReasoningEffort;
  // 对话可省略上游推理参数；与模型原生的 none/off 档位不同。
  final bool allowUnsetReasoning;
  final bool openModelsWhenUnset;
  final bool showModelSelector;
  final bool startWithModels;
  final bool supportsServiceTier;
  final bool showContextUsage;
  // 设置表单使用更大的触控区域，会话工具栏继续保留紧凑高度。
  final double minAnchorHeight;
  // 设置页面的悬浮面板保留侧边安全距离，聊天区沿用默认全宽展示。
  final double menuHorizontalInset;
  final double menuMaxWidth;
  final bool unifiedPanel;
  // 左对齐表单入口开启后贴齐锚点起始侧，会话工具栏默认贴齐视口右侧安全线。
  final bool alignMenuToStart;
  final String? providerHint;
  final int? contextUsedTokens;
  final int contextWindowTokens;
  final bool enabled;
  final Future<List<RuntimeModelOptionModel>> Function() loadAvailableModels;
  final Future<RuntimeModelProviderModel?> Function()? loadProviderCatalog;
  final Future<RuntimeModelProviderModel?> Function()? onRefreshCatalog;
  final Future<void> Function(SessionRuntimeConfigDraft config) onSelected;

  @override
  State<SessionRuntimeQuickSelector> createState() =>
      _SessionRuntimeQuickSelectorState();
}

class _SessionRuntimeQuickSelectorState
    extends State<SessionRuntimeQuickSelector> {
  final GlobalKey _anchorButtonKey = GlobalKey();
  final MenuController _menuController = MenuController();
  final MenuController _contextUsageMenuController = MenuController();
  Rect? _anchorRectInOverlay;
  List<RuntimeModelOptionModel> _availableModels = const [];
  RuntimeModelProviderModel? _providerCatalog;
  bool _hasLoadedCatalog = false;
  bool _loading = false;
  bool _refreshing = false;
  bool _loadFailed = false;
  bool _showModels = false;
  bool _savingModel = false;
  bool _menuOpen = false;
  int _modelLoadGeneration = 0;
  Timer? _selectionCloseTimer;
  int _selectionGeneration = 0;
  String? _feedbackModel;

  void _updateMenu(VoidCallback update) {
    if (mounted) setState(update);
  }

  void _cancelSelectionClose() {
    _selectionCloseTimer?.cancel();
    _selectionCloseTimer = null;
    _selectionGeneration += 1;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (ModalRoute.of(context)?.isCurrent == false) {
      _cancelSelectionClose();
      _savingModel = false;
      _feedbackModel = null;
    }
  }

  @override
  void dispose() {
    _cancelSelectionClose();
    super.dispose();
  }

  Future<void> _saveWithFeedback(
    Future<void> Function() save, {
    bool closeAfterSelection = false,
  }) async {
    if (!widget.enabled) return;
    if (closeAfterSelection && _savingModel) return;
    _cancelSelectionClose();
    final generation = _selectionGeneration;
    var feedbackElapsed = false;
    var saved = false;
    void closeWhenReady() {
      if (mounted &&
          generation == _selectionGeneration &&
          feedbackElapsed &&
          saved &&
          _menuController.isOpen) {
        // 直接交由 MenuAnchor 原生动画平滑退场，避免双重缩放淡出产生停顿感。
        _menuController.close();
      }
    }

    if (closeAfterSelection) {
      // 无推理档位模型选定后保留短暂勾选反馈，随后由 MenuAnchor 原生平滑收起。
      _selectionCloseTimer = Timer(const Duration(milliseconds: 120), () {
        _selectionCloseTimer = null;
        feedbackElapsed = true;
        closeWhenReady();
      });
      setState(() => _savingModel = true);
    }
    try {
      await save();
      saved = true;
      if (closeAfterSelection) {
        closeWhenReady();
      }
    } catch (_) {
      if (mounted && generation == _selectionGeneration) {
        _cancelSelectionClose();
        if (_savingModel || _feedbackModel != null) {
          setState(() {
            _savingModel = false;
            _feedbackModel = null;
          });
        }
      }
      rethrow;
    }
    if (mounted &&
        generation == _selectionGeneration &&
        !closeAfterSelection &&
        _savingModel) {
      setState(() => _savingModel = false);
    }
  }

  @override
  void didUpdateWidget(covariant SessionRuntimeQuickSelector oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.providerConfigId == widget.providerConfigId) {
      return;
    }
    _modelLoadGeneration += 1;
    _cancelSelectionClose();
    _savingModel = false;
    _feedbackModel = null;
    _menuOpen = false;
    _menuController.close();
    _availableModels = const [];
    _providerCatalog = null;
    _hasLoadedCatalog = false;
    _loading = false;
    _refreshing = false;
    _loadFailed = false;
    _showModels = false;
  }

  String? _normalizeModel(String? value) {
    final normalized = value?.trim();
    return normalized == null || normalized.isEmpty ? null : normalized;
  }

  RuntimeModelOptionModel? _findModel(
    List<RuntimeModelOptionModel> models,
    String? value,
  ) {
    final normalized = _normalizeModel(value);
    if (normalized == null) {
      return null;
    }
    for (final model in models) {
      if (_normalizeModel(model.id) == normalized) {
        return model;
      }
    }
    return null;
  }

  RuntimeModelOptionModel? _activeModel(List<RuntimeModelOptionModel> models) {
    return _findModel(models, widget.selectedModel) ??
        _findModel(models, widget.effectiveModel);
  }

  ButtonStyle _menuItemStyle(double height) {
    return ButtonStyle(
      minimumSize: WidgetStatePropertyAll(Size(0, height)),
      backgroundColor: const WidgetStatePropertyAll(Colors.transparent),
      padding: const WidgetStatePropertyAll(
        EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      ),
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      visualDensity: VisualDensity.compact,
      shape: WidgetStatePropertyAll(const RoundedRectangleBorder()),
    );
  }

  bool _shouldShowModelsInitially() {
    return widget.showModelSelector &&
        widget.supportsModel &&
        (widget.startWithModels ||
            (widget.openModelsWhenUnset &&
                _normalizeModel(widget.selectedModel) == null));
  }

  Rect? _measureAnchorRectInOverlay() {
    final buttonContext = _anchorButtonKey.currentContext;
    if (buttonContext == null) return null;
    final buttonBox = buttonContext.findRenderObject();
    if (buttonBox is! RenderBox || !buttonBox.hasSize || !buttonBox.attached) {
      return null;
    }
    final overlayState = Overlay.maybeOf(buttonContext, rootOverlay: true);
    final overlayBox = overlayState?.context.findRenderObject();
    if (overlayBox is! RenderBox ||
        !overlayBox.hasSize ||
        !overlayBox.attached) {
      return null;
    }
    final topLeft = buttonBox.localToGlobal(Offset.zero, ancestor: overlayBox);
    return topLeft & buttonBox.size;
  }

  Future<void> _handleAnchorPressed() async {
    if (!widget.enabled || _loading) {
      return;
    }
    if (_contextUsageMenuController.isOpen) {
      _contextUsageMenuController.close();
    }
    if (_menuController.isOpen) {
      _menuController.close();
      return;
    }
    // 已有本地缓存目录时直接展开浮层，不再重复发起拉取请求。
    if (_hasLoadedCatalog && !_loadFailed) {
      setState(() {
        _anchorRectInOverlay = _measureAnchorRectInOverlay();
        _showModels = _shouldShowModelsInitially();
      });
      _menuController.open();
      return;
    }
    await _loadModelsAndOpen();
  }

  Future<void> _loadModelsAndOpen() async {
    if (_loading) {
      return;
    }
    setState(() {
      _anchorRectInOverlay = _measureAnchorRectInOverlay();
      _loading = true;
      _loadFailed = false;
      _showModels = false;
    });
    final generation = ++_modelLoadGeneration;
    // 先展开，慢请求只更新浮层内容，用户提前关闭时不会被响应重新打开。
    if (!_menuController.isOpen) _menuController.open();

    try {
      final shouldLoadModels =
          widget.supportsModel ||
          widget.supportsReasoningEffort ||
          widget.supportsServiceTier;
      final providerCatalogLoader = widget.loadProviderCatalog;
      final providerCatalog = shouldLoadModels && providerCatalogLoader != null
          ? await providerCatalogLoader()
          : null;
      final models = !shouldLoadModels
          ? const <RuntimeModelOptionModel>[]
          : providerCatalogLoader == null
          ? await widget.loadAvailableModels()
          : providerCatalog?.models ?? const <RuntimeModelOptionModel>[];
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() {
        _availableModels = models;
        _providerCatalog = providerCatalog;
        _hasLoadedCatalog = true;
        _loading = false;
        // 入口先选具体模型，再进入该模型的思考档位；新建页的独立强度入口只开档位。
        _showModels = _shouldShowModelsInitially();
      });
    } catch (_) {
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() {
        _loading = false;
        _loadFailed = true;
      });
    }
  }

  Future<void> _refreshCatalog() async {
    if (!widget.enabled || _loading || _refreshing) {
      return;
    }
    final generation = _modelLoadGeneration;
    setState(() => _refreshing = true);
    try {
      final refreshLoader =
          widget.onRefreshCatalog ?? widget.loadProviderCatalog;
      final shouldLoadModels =
          widget.supportsModel ||
          widget.supportsReasoningEffort ||
          widget.supportsServiceTier;
      final providerCatalog = shouldLoadModels && refreshLoader != null
          ? await refreshLoader()
          : null;
      final models = !shouldLoadModels
          ? const <RuntimeModelOptionModel>[]
          : refreshLoader == null
          ? await widget.loadAvailableModels()
          : providerCatalog?.models ?? const <RuntimeModelOptionModel>[];
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() {
        _availableModels = models;
        _providerCatalog = providerCatalog;
        _hasLoadedCatalog = true;
        _loadFailed = false;
        _refreshing = false;
      });
    } catch (_) {
      if (!mounted || generation != _modelLoadGeneration) {
        return;
      }
      setState(() => _refreshing = false);
    }
  }

  @override
  Widget build(BuildContext context) => _buildControls(context);
}

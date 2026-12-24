import '../features/settings/state/settings_page_dependencies.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/settings_ui.dart';
import '../l10n/app_text.dart';
import '../utils/app_haptics.dart';

import '../theme/app_theme_factory.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/settings_scaffold.dart';
import '../di/app_scope.dart';

import '../features/settings/state/chat_background_settings_controller.dart';
import '../features/settings/ui/chat_background_preview_stage.dart';
import '../features/settings/ui/chat_background_thumbnail.dart';
import '../features/settings/ui/chat_background_gallery_widgets.dart';
export '../features/settings/ui/chat_background_thumbnail.dart'
    show ChatBackgroundThumbnailPreview;
export '../features/settings/state/chat_background_settings_controller.dart'
    show ChatBackgroundImagePicker, defaultPickChatBackgroundImage;

/// 聊天背景设置二级页：浅色/深色双槽独立编辑、0ms 实时跨主题预览与一次应用生效。
class ChatBackgroundSettingsScreen extends StatefulWidget {
  const ChatBackgroundSettingsScreen({super.key, this.service, this.pickImage});

  final ChatBackgroundSettingsService? service;

  /// 留空时由 defaultPickChatBackgroundImage 使用 AppMediaPickerService 读取单张图片。
  final ChatBackgroundImagePicker? pickImage;

  @override
  State<ChatBackgroundSettingsScreen> createState() =>
      _ChatBackgroundSettingsScreenState();
}

class _ChatBackgroundSettingsScreenState
    extends State<ChatBackgroundSettingsScreen> {
  late final ChatBackgroundSettingsController c;
  bool _initialized = false;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_initialized) return;
    _initialized = true;
    c = ChatBackgroundSettingsController(
      widget.service ?? AppScope.read(context).chatBackgroundSettings,
      Theme.of(context).brightness,
      pickImage: widget.pickImage,
      onError: (message) => AppToast.showError(context, message),
    );
  }

  @override
  void dispose() {
    c.dispose();
    super.dispose();
  }

  Future<void> _applyAndClose() async {
    if (await c.apply() && mounted) {
      AppHaptics.confirm();
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: c, builder: (context, _) => _page(context));
  Widget _page(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;

    final isPreviewDark = c.editingBrightness == Brightness.dark;
    final previewTheme = isPreviewDark
        ? AppThemeFactory.warmCharcoal()
        : AppThemeFactory.warmPaper();

    final canApply = c.hasChanges && !c.saving && !c.pickingImage;
    return PopScope<bool>(
      canPop: !c.saving && !c.hasChanges && !c.hasLightDraft && !c.hasDarkDraft,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop || c.saving || c.applied) return;
        if (await confirmDiscardSettings(context) && mounted) {
          Navigator.of(this.context).pop();
        }
      },
      child: SettingsScaffold(
        appBar: AppFloatingAppBar(
          title: Text(context.tr('聊天背景')),
          actions: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              child: FilledButton(
                key: const ValueKey('chat-bg-apply-btn'),
                style: FilledButton.styleFrom(
                  minimumSize: const Size(64, 36),
                  maximumSize: const Size(double.infinity, 36),
                  tapTargetSize: MaterialTapTargetSize.padded,
                ),
                onPressed: canApply ? _applyAndClose : null,
                child: c.saving
                    ? SizedBox.square(
                        dimension: 14,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: colorScheme.onPrimary,
                        ),
                      )
                    : Text(context.tr('应用')),
              ),
            ),
          ],
        ),
        body: SafeArea(
          top: false,
          child: AbsorbPointer(
            absorbing: c.saving,
            child: LayoutBuilder(
              builder: (context, box) {
                final wide = box.maxWidth >= 720;
                final previewHeight = wide
                    ? (box.maxHeight - 136).clamp(175.0, 440.0)
                    : (box.maxHeight * .37).clamp(186.0, 204.0);
                final stage = buildBackgroundStage(
                  c,
                  context,
                  previewTheme,
                  previewHeight,
                );
                final sync = buildBackgroundSync(c, context);
                final gallery = buildBackgroundGallery(c, previewTheme);
                if (wide) {
                  final left = box.maxWidth * .45;
                  return Row(
                    children: [
                      SizedBox(
                        width: left,
                        child: SingleChildScrollView(
                          child: Column(children: [stage, sync]),
                        ),
                      ),
                      Expanded(child: gallery),
                    ],
                  );
                }
                // 矮屏保留可滚动的预览区，画廊始终有独立的操作空间。
                if (box.maxHeight < 480) {
                  return Column(
                    children: [
                      Expanded(
                        child: SingleChildScrollView(
                          child: Column(children: [stage, sync]),
                        ),
                      ),
                      Expanded(child: gallery),
                    ],
                  );
                }
                return Column(
                  children: [
                    stage,
                    Expanded(child: gallery),
                    sync,
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

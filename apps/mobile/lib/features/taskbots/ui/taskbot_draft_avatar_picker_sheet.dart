import 'dart:async';

import 'package:flutter/material.dart';

import '../../../di/app_scope.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_worklog.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../state/taskbot_preset_avatar_loader.dart';

/// 新建智能体时的纯本地头像草稿选择弹窗（不依赖 botId，直接挑选内置预设或配色矢量头像）。
Future<TaskBotAvatarConfig?> showTaskBotDraftAvatarPickerSheet(
  BuildContext context, {
  required AuthConfig? config,
  required TaskBotAvatarConfig initialAvatar,
  TaskBotPresetAvatarApi gatewayApi = const TaskBotPresetAvatarApi(),
}) {
  // 在打开弹层前捕获调用方依赖，避免跨 Navigator 丢失局部缓存。
  final loader = TaskBotPresetAvatarLoader(
    AppScope.read(context).botAvatarCache,
    gatewayApi,
  );
  return showAppModalBottomSheet<TaskBotAvatarConfig>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
    builder: (_) => _TaskBotDraftAvatarPickerBody(
      config: config,
      initialAvatar: initialAvatar,
      loader: loader,
    ),
  );
}

class _TaskBotDraftAvatarPickerBody extends StatefulWidget {
  const _TaskBotDraftAvatarPickerBody({
    required this.config,
    required this.initialAvatar,
    required this.loader,
  });

  final AuthConfig? config;
  final TaskBotAvatarConfig initialAvatar;
  final TaskBotPresetAvatarLoader loader;

  @override
  State<_TaskBotDraftAvatarPickerBody> createState() =>
      _TaskBotDraftAvatarPickerBodyState();
}

class _TaskBotDraftAvatarPickerBodyState
    extends State<_TaskBotDraftAvatarPickerBody> {
  static const _palettes = <String>[
    'coral',
    'ocean',
    'iris',
    'moss',
    'amber',
    'rose',
    'cyan',
    'slate',
  ];

  late TaskBotAvatarConfig _selected = widget.initialAvatar;
  List<TaskBotPresetAvatarModel> _presets = const [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    unawaited(_loadPresets());
  }

  Future<void> _loadPresets() async {
    final config = widget.config;
    if (config == null) {
      if (mounted) setState(() => _loading = false);
      return;
    }
    final cached = widget.loader.peek(config);
    if (cached != null && cached.isNotEmpty) {
      if (mounted) {
        setState(() {
          _presets = cached;
          _loading = false;
        });
      }
      return;
    }
    try {
      final list = await widget.loader.load(config);
      if (!mounted) return;
      setState(() {
        _presets = list;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final sheetContent = Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              TaskBotAvatar(avatar: _selected, size: 44),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  context.tr('选择智能体头像'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              FilledButton(
                key: const ValueKey('taskbot-draft-avatar-confirm-btn'),
                onPressed: () => Navigator.of(context).pop(_selected),
                child: Text(context.tr('确定')),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_presets.isNotEmpty)
            Flexible(
              child: GridView.builder(
                shrinkWrap: true,
                itemCount: _presets.length,
                gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: 4,
                  mainAxisSpacing: 8,
                  crossAxisSpacing: 8,
                  childAspectRatio: 0.85,
                ),
                itemBuilder: (context, index) {
                  final preset = _presets[index];
                  final selected =
                      _selected.mediaUrl?.trim() == preset.mediaUrl.trim();
                  return InkWell(
                    key: ValueKey('taskbot-draft-preset-${preset.id}'),
                    borderRadius: BorderRadius.circular(12),
                    onTap: () =>
                        setState(() => _selected = preset.toAvatarConfig()),
                    child: Container(
                      padding: const EdgeInsets.all(6),
                      decoration: BoxDecoration(
                        color: selected
                            ? tokens.primarySoft
                            : tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: selected
                              ? tokens.primary
                              : tokens.border.withValues(alpha: 0.65),
                          width: selected ? 1.4 : 0.8,
                        ),
                      ),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          TaskBotAvatar(
                            avatar: preset.toAvatarConfig(),
                            size: 40,
                          ),
                          const SizedBox(height: 4),
                          Text(
                            preset.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.labelSmall,
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            )
          else
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                for (final palette in _palettes)
                  InkWell(
                    key: ValueKey('taskbot-draft-palette-$palette'),
                    borderRadius: BorderRadius.circular(12),
                    onTap: () => setState(() {
                      _selected = TaskBotAvatarConfig(
                        mascot: palette,
                        palette: palette,
                      );
                    }),
                    child: Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        color: _selected.palette == palette
                            ? tokens.primarySoft
                            : tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: _selected.palette == palette
                              ? tokens.primary
                              : tokens.border.withValues(alpha: 0.7),
                        ),
                      ),
                      child: TaskBotAvatar(
                        avatar: TaskBotAvatarConfig(
                          mascot: palette,
                          palette: palette,
                        ),
                        size: 40,
                      ),
                    ),
                  ),
              ],
            ),
        ],
      ),
    );
    if (widget.config != null) {
      return TaskBotAvatarScope(config: widget.config!, child: sheetContent);
    }
    return sheetContent;
  }
}

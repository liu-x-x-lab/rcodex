import 'dart:async';

import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../features/taskbots/state/taskbot_access.dart';
import '../media_picker_actions.dart';
import '../../l10n/app_text.dart';
import '../../l10n/domains/bot_memory_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../../models/taskbot_worklog.dart';
import '../../theme/app_modal_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';
import 'taskbot_avatar.dart';

/// 数字员工头像设置弹窗：支持选择 16 款内置职能预设头像，或上传自定义图片/动图头像。
Future<TaskBotModel?> showTaskBotAvatarPickerSheet(
  BuildContext context, {
  required AuthConfig config,
  required TaskBotModel bot,
  GatewayApi gatewayApi = const GatewayApi(),
  BotAvatarCacheService? cacheService,
}) {
  return showAppModalBottomSheet<TaskBotModel>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
    builder: (_) => _TaskBotAvatarPickerSheetBody(
      config: config,
      bot: bot,
      gatewayApi: gatewayApi,
      cacheService: cacheService,
    ),
  );
}

class _TaskBotAvatarPickerSheetBody extends StatefulWidget {
  const _TaskBotAvatarPickerSheetBody({
    required this.config,
    required this.bot,
    required this.gatewayApi,
    this.cacheService,
  });

  final AuthConfig config;
  final TaskBotModel bot;
  final GatewayApi gatewayApi;
  final BotAvatarCacheService? cacheService;

  @override
  State<_TaskBotAvatarPickerSheetBody> createState() =>
      _TaskBotAvatarPickerSheetBodyState();
}

class _TaskBotAvatarPickerSheetBodyState
    extends State<_TaskBotAvatarPickerSheetBody> {

  late TaskBotAvatarConfig _draft = widget.bot.avatar;
  List<TaskBotPresetAvatarModel> _presets = const [];
  bool _loadingPresets = true;
  bool _uploading = false;
  bool _saving = false;
  String? _error;

  BotAvatarCacheService get _cache =>
      widget.cacheService ?? AppScope.read(context).botAvatarCache;

  @override
  void initState() {
    super.initState();
    final cached = _cache.peekPresetAvatars(widget.config);
    if (cached != null && cached.isNotEmpty) {
      _presets = cached;
      _loadingPresets = false;
    } else {
      unawaited(_loadPresets());
    }
  }

  Future<void> _loadPresets({bool forceRefresh = false}) async {
    setState(() {
      _loadingPresets = true;
      _error = null;
    });
    try {
      final list = await _cache.getPresetAvatars(
        widget.config,
        forceRefresh: forceRefresh,
        loader: () => widget.gatewayApi.fetchTaskBotPresetAvatars(
          widget.config,
        ),
      );
      if (!mounted) return;
      setState(() {
        _presets = list;
        _loadingPresets = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString().replaceFirst('Exception: ', '');
        _loadingPresets = false;
      });
    }
  }

  Future<void> _pickAndUploadCustomAvatar(BuildContext anchor) async {
    if (_uploading || _saving) return;
    setState(() => _uploading = true);
    try {
      final picked = await pickAvatarMedia(anchor);
      if (picked == null || !mounted) return;
      final bytes = await picked.readBytes();
      if (!mounted) return;
      final uploaded = await widget.gatewayApi.uploadTaskBotAvatarMedia(
        widget.config,
        bytes: bytes,
      );
      if (!mounted) return;
      setState(() {
        _draft = TaskBotAvatarConfig(
          mascot: _draft.mascot,
          accessory: _draft.accessory,
          palette: _draft.palette,
          mediaUrl: uploaded.mediaUrl,
          mediaKind: uploaded.mediaKind,
          posterUrl: uploaded.posterUrl,
        );
      });
      AppToast.showSuccess(context, context.tr('自定义头像已上传，点击保存后生效'));
    } catch (error) {
      if (!mounted) return;
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _save() async {
    if (_saving || _uploading) return;
    setState(() => _saving = true);
    try {
      final cache = _cache;
      final config = widget.config;
      final updatedBot = await widget.gatewayApi.updateTaskBotAvatar(
        widget.config,
        widget.bot.id,
        _draft,
      );
      unawaited(
        cache.putBotAvatar(config, updatedBot.id, updatedBot.avatar),
      );
      if (!mounted) return;
      Navigator.of(context).pop(updatedBot);
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    return PopScope(
      canPop: !_uploading && !_saving,
      child: Stack(children: [
        Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
            Row(
              children: [
                TaskBotAvatar(
                  avatar: _draft,
                  size: 52,
                  authConfig: widget.config,
                  gatewayApi: widget.gatewayApi,
                  cacheService: widget.cacheService,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        BotMemoryText.changeAvatarFor(widget.bot.name),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 8,
              runSpacing: 6,
              children: [
                Builder(
                  builder: (anchor) => OutlinedButton.icon(
                    key: const ValueKey('taskbot-avatar-upload-button'),
                    onPressed: _uploading || _saving
                        ? null
                        : () =>
                              unawaited(_pickAndUploadCustomAvatar(anchor)),
                    icon: _uploading
                        ? const SizedBox.square(
                            dimension: 14,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                            ),
                          )
                        : const Icon(Icons.upload_rounded, size: 18),
                    label: Text(context.tr(_uploading ? '上传中…' : '上传头像')),
                  ),
                ),
                FilledButton(
                  key: const ValueKey('taskbot-avatar-save-button'),
                  onPressed: _saving || _uploading
                      ? null
                      : () => unawaited(_save()),
                  child: _saving
                      ? const SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : Text(context.tr('保存头像')),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Flexible(
              child: _loadingPresets
                  ? const Center(
                      child: Padding(
                        padding: EdgeInsets.all(24),
                        child: CircularProgressIndicator(),
                      ),
                    )
                  : _error != null && _presets.isEmpty
                  ? Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_error!, textAlign: TextAlign.center),
                          const SizedBox(height: 8),
                          TextButton(
                            onPressed: () =>
                                unawaited(_loadPresets(forceRefresh: true)),
                            child: Text(context.tr('重试')),
                          ),
                        ],
                      ),
                    )
                  : GridView.builder(
                      shrinkWrap: true,
                      itemCount: _presets.length,
                      gridDelegate:
                          const SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: 4,
                            mainAxisSpacing: 10,
                            crossAxisSpacing: 10,
                            childAspectRatio: 0.78,
                          ),
                      itemBuilder: (context, index) {
                        final preset = _presets[index];
                        final selected =
                            _draft.mediaUrl?.trim() == preset.mediaUrl.trim();
                        return InkWell(
                          key: ValueKey('taskbot-preset-avatar-${preset.id}'),
                          borderRadius: BorderRadius.circular(12),
                          onTap: () => setState(() {
                            _draft = preset.toAvatarConfig();
                          }),
                          child: Container(
                            padding: const EdgeInsets.all(6),
                            decoration: BoxDecoration(
                              color: selected
                                  ? tokens.primarySoft
                                  : tokens.surfaceSoft,
                              borderRadius: BorderRadius.circular(12),
                              border: selected
                                  ? Border.all(
                                      color: tokens.primary,
                                      width: 1.8,
                                    )
                                  : null,
                            ),
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                TaskBotAvatar(
                                  avatar: preset.toAvatarConfig(),
                                  size: 42,
                                  authConfig: widget.config,
                                  gatewayApi: widget.gatewayApi,
                                  cacheService: widget.cacheService,
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  preset.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context)
                                      .textTheme
                                      .labelSmall
                                      ?.copyWith(
                                        fontWeight: selected
                                            ? FontWeight.w700
                                            : FontWeight.w500,
                                      ),
                                ),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
    ),
        if (_uploading) const LinearProgressIndicator(),
      ]),
    );
  }
}

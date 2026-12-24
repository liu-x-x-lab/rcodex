import '../features/computer_use/ui/browser_host.dart';
import '../features/taskbots/ui/taskbot_feed_viewport.dart';
import '../features/taskbots/ui/taskbot_detail_composer.dart';
import '../features/taskbots/ui/taskbot_center_stage.dart';
import '../features/taskbots/ui/taskbot_spotlight_overlay.dart';
import '../di/app_scope.dart';
import '../routing/app_router.dart';
import '../features/taskbots/ui/taskbot_message_tile.dart';
import '../features/taskbots/ui/taskbot_approval_sheet.dart';
import '../widgets/dispatch/dispatch_card.dart';
import '../widgets/dispatch/dispatch_sheet.dart';
import '../widgets/dispatch/callback_views.dart';
import 'botgroup_detail_screen.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import '../widgets/media_picker_actions.dart';
import '../widgets/message_reedit.dart';

import '../l10n/app_text.dart';
import '../widgets/taskbots/taskbot_pins.dart';
import '../models/auth_config.dart';
import '../models/input_request.dart';
import '../models/runtime_model_catalog.dart';
import '../models/session_attachment.dart';
import '../models/taskbot.dart';
import '../utils/app_haptics.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/session_detail/older_events_load_header.dart';
import '../widgets/app_ambient_background.dart';
import '../widgets/app_floating_surface.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_toast.dart';
import '../widgets/input_request_bottom_sheet.dart';
import '../widgets/markdown_message_content.dart';
import '../widgets/session_detail/input_request_card.dart';
import '../widgets/target_schedules_sheet.dart';
import '../widgets/taskbots/taskbot_attachment_cards.dart';
import '../widgets/taskbots/taskbot_avatar.dart';
import '../widgets/taskbots/taskbot_avatar_picker_sheet.dart';
import '../widgets/taskbots/taskbot_avatar_states_sheet.dart';
import '../widgets/taskbots/taskbot_brain_sheet.dart';
import '../widgets/taskbots/taskbot_chat_cards.dart';
import '../widgets/taskbots/taskbot_detail_sheets.dart';
import '../widgets/taskbots/taskbot_heartbeat_sheet.dart';
import '../widgets/taskbots/taskbot_live_panel.dart';
import '../widgets/taskbots/taskbot_process_view.dart';
import '../widgets/taskbots/taskbot_settings_sheet.dart';
import '../widgets/taskbots/taskbot_webhook_sheet.dart';
import 'taskbot_files_screen.dart';
import 'taskbot_worklogs_screen.dart';
import '../features/taskbots/state/taskbot_detail_coordinator.dart';
part '../features/taskbots/ui/taskbot_detail_interactions.dart';
part '../features/taskbots/ui/taskbot_detail_scaffold_view.dart';
part '../features/taskbots/ui/taskbot_detail_viewport.dart';
part '../features/taskbots/ui/taskbot_detail_feed.dart';

const double _taskBotJumpShowThresholdPx = 160;
const double _taskBotJumpHideThresholdPx = 40;
const double _taskBotOlderTriggerPx = 220;

class TaskBotDetailScreen extends StatefulWidget
    implements TaskBotDetailTarget {
  const TaskBotDetailScreen({
    super.key,
    required this.config,
    required this.bot,
    this.namespaceId = 'default',
    this.gatewayApi = const GatewayApi(),
    this.gatewaySocket,
    this.providerRepository,
    this.fetchChat,
    this.loadModelCatalog,
    this.updateRuntime,
    this.onOpenSessionList,
    this.onBotInteracted,
    this.onBotUpdated,
    this.onBotSettingsUpdated,
    this.pins,
  });

  @override
  final AuthConfig config;
  @override
  final TaskBotModel bot;
  @override
  final TaskBotPins? pins;
  @override
  final String namespaceId;
  @override
  final GatewayApi gatewayApi;
  @override
  final GatewaySocket? gatewaySocket;
  @override
  final AgentProviderRepository? providerRepository;
  @override
  final Future<TaskBotPrimaryChatView> Function(String botId)? fetchChat;
  @override
  final Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog;
  @override
  final Future<TaskBotModel> Function({
    required String provider,
    String? providerConfigId,
    String? model,
    String? reasoningEffort,
  })?
  updateRuntime;
  final VoidCallback? onOpenSessionList;
  @override
  final ValueChanged<DateTime>? onBotInteracted;
  @override
  final ValueChanged<TaskBotInteractionSnapshot>? onBotUpdated;
  final ValueChanged<TaskBotModel>? onBotSettingsUpdated;

  @override
  State<TaskBotDetailScreen> createState() => _TaskBotDetailScreenState();
}

class _TaskBotDetailScreenState extends State<TaskBotDetailScreen> {
  late final page = _TaskBotDetailPresentation(() => context);
  @override
  void initState() {
    super.initState();
    page.start(widget);
  }

  @override
  void didUpdateWidget(TaskBotDetailScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    page.replace(widget);
  }

  @override
  void dispose() {
    page.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: page,
    builder: (context, _) => BrowserHost(
      bridge: page.browser,
      config: widget.config,
      bot: widget.bot.id,
      thread: page.detailView?.thread.id,
      child: page.build(this.context),
    ),
  );
}

class _TaskBotDetailPresentation
    extends TaskBotDetailCoordinator<TaskBotDetailScreen>
    implements TaskBotDetailEffects {
  _TaskBotDetailPresentation(this._context);
  final BuildContext Function() _context;
  @override
  WidgetsBinding get binding => _dependencies.binding;
  BuildContext get context => _context();
  void start(TaskBotDetailScreen target) {
    initialize(target, this);
  }

  void replace(TaskBotDetailScreen target) {
    final oldWidget = widget;
    if (oldWidget.bot.id != target.bot.id ||
        oldWidget.config != target.config) {
      _dispatchSession = null;
    }
    update(target);
  }

  @override
  void dispose() {
    super.dispose();
    _localPins.dispose();
  }

  final _localPins = TaskBotPins();
  TaskBotPins get _pins => widget.pins ?? _localPins;

  bool _inputSheetOpen = false;

  DispatchSession? _dispatchSession;
  DispatchSession get _dispatch {
    final thread = detailView?.thread.id ?? '';
    // 不同助手或账号可能使用相同的线程 ID，派发凭据和群成员缓存仅限当前目标。
    final cached = _dispatchSession;
    if (cached == null ||
        cached.threadId != thread ||
        cached.botId != detailBot.id ||
        cached.config != widget.config ||
        !identical(cached.api, widget.gatewayApi)) {
      _dispatchSession = DispatchSession(
        widget.gatewayApi,
        widget.config,
        detailBot.id,
        thread,
      );
    }
    return _dispatchSession!;
  }

  @override
  void extracted(int value) =>
      AppToast.show(context, '${context.tr("已自动提炼人格档案")}（$value%）');
  @override
  Future<bool> confirmClear(Future<void> Function() confirm) =>
      showClearTaskBotChatConfirmDialog(
        context,
        botName: detailBot.name,
        onConfirm: confirm,
      );
  @override
  AppDependencies get dependencies => _dependencies;
  late final _dependencies = AppScope.read(context);
  @override
  Future<List<PickedFileItem>> pick(int limit, SessionAddAction action) =>
      pickChatAttachments(context, remaining: limit, action: action);
  @override
  void error(String text) => AppToast.showError(context, context.tr(text));
  @override
  void notice(String text) => AppToast.show(context, context.tr(text));
  @override
  void limit(int slots) => AppToast.show(
    context,
    slots == 0
        ? context.tr('单条消息最多附带 5 个附件')
        : context.tr('最多附带 5 个附件，已保留前 N 个').replaceFirst('N', '$slots'),
  );
  @override
  void onScroll() => _handleChatScroll();
  @override
  Listenable get localPins => _localPins;
  @override
  void scroll({bool immediate = false}) => _scrollToEnd(immediate: immediate);
}

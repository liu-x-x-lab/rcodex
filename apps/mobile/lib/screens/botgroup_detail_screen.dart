import '../features/botgroups/ui/botgroup_todo_sheet.dart';
import '../di/app_scope.dart';
import '../routing/app_router.dart';
import '../features/botgroups/ui/botgroup_dock.dart';
import '../features/botgroups/ui/botgroup_feed.dart';
import '../features/botgroups/ui/botgroup_message_actions_sheet.dart';
import '../features/botgroups/ui/botgroup_dispatched_source_card.dart';
import '../widgets/dispatch/callback_views.dart';
import 'taskbot_detail_screen.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/media_picker_actions.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/botgroup.dart';
import '../models/gateway_event.dart';
import '../models/input_request.dart';
import '../models/session_attachment.dart';
import '../models/taskbot.dart';
import '../utils/app_haptics.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';
import 'botgroup_files_screen.dart';
import '../widgets/app_ambient_background.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_toast.dart';
import '../widgets/botgroups/botgroup_detail_sheets.dart';
import '../widgets/botgroups/botgroup_editor_sheet.dart';
import '../widgets/botgroups/botgroup_live_panel.dart';
import '../widgets/botgroups/botgroup_pending_actions.dart';
import '../widgets/botgroups/botgroup_mention_widgets.dart';
import '../widgets/botgroups/botgroup_mention_draft.dart';
import '../widgets/botgroups/botgroup_workflow_cards.dart';
import '../widgets/input_request_bottom_sheet.dart';
import '../widgets/target_schedules_sheet.dart';
import '../widgets/taskbots/taskbot_avatar.dart';
import '../features/botgroups/state/botgroup_detail_coordinator.dart';
import '../features/botgroups/state/botgroup_outbound_models.dart';
part '../features/botgroups/ui/botgroup_detail_interactions.dart';
part '../features/botgroups/ui/botgroup_detail_scaffold_view.dart';
part '../features/botgroups/ui/botgroup_detail_viewport.dart';

const double _jumpShowThresholdPx = 160;
const double _jumpHideThresholdPx = 40;
const double _olderLoadThresholdPx = 220;

/// 移动端 BOT 群详情与群聊页：
/// - 支持 Ask 拍板防误触闭环、独立左对齐成员接手消息、交棒自动折叠与回复定位；
/// - 底部收窄为单行实时协作胶囊，按需拉起可拖拽实时流/审批 Sheet 并关闭后停轮询；
/// - 输入栏集成 Steer 中途追加/排队预告条与快捷 `@` 成员条。
class BotGroupDetailScreen extends StatefulWidget
    implements BotGroupDetailTarget {
  const BotGroupDetailScreen({
    super.key,
    required this.config,
    required this.initialGroup,
    this.initialMessageSeq,
    this.namespaceId = 'default',
    this.availableBots = const [],
    this.gatewayApi = const GatewayApi(),
    this.gatewaySocket,
    this.detailCache,
    this.fetchTimeline,
    this.fetchLiveSessionEvents,
    this.sendMessage,
    this.titleAccessory,
    this.onOpenSessionList,
    this.onGroupDeleted,
  });

  @override
  final AuthConfig config;
  @override
  final int? initialMessageSeq;
  @override
  final BotGroupModel initialGroup;
  @override
  final String namespaceId;
  @override
  final List<TaskBotModel> availableBots;
  @override
  final GatewayApi gatewayApi;
  @override
  final GatewaySocket? gatewaySocket;
  @override
  final BotGroupDetailCacheService? detailCache;
  @override
  final Future<BotGroupTimelineResponse> Function({
    int? beforeSeq,
    int? afterSeq,
  })?
  fetchTimeline;
  @override
  final Future<List<GatewayEvent>> Function(String sessionId)?
  fetchLiveSessionEvents;
  @override
  final Future<BotGroupSendResult> Function({
    required String content,
    List<String>? mentions,
    List<SessionAttachmentModel>? attachments,
    bool preferQueue,
  })?
  sendMessage;
  final Widget? titleAccessory;
  final VoidCallback? onOpenSessionList;
  final VoidCallback? onGroupDeleted;

  @override
  State<BotGroupDetailScreen> createState() => _BotGroupDetailScreenState();
}

class _BotGroupDetailScreenState extends State<BotGroupDetailScreen> {
  late final page = _BotGroupDetailPresentation(() => context);
  @override
  void initState() {
    super.initState();
    page.start(widget);
  }

  @override
  void didUpdateWidget(BotGroupDetailScreen oldWidget) {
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
    builder: (context, _) => page.build(this.context),
  );
}

class _BotGroupDetailPresentation
    extends BotGroupDetailCoordinator<BotGroupDetailScreen>
    implements BotGroupDetailEffects {
  _BotGroupDetailPresentation(this._context);
  final BuildContext Function() _context;
  @override
  WidgetsBinding get binding => _dependencies.binding;
  BuildContext get context => _context();
  void start(BotGroupDetailScreen target) {
    initialize(target, this);
    _composerController.addListener(_handleComposerDraftChanged);
  }

  void replace(BotGroupDetailScreen target) {
    update(target);
  }

  @override
  void dispose() {
    super.dispose();
    _composerFocusNode.dispose();
    _composerController.dispose();
  }

  late final _composerController = BotGroupMentionDraft(
    () => detailChat.group.members,
  );
  final FocusNode _composerFocusNode = FocusNode();

  final GlobalKey _listViewportKey = GlobalKey();
  final Map<int, GlobalKey> _messageKeys = <int, GlobalKey>{};

  final _entrances = BotGroupEntrances();

  bool _inputSheetOpen = false;
  bool _choosingPending = false;
  @override
  Set<String> get seen => _entrances.seenEntranceKeys;
  @override
  void clearKeys() => _messageKeys.clear();
  @override
  void clearDraft() {
    _composerController.clear();
    detailOutbound.clearPendingAskReply();
  }
  @override
  void restore(String text) => _prefillDraftAndFocus(text);
  @override
  Future<void> locate(int seq) => _jumpToMessageSeq(seq);
  @override
  bool validApproval(String session, String key) => _pendingActions().any(
    (a) => a.approval?.id == key && a.approval?.sessionId == session,
  );
  @override
  bool validInput(InputRequestModel req) => _pendingActions().any(
    (a) => a.input?.id == req.id && a.input?.sessionId == req.sessionId,
  );
  @override
  ({String content, List<String> handles, bool composing, bool canSteer})
  readDraft() => (
    content: _composerController.content,
    handles: _composerController.handles,
    composing: !_composerController.value.composing.isCollapsed,
    canSteer: _resolveBusyMentionedMembers(
      _composerController.content,
    ).any((m) => m.canSteer),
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
  void onScroll() => _handleTimelineScroll();
  @override
  void scroll({bool immediate = false}) =>
      _scrollToBottom(immediate: immediate);
}

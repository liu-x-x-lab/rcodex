import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../di/app_scope.dart';
import '../features/sessions/state/sessions_shell_controller.dart';
import '../features/sessions/ui/session_action_dialogs.dart';
import '../features/sessions/ui/foreground_approval_sheet.dart';
import '../features/sessions/ui/session_demo_exit.dart';
import '../features/sessions/ui/session_drawer_catalog_tabs.dart';
import '../features/sessions/ui/session_drawer_list_widgets.dart';
import '../features/sessions/ui/session_drawer_sections.dart';
import '../features/sessions/ui/session_drawer_sessions_tab.dart';
import '../features/sessions/ui/session_inline_composer.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_namespace.dart';
import '../models/last_active_main_target.dart';
import '../models/remote_session.dart';
import '../models/session_edge_switcher.dart';
import '../models/session_page.dart';
import '../models/session_type.dart';
import '../models/taskbot.dart';
import '../models/workspace_session_group.dart';
import '../routing/app_router.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_window_layout.dart';
import '../utils/app_haptics.dart';
import '../utils/single_flight_gate.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_motion_switcher.dart';
import '../widgets/app_toast.dart';
import '../widgets/app_update_dialog.dart';
import '../widgets/botgroups/botgroup_create_sheet.dart';
import '../widgets/chat_message_region.dart';
import '../widgets/drawer_category_tabs.dart';
import '../widgets/gateway_connection_path_status.dart';
import '../widgets/gateway_namespace_quick_switch.dart';
import '../widgets/hidden_session_management_controls.dart';
import '../widgets/importable_threads_sheet.dart';
import '../widgets/provider_quota_summary_sheet.dart';
import '../widgets/session_agent_preset_selector.dart';
import '../widgets/session_conversation_pane.dart';
import '../widgets/session_creation_pane.dart';
import '../widgets/session_detail/session_branch_dialog.dart';
import '../widgets/session_drawer_floating_header.dart';
import '../widgets/session_drawer_session_tile.dart';
import '../widgets/session_edge_switcher.dart';
import '../widgets/session_provider_selector.dart';
import '../widgets/session_window_shell.dart';
import '../widgets/taskbots/taskbot_avatar.dart';
import '../widgets/taskbots/taskbot_create_sheet.dart';
import '../widgets/taskbots/taskbot_pins.dart';
import '../widgets/token_usage_drawer_summary.dart';

import 'botgroup_detail_screen.dart';
import 'diagnostics_screen.dart';
import 'directory_picker_screen.dart';
import 'settings_screen.dart';
import 'taskbot_detail_screen.dart';
import 'token_usage_dashboard_screen.dart';

part '../features/sessions/ui/sessions_drawer_shell.dart';
part '../features/sessions/ui/sessions_drawer_actions.dart';
part '../features/sessions/ui/sessions_shell_body.dart';
part '../features/sessions/ui/sessions_interactions.dart';

class SessionsScreen extends StatefulWidget implements SessionsInput {
  const SessionsScreen({
    super.key,
    required this.namespace,
    required this.namespaceRepository,
    required this.storageService,
    required this.onNamespaceChanged,
    this.requestedSessionId,
    this.requestedTargetKind = 'session',
    this.requestedSessionRequestId = 0,
    this.initialMainTarget,
    this.initialCachedSessionList,
  });

  @override
  final GatewayNamespace namespace;
  @override
  final GatewayNamespaceRepository namespaceRepository;
  @override
  final LocalStorageService storageService;
  @override
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;
  @override
  final String? requestedSessionId;
  @override
  final String requestedTargetKind;
  @override
  final int requestedSessionRequestId;
  @override
  final LastActiveMainTarget? initialMainTarget;
  @override
  final CachedSessionListSnapshot? initialCachedSessionList;

  @override
  AuthConfig get config => namespace.config;
  @override
  String get namespaceId => namespace.id;

  @override
  State<SessionsScreen> createState() => _SessionsScreenState();
}

class _SessionsScreenState extends State<SessionsScreen>
    with WidgetsBindingObserver
    implements SessionsPresentation {
  final SingleFlightGate _settingsNavigationGate = SingleFlightGate();
  final SingleFlightGate _namespaceSwitchGate = SingleFlightGate();
  final GlobalKey<ScaffoldState> _shellScaffoldKey = GlobalKey<ScaffoldState>();
  final ScrollController _scrollController = ScrollController();
  final _promptController = TextEditingController();
  final FocusNode _promptFocusNode = FocusNode();
  final _windowKey = GlobalKey<SessionWindowShellState>();
  final ScrollController _sessionsDrawerScrollController = ScrollController();
  final ScrollController _taskBotsDrawerScrollController = ScrollController();
  final ScrollController _botGroupsDrawerScrollController = ScrollController();
  late TaskBotPins _pins = TaskBotPins();

  late final SessionsShellController _shell;
  late final _binding = AppScope.read(context).binding;
  @override
  void initState() {
    super.initState();
    _binding.addObserver(this);
    _shell = SessionsShellController(
      AppScope.read(context),
      widget,
      this,
      _binding,
    );
    _shell.initialize();
  }

  @override
  void didUpdateWidget(SessionsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    _shell.update(widget);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) =>
      _shell.didChangeAppLifecycleState(state);
  @override
  void dispose() {
    _binding.removeObserver(this);
    _shell.dispose();
    _pins.dispose();
    _scrollController.dispose();
    _sessionsDrawerScrollController.dispose();
    _taskBotsDrawerScrollController.dispose();
    _botGroupsDrawerScrollController.dispose();
    _promptController.dispose();
    _promptFocusNode.dispose();
    super.dispose();
  }

  void _dismissPromptKeyboard() {
    _promptFocusNode.unfocus();
  }

  @override
  int get pinRevision => _pins.revision;
  @override
  void syncPins(List<TaskBotModel> bots, int revision) =>
      _pins.sync(bots, revision);
  @override
  bool get split => _windowKey.currentState?.split == true;
  @override
  void closeDrawer() => _shellScaffoldKey.currentState?.closeDrawer();
  @override
  void resetDrawer() {
    _promptController.clear();
    _pins.dispose();
    _pins = TaskBotPins();
    for (final controller in [
      _sessionsDrawerScrollController,
      _taskBotsDrawerScrollController,
      _botGroupsDrawerScrollController,
    ]) {
      if (controller.hasClients) {
        controller.jumpTo(0);
      }
    }
  }

  @override
  void showRelay() {
    AppToast.show(
      context,
      context.tr('已使用中继连接'),
      notificationId: relayConnectionNoticeId,
      presentation: AppToastPresentation.quiet,
      leadingIcon: Icons.alt_route_rounded,
      duration: const Duration(milliseconds: 1800),
    );
  }

  @override
  void dismissRelay() =>
      AppToast.dismiss(notificationId: relayConnectionNoticeId);
  @override
  void showUpdate() => unawaited(showAppUpdateDialog(context));
  @override
  void unavailable(AppRouteKind kind) =>
      AppToast.showError(context, switch (kind) {
        AppRouteKind.botgroup => context.tr('协作群暂不可用，可能已被移除。'),
        AppRouteKind.taskbot => context.tr('智能体暂不可用，可能已被移除。'),
        _ => context.tr('会话暂不可用，可能已被移除。'),
      });
  @override
  void catalogLoadFailed(AppRouteKind kind) =>
      AppToast.showError(context, switch (kind) {
        AppRouteKind.botgroup => context.tr('暂时无法加载协作群，请检查网络后重试。'),
        AppRouteKind.taskbot => context.tr('暂时无法加载智能体，请检查网络后重试。'),
        _ => context.tr('暂时无法加载会话，请检查网络后重试。'),
      });
  @override
  void sessionMissing() =>
      AppToast.show(context, context.tr('执行会话尚未同步，请稍后再试。'));
  @override
  bool get routeVisible => ModalRoute.of(context)?.isCurrent ?? true;
  @override
  Future<void> locateApproval(String sessionId, String approvalId) async {
    final feed = _shell.home;
    final config = _shell.input.config;
    final api = _shell.gatewayApi;
    closeDrawer();
    final target = await showAppModalBottomSheet<RemoteSessionModel>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: 0.72,
      builder: (_) => ListenableBuilder(
        listenable: _shell,
        builder: (_, _) => ForegroundApprovalSheet(
          sessionId: sessionId,
          approvalId: approvalId,
          current: () =>
              mounted &&
              feed.active &&
              _shell.approvalStillPending(sessionId, approvalId),
          fetchSession: () => api.fetchSession(config, sessionId),
          fetchPending: () =>
              api.fetchApprovals(config, sessionId, pendingOnly: true),
          resolve: (decision) => api.resolveApproval(
            config,
            sessionId: sessionId,
            approvalId: approvalId,
            decision: decision,
            note: decision,
          ),
        ),
      ),
    );
    if (!mounted || !feed.active || target == null) return;
    feed.upsertSession(target);
    await _shell.openSession(target);
  }

  @override
  void showApproval(String message, VoidCallback open) => AppToast.show(
    context,
    message,
    actionLabel: context.tr('查看'),
    onAction: open,
  );
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([_shell, _shell.home]),
    builder: (context, _) => _buildHome(context),
  );
}

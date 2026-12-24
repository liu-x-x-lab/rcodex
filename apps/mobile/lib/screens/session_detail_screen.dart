import '../features/computer_use/ui/browser_host.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../di/app_scope.dart';
import '../features/session_detail/state/session_composer_attachment_controller.dart';
import '../features/session_detail/state/session_detail_coordinator.dart';
import '../features/session_detail/state/session_detail_events.dart';
import '../features/session_detail/state/session_runtime_config_controller.dart';
import '../features/session_detail/ui/session_detail_action_sheets.dart';
import '../features/session_detail/ui/session_detail_fork_sheet.dart';
import '../features/session_detail/ui/session_detail_status.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/chat_message.dart';
import '../models/input_request.dart';
import '../models/remote_session.dart';
import '../models/session_attachment.dart';
import '../models/session_change.dart';
import '../models/session_conversation_entry_key.dart';
import '../models/session_conversation_render_row.dart';
import '../models/session_conversation_turn.dart';
import '../models/session_message_search_hit.dart';
import '../models/workspace_file_reference.dart';
import '../routing/app_router.dart';
import '../utils/app_haptics.dart';
import '../utils/navigation_guard.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_toast.dart';
import '../widgets/input_request_bottom_sheet.dart';
import '../widgets/media_picker_actions.dart' show pickChatAttachments;
import '../widgets/message_reedit.dart';
import '../widgets/permission_denied_notice.dart';
import '../widgets/session_detail/input_request_card.dart';
import '../widgets/session_detail/session_action_sheet.dart';
import '../widgets/session_detail/session_branch_dialog.dart';
import '../widgets/session_detail/session_detail_scaffold.dart';
import '../widgets/session_detail/session_inline_message_search.dart';
import '../widgets/session_detail/session_turn_undo_dialog.dart';
import '../widgets/session_runtime_config_sheet.dart';
import '../widgets/workspace_file_reference_sheet.dart';

import 'agent_provider_list_screen.dart';
import 'session_file_diff_screen.dart';
import 'workspace_file_browser_screen.dart';

part '../features/session_detail/ui/session_detail_interactions.dart';
part '../features/session_detail/ui/session_detail_files.dart';
part '../features/session_detail/ui/session_detail_content.dart';

class SessionDetailScreen extends StatefulWidget implements SessionDetailInput {
  const SessionDetailScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.initialSession,
    this.showAppBar = true,
    this.onOpenSessionList,
    this.onSessionInteraction,
    this.onSessionChanged,
    this.onOpenSessionId,
    this.titleAccessory,
    this.gatewayApi,
    this.gatewaySocket,
    this.agentProviderRepository,
    this.conversationStore,
  });

  @override
  final String namespaceId;
  @override
  final AuthConfig config;
  @override
  final RemoteSessionModel initialSession;
  final bool showAppBar;
  final VoidCallback? onOpenSessionList;
  @override
  final VoidCallback? onSessionInteraction;
  @override
  final ValueChanged<RemoteSessionModel>? onSessionChanged;
  final ValueChanged<String>? onOpenSessionId;
  final Widget? titleAccessory;
  @override
  final GatewayApi? gatewayApi;
  @override
  final GatewaySocket? gatewaySocket;
  @override
  final AgentProviderRepository? agentProviderRepository;
  @override
  final SessionConversationStore? conversationStore;

  @override
  State<SessionDetailScreen> createState() => _SessionDetailScreenState();
}

class _SessionDetailScreenState extends State<SessionDetailScreen>
    with WidgetsBindingObserver
    implements SessionDetailPresentation {
  final GlobalKey _conversationListKey = GlobalKey(
    debugLabel: 'session-conversation-list-view',
  );
  final TextEditingController _followUpController = TextEditingController();
  final AsyncActionGate _fileNavigationGate = AsyncActionGate();
  bool _inputSheetOpen = false;
  BuildContext? _pendingSheetContext;

  bool _planPanelCollapsed = true;
  final Map<String, bool> _stageProcessExpanded = {};
  final Set<String> _expandedTurnFileLists = <String>{};
  final GlobalKey _actionsAnchor = GlobalKey();
  final GlobalKey _searchTargetKey = GlobalKey();

  Future<void> get _endOfFrame => _binding.endOfFrame;
  late final SessionDetailCoordinator _detail;
  RemoteSessionModel get _session => _detail.currentSession;
  late final _binding = AppScope.read(context).binding;
  @override
  void initState() {
    super.initState();
    _binding.addObserver(this);
    _detail = SessionDetailCoordinator(
      AppScope.read(context),
      widget,
      this,
      _binding,
    );
    _detail.initialize();
  }

  @override
  void didUpdateWidget(SessionDetailScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    _detail.input = widget;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) =>
      _detail.didChangeAppLifecycleState(state);
  @override
  void dispose() {
    _binding.removeObserver(this);
    _detail.dispose();
    _followUpController.dispose();
    super.dispose();
  }

  @override
  String readPrompt() => _followUpController.text.trim();
  @override
  void clearPrompt() => _followUpController.clear();
  @override
  void showError(String message) {
    if (mounted) AppToast.showError(context, message);
  }

  @override
  void showAlert(String message) {
    if (mounted) AppToast.show(context, message);
  }

  @override
  bool get routeVisible =>
      mounted && (ModalRoute.of(context)?.isCurrent ?? true);
  @override
  Future<void> replaceSession(RemoteSessionModel session) async {
    await AppRouter.replaceWithSessionDetail(
      context,
      (context) => SessionDetailScreen(
        namespaceId: widget.namespaceId,
        config: widget.config,
        initialSession: session,
      ),
    );
  }

  @override
  void closePendingSheet() {
    final sheetContext = _pendingSheetContext;
    if (sheetContext == null || !sheetContext.mounted) {
      return;
    }
    _pendingSheetContext = null;
    Navigator.of(sheetContext).maybePop();
  }

  void _refreshView(VoidCallback change) {
    if (mounted) setState(change);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _detail,
    builder: (context, _) => BrowserHost(
      bridge: _detail.browser,
      config: widget.config,
      session: _session.id,
      child: _buildContent(context),
    ),
  );
}

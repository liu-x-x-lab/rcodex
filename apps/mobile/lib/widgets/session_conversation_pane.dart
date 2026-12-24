import 'package:flutter/material.dart';

import '../features/session_detail/state/conversation_access.dart';
import '../models/auth_config.dart';
import '../models/remote_session.dart';
import '../screens/session_detail_screen.dart';

class SessionConversationPane extends StatelessWidget {
  const SessionConversationPane({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.initialSession,
    this.onOpenSessionList,
    this.onSessionInteraction,
    this.onSessionChanged,
    this.onOpenSessionId,
    this.titleAccessory,
    this.gatewaySocket,
  });

  final String namespaceId;
  final AuthConfig config;
  final RemoteSessionModel initialSession;
  final VoidCallback? onOpenSessionList;
  final VoidCallback? onSessionInteraction;
  final ValueChanged<RemoteSessionModel>? onSessionChanged;
  final ValueChanged<String>? onOpenSessionId;
  final Widget? titleAccessory;
  final GatewaySocket? gatewaySocket;

  @override
  Widget build(BuildContext context) {
    return SessionDetailScreen(
      key: ValueKey('embedded-session-${initialSession.id}'),
      namespaceId: namespaceId,
      config: config,
      initialSession: initialSession,
      showAppBar: true,
      onOpenSessionList: onOpenSessionList,
      onSessionInteraction: onSessionInteraction,
      onSessionChanged: onSessionChanged,
      onOpenSessionId: onOpenSessionId,
      titleAccessory: titleAccessory,
      gatewaySocket: gatewaySocket,
    );
  }
}

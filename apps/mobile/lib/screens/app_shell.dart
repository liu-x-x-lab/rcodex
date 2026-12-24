import '../features/auth/state/app_shell_controller.dart';
import '../widgets/target_controller_state.dart';
import '../di/app_scope.dart';

import 'package:flutter/material.dart';

import '../models/gateway_namespace.dart';
import '../widgets/login/startup_stage.dart';
import '../widgets/app_motion_switcher.dart';
import '../widgets/app_toast.dart';
import 'login_screen.dart';
import 'sessions_screen.dart';

typedef AppShellSessionsBuilder =
    Widget Function(
      GatewayNamespace namespace,
      String? requestedSessionId,
      int requestSequence,
    );

class AppShell extends StatefulWidget {
  const AppShell({
    super.key,
    this.storageService,
    this.namespaceRepository,
    this.sessionOpenRequestService,
    this.sessionsBuilder,
  });

  final LocalStorageService? storageService;
  final GatewayNamespaceRepository? namespaceRepository;
  final SessionOpenRequestService? sessionOpenRequestService;
  final AppShellSessionsBuilder? sessionsBuilder;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell>
    with TargetControllerState<AppShell, AppShellController> {
  AppShellController get c => controller;
  @override
  Object identityOf(AppShell page) => (
    page.storageService,
    page.namespaceRepository,
    page.sessionOpenRequestService,
  );
  @override
  AppShellController createController() => AppShellController(
    dependencies: AppScope.read(context),
    injectedStorage: widget.storageService,
    injectedRepository: widget.namespaceRepository,
    injectedRequests: widget.sessionOpenRequestService,
    failure: (text) => AppToast.showError(context, text),
    success: (text) => AppToast.showSuccess(context, text),
  );
  @override
  Widget buildPage(BuildContext context, AppShellController c) {
    return FutureBuilder<AppShellBootstrapState>(
      future: c.bootstrapFuture,
      builder: (context, snapshot) {
        late final Widget content;
        final bootstrap = snapshot.data;
        if (snapshot.connectionState != ConnectionState.done) {
          content = const SizedBox.expand();
        } else if (bootstrap?.namespace == null) {
          content = LoginScreen(
            key: const ValueKey('app-shell-login'),
            storageService: c.storageService,
            onLoginSuccess: c.handleLoginSuccess,
          );
        } else {
          final namespace = bootstrap!.namespace!;
          final sessionsBuilder = widget.sessionsBuilder;
          content = KeyedSubtree(
            key: ValueKey('app-shell-sessions-${namespace.id}'),
            child: sessionsBuilder != null
                ? sessionsBuilder(
                    namespace,
                    c.requestedSessionId,
                    c.sessionOpenRequestSequence,
                  )
                : SessionsScreen(
                    namespace: namespace,
                    namespaceRepository: c.namespaceRepository,
                    storageService: c.storageService,
                    onNamespaceChanged: c.handleNamespaceChanged,
                    requestedSessionId: c.requestedSessionId,
                    requestedTargetKind: c.requestedTargetKind,
                    requestedSessionRequestId: c.sessionOpenRequestSequence,
                    initialMainTarget: bootstrap.initialMainTarget,
                    initialCachedSessionList:
                        bootstrap.initialCachedSessionList,
                  ),
          );
        }
        return StartupStage(
          ready: snapshot.connectionState == ConnectionState.done,
          login: bootstrap?.namespace == null,
          hasRequest: () => c.sessionOpenRequestSequence > 0,
          child: AppMotionSwitcher(slide: false, child: content),
        );
      },
    );
  }
}

part of 'sessions_shell_controller.dart';

extension SessionsMutations on SessionsShellController {
  void startDraft(String requestedWorkspace) {
    creation.openDraft(requestedWorkspace);
    home.errorMessage = null;
    _showDraft();
  }

  void restartDraft(RemoteSessionModel session) {
    creation.restart(session);
    _showDraft();
  }

  void _showDraft() {
    _change(() {
      home.sessionCreateDraftOpen = true;
      home.selectedTaskBot = null;
      home.selectedBotGroup = null;
    });
    unawaited(creation.ensureCreationMetadataLoaded());
  }

  Future<void> createFromDraft(
    String Function() readPrompt,
    VoidCallback clearPrompt,
  ) async {
    final draft = creation;
    final version = draft.draftVersion;
    final prompt = readPrompt();
    await draft.createSession(prompt, (session) {
      if (!draft.active || draft != creation) return;
      // 等待服务端期间可能继续输入或切换视图，只清空仍对应本次提交的草稿。
      final unchanged = version == draft.draftVersion && prompt == readPrompt();
      final wasViewingDraft =
          unchanged &&
          (home.sessionCreateDraftOpen || home.selectedSession == null) &&
          home.selectedTaskBot == null &&
          home.selectedBotGroup == null;
      _change(() {
        home.sessionListController.upsert(session);
        home.sessions = home.sessionListController.items;
        if (unchanged) clearPrompt();
        if (wasViewingDraft) {
          home.sessionCreateDraftOpen = false;
          home.selectedSessionId = session.id;
        }
      });
      if (wasViewingDraft) home.markSessionInteraction(session.id);
      unawaited(home.loadSessions());
      if (wasViewingDraft) _view.closeDrawer();
    });
  }

  void updateBotSettings(TaskBotModel updated) {
    _change(() {
      catalog.mergeBots([updated]);
      if (home.selectedTaskBot?.id == updated.id) {
        home.selectedTaskBot = updated;
      }
    });
  }

  Future<void> importThreads(
    Future<RemoteSessionModel?> Function(
      ImportableThreadsPayload,
      Future<RemoteSessionModel> Function(
        ImportableThreadModel,
        void Function(SessionImportJobModel),
      ),
    )
    choose,
  ) async {
    final draft = creation;
    if (!draft.active || draft.importing) return;
    home.errorMessage = null;
    draft.setImporting(true);
    try {
      final payload = await gatewayApi.fetchImportableThreads(draft.config);
      if (!active || !draft.active) {
        return;
      }

      final importedSession = await choose(payload, (thread, onProgress) {
        if (!draft.active) throw StateError('Inactive session');
        final threadId = thread.id.trim();
        if (threadId.isEmpty) {
          throw const FormatException('缺少会话线程标识，请刷新列表后重试');
        }
        return gatewayApi.importSession(
          draft.config,
          threadId: threadId,
          provider: thread.provider,
          title: thread.title,
          onProgress: onProgress,
        );
      });

      if (importedSession == null) {
        return;
      }

      if (!active || !draft.active) {
        return;
      }

      home.markSessionInteraction(importedSession.id);
      await home.loadSessions();
      if (!active || !draft.active) {
        return;
      }
      _view.closeDrawer();
    } catch (error) {
      if (draft.active) {
        home.errorMessage = error.toString().replaceFirst('Exception: ', '');
      }
    } finally {
      draft.setImporting(false);
    }
  }

  Future<void> mutate(
    String action,
    RemoteSessionModel session,
    String? name,
  ) async {
    final controller = mutation;
    if (hidden.deleting || controller.busy) return;
    home.errorMessage = null;
    final result = await switch (action) {
      'hide' => controller.hideSession(session.id),
      'unhide' => controller.unhideSession(session.id),
      'pin' => controller.pinSession(session.id),
      'unpin' => controller.unpinSession(session.id),
      'delete' => controller.deleteSession(session.id),

      'rename' => controller.renameSession(session.id, name!),
      _ => throw ArgumentError(action),
    };
    if (!controller.active || result == null) return;
    if (result.error != null) {
      _change(() => home.errorMessage = result.error);
      return;
    }
    if (result.session != null) {
      home.upsertSession(result.session!);
      return;
    }
    home.sessionListController.removeAll([session.id]);
    _change(() {
      home.sessions = home.sessionListController.items;
      home.selectedSessionId = home.resolveSelectedSessionId(home.sessions);
    });
    if (home.selectedTaskBot == null && home.selectedBotGroup == null) {
      final fallbackId = home.selectedSessionId;
      if (fallbackId != null && fallbackId.isNotEmpty) {
        unawaited(
          home.persistMainTarget(
            input.namespaceId,
            LastActiveMainTarget.session(fallbackId),
          ),
        );
      } else {
        unawaited(
          home.clearStaleMainTargetIfMatching(
            input.namespaceId,
            LastActiveMainTargetKind.session,
            session.id,
          ),
        );
      }
    }
    unawaited(prefs.refreshSessionResultUnread());
    unawaited(home.saveSessionListCache());
  }

  Future<void> deleteSelectedHiddenSessions({
    required Future<bool> Function(int) confirm,
    required void Function(int, int) completed,
    required ValueChanged<String> failed,
  }) async {
    if (mutation.busy) return;
    final selection = hidden;
    final config = input.config;
    try {
      final result = await selection.deleteSelected(
        sessions: () => home.sessions,
        confirm: confirm,
        deleteSession: (id) => gatewayApi.deleteSession(config, sessionId: id),
        onStart: () {
          AppHaptics.action();
          home.errorMessage = null;
        },
      );
      if (result == null || !active || selection != hidden) return;
      home.sessionListController.removeAll(result.deletedIds);
      _change(() {
        home.sessions = home.sessionListController.items;
        home.selectedSessionId = home.resolveSelectedSessionId(home.sessions);
      });

      if (result.deletedIds.isNotEmpty) {
        unawaited(prefs.refreshSessionResultUnread());
        unawaited(home.saveSessionListCache());
      }

      completed(result.deletedIds.length, result.failures.length);
    } catch (error) {
      if (active && selection == hidden) {
        failed(error.toString().replaceFirst('Exception: ', ''));
      }
    }
  }
}

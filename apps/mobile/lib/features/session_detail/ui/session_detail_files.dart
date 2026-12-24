part of '../../../screens/session_detail_screen.dart';

extension _SessionDetailFiles on _SessionDetailScreenState {
  Future<void> _openWorkspaceFileBrowser({
    WorkspaceFileBrowserInitialTab initialTab =
        WorkspaceFileBrowserInitialTab.files,
  }) => _fileNavigationGate.run(() async {
    if (!mounted || _detail.currentSession.isAssistant) {
      return;
    }
    final reference =
        await AppRouter.openWorkspaceFileBrowser<WorkspaceFileReferenceModel>(
          context,
          (context) => WorkspaceFileBrowserScreen(
            config: widget.config,
            sessionId: _detail.currentSession.id,
            workspacePath: _detail.currentSession.workspacePath,
            initialTab: initialTab,
          ),
        );
    if (!mounted) {
      return;
    }
    unawaited(_detail.refreshWorkspaceBranch(force: true));
    if (reference == null) {
      return;
    }
    _acceptWorkspaceFileReference(reference);
  });

  Future<void> _openTurnFileUndo(String turnId) async {
    if (_detail.actions.revertingTurn ||
        _detail.currentSession.isAssistant ||
        isRunningLikeStatus(_detail.currentSession.status)) {
      return;
    }
    final sessionId = _detail.currentSession.id;
    final config = widget.config;
    await _detail.actions.revertTurnFiles(turnId, () async {
      final result = await showSessionTurnUndoDialog(
        context,
        load: () => _detail.gatewayApi.fetchTurnFileUndo(
          config,
          sessionId: sessionId,
          turnId: turnId,
        ),
        execute: (request) => _detail.gatewayApi.executeTurnFileUndo(
          config,
          sessionId: sessionId,
          turnId: turnId,
          request: request,
        ),
      );
      return mounted && _detail.currentSession.id == sessionId
          ? result?.state
          : null;
    });
  }

  Future<void> _openTurnFileDiff(SessionChangedFileModel file) =>
      _fileNavigationGate.run(() async {
        if (!mounted || _detail.currentSession.isAssistant) {
          return;
        }
        final reference =
            await AppRouter.openSessionFileDiff<WorkspaceFileReferenceModel>(
              context,
              (context) => SessionFileDiffScreen(
                config: widget.config,
                sessionId: _detail.currentSession.id,
                workspacePath: _detail.currentSession.workspacePath,
                file: file,
                gatewayApi: _detail.gatewayApi,
              ),
            );
        if (!mounted) {
          return;
        }
        unawaited(_detail.refreshWorkspaceBranch(force: true));
        if (reference == null) {
          return;
        }
        _acceptWorkspaceFileReference(reference);
      });

  void _acceptWorkspaceFileReference(WorkspaceFileReferenceModel reference) {
    if (_detail.turn.submittingPrompt) return;
    final result = _detail.attachments.acceptWorkspaceFileReference(reference);
    if (result == ReferenceResult.full) {
      AppToast.show(context, context.tr('单轮最多引用 5 个工作区文件。'));
    }
    if (result == ReferenceResult.added && _detail.data.errorMessage != null) {
      _refreshView(() => _detail.data.errorMessage = null);
    }
  }

  Future<void> _pickAttachments(SessionAddAction action) async {
    if (_detail.attachments.picking || _detail.turn.submittingPrompt) return;
    final remaining = _detail.attachments.remaining;
    if (remaining <= 0) {
      AppToast.show(context, context.tr('单条消息最多附带 5 个附件'));
      return;
    }
    final target = _detail.currentSession.id;
    _detail.attachments.picking = true;
    try {
      final files = await pickChatAttachments(
        context,
        remaining: remaining,
        action: action,
      );
      if (!mounted || target != _detail.currentSession.id || files.isEmpty) {
        return;
      }
      final slots = _detail.attachments.remaining;
      final next = <PendingSessionAttachmentModel>[];
      for (final file in files.take(slots)) {
        if (file.sizeBytes > 20 * 1024 * 1024) {
          AppToast.showError(context, context.tr('附件不能超过 20 MB'));
          continue;
        }
        final path = file.path;
        if (path == null || path.isEmpty) {
          AppToast.showError(context, context.tr('无法读取所选文件'));
          continue;
        }
        next.add(
          PendingSessionAttachmentModel(
            name: file.fileName,
            path: path,
            size: file.sizeBytes,
          ),
        );
      }
      _detail.attachments.addAttachments(next);
      if (files.length > slots) {
        AppToast.show(
          context,
          context.tr('最多附带 5 个附件，已保留前 N 个').replaceFirst('N', '$slots'),
        );
      }
    } catch (error) {
      if (mounted) {
        _refreshView(() {
          _detail.data.errorMessage = error.toString().replaceFirst(
            'Exception: ',
            '',
          );
        });
      }
    } finally {
      _detail.attachments.picking = false;
    }
  }

  Future<void> _openWorkspaceFileReferenceSheet() async {
    if (_detail.currentSession.isAssistant) {
      return;
    }
    final selected =
        await showAppModalBottomSheet<List<WorkspaceFileReferenceModel>>(
          context: context,
          isScrollControlled: true,
          showDragHandle: true,
          builder: (context) => WorkspaceFileReferenceSheet(
            config: widget.config,
            workspacePath: _detail.currentSession.workspacePath,
            initialSelection: _detail.attachments.pendingWorkspaceFileRefs,
            gatewayApi: _detail.gatewayApi,
          ),
        );

    if (!mounted || _detail.turn.submittingPrompt || selected == null) {
      return;
    }

    _detail.attachments.replaceReferences(selected);
    if (_detail.data.errorMessage != null) {
      _refreshView(() => _detail.data.errorMessage = null);
    }
  }
}

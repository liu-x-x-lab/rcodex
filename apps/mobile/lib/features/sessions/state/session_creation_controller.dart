import 'dart:async';
import 'dart:math';
import '../../../l10n/app_text.dart';
import '../../../models/session_attachment.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import '../../session_detail/state/session_composer_attachment_controller.dart';
import 'package:flutter/foundation.dart';
import './session_creation_settings.dart';
import '../../../models/remote_session.dart';
import '../../../models/workspace_roots.dart';
import '../../../models/session_type.dart';
import '../../../features/session_detail/state/session_runtime_config_draft.dart';
import '../../../services/demo/demo_mode_config.dart';
import '../../../utils/single_flight_gate.dart';

class SessionCreationController extends SessionCreationSettings {
  SessionCreationController({
    required super.api,
    required super.config,
    required super.namespaceId,
    required super.storageService,
    required super.agentProviderRepository,
    required super.isCurrent,
  }) {
    if (config.isDemo) defaultWorkspaceRoot = DemoModeConfig.demoWorkspacePath;
  }
  final _sessionCreationGate = SingleFlightGate();
  final busy = ValueNotifier(false);
  String? error;
  // 重新发起可能复用相同文案，旧请求只能清理自己提交的草稿。
  int _draftVersion = 0;
  int get draftVersion => _draftVersion;

  final attachments = SessionComposerAttachmentController();
  final _uploaded =
      Map<PendingSessionAttachmentModel, SessionAttachmentModel>.identity();
  String? _requestId, _pendingId;
  bool _activationUncertain = false;
  String? progress;
  bool retrySubmission = false;

  void _progress(String zh, String en) {
    progress = AppText.isCurrentEnglish ? en : zh;
    refresh();
  }

  // 已发出激活请求但没有收到确认时，先查状态，避免误删正式会话。
  Future<void> _cleanup(String id, bool uncertain) async {
    try {
      if (uncertain && !(await api.fetchSession(config, id)).pendingFirstTurn) {
        return;
      }
      await api.deleteSession(config, sessionId: id);
    } catch (_) {
      // 离线时由服务端过期回收。
    }
  }

  void _resetPending({bool activated = false}) {
    final id = _pendingId;
    if (!activated && id != null) unawaited(_cleanup(id, _activationUncertain));
    _pendingId = _requestId = null;
    _activationUncertain = false;
    _uploaded.clear();
    retrySubmission = false;
  }

  void removeAttachment(int index) {
    if (creating || attachments.picking) return;
    _uploaded.remove(attachments.pendingAttachments[index]);
    attachments.removeAttachmentAt(index);
    if (attachments.pendingAttachments.isEmpty) _resetPending();
    error = null;
    refresh();
  }

  void abandonAttachments() {
    if (_requestId != null ||
        attachments.pendingAttachments.isNotEmpty ||
        attachments.picking) {
      _draftVersion++;
      if (!creating) _resetPending();
      attachments.clearAll();
    }
  }

  @override
  void selectSessionType(SessionType sessionType) {
    final old = selectedSessionType;
    super.selectSessionType(sessionType);
    if (old != selectedSessionType) _resetPending();
  }

  @override
  void dispose() {
    if (!creating) _resetPending();
    attachments.dispose();
    busy.dispose();
    super.dispose();
  }

  void refresh() {
    if (active) notifyListeners();
  }

  void setImporting(bool value) {
    if (!active) return;
    importing = value;
    busy.value = creating || importing;
    refresh();
  }

  void chooseWorkspace(String selectedPath) {
    if (!active || creating) return;
    if (workspace != selectedPath) _resetPending();
    final refreshRoots = !workspaceRoots.any(
      (root) => WorkspaceRootsModel.rootCoversPath(root, selectedPath),
    );
    change(() {
      workspace = selectedPath;
      if (refreshRoots) workspaceRoots = [...workspaceRoots, selectedPath];
    });
    if (refreshRoots) {
      unawaited(loadWorkspaceRoots(confirmedPath: selectedPath));
    }
  }

  void setPreset(String? value) {
    if (!creating && selectedAgentPreset != value) {
      change(() => selectedAgentPreset = value);
    }
  }

  void setRuntime(SessionRuntimeConfigDraft draft, int generation) {
    if (creating || generation != newSessionRuntimeGeneration) return;
    change(
      () => newSessionRuntimeConfig = filterRuntimeConfigForCapabilities(
        draft,
        selectedProviderCapabilities,
      ),
    );
  }

  void restart(RemoteSessionModel session) {
    if (!active) return;
    abandonAttachments();
    _draftVersion++;
    providerChosen = true;
    error = null;
    workspace = session.workspacePath;
    selectedProvider = session.provider;
    selectedProviderConfigId = session.providerConfigId;
    selectedProviderModels = const [];
    newSessionRuntimeConfig = newSessionRuntimeConfig.forNewSession();
    newSessionRuntimeGeneration += 1;
    selectedAgentPreset = session.agentPreset;
    providerSelectionReady = false;
    sessionCreateDraftInitialized = true;

    refresh();
  }

  void openDraft(String requestedWorkspace) {
    if (!active) return;
    error = null;
    if (requestedWorkspace.isNotEmpty) {
      _draftVersion++;
      if (selectedSessionType != SessionType.development) {
        selectSessionType(SessionType.development);
      } else {
        typeChosen = true;
        unawaited(storageService.saveLastSessionType(SessionType.development));
      }
      workspace = requestedWorkspace;
    } else if (workspace.trim().isEmpty) {
      workspace = defaultWorkspaceRoot;
    }
    if (!sessionCreateDraftInitialized) {
      sessionCreateDraftInitialized = true;
      providerSelectionReady = false;
      newSessionRuntimeConfig = newSessionRuntimeConfig.forNewSession();
      newSessionRuntimeGeneration += 1;
    }

    refresh();
  }

  Future<void> createSession(
    String prompt,
    void Function(RemoteSessionModel) onCreated,
  ) async {
    if (!active) return;
    await _sessionCreationGate.run(() => _createSessionOnce(prompt, onCreated));
  }

  Future<void> _createSessionOnce(
    String prompt,
    void Function(RemoteSessionModel) onCreated,
  ) async {
    final submittedVersion = draftVersion;
    final runtimeGeneration = newSessionRuntimeGeneration;
    if (!providerSelectionReady || selectedProviderConfigId == null) {
      change(() => error = '原 Provider 不可用，请重新选择。');
      return;
    }
    final workspacePath = WorkspaceRootsModel.workspaceInputPath(workspace);

    if (attachments.picking) return;
    final files = attachments.pendingAttachments;
    if (prompt.trim().isEmpty && files.isEmpty) {
      change(() {
        error = '请输入任务描述。';
      });
      return;
    }
    if (!creatingAssistantSession && workspacePath.trim().isEmpty) {
      change(() {
        error = '创建研发会话需要工作区路径。';
      });
      return;
    }
    if (creatingAssistantSession && !assistantSessionCapability.supported) {
      change(() {
        error = assistantUnavailableReason;
      });
      return;
    }

    change(() {
      creating = true;
      retrySubmission = false;
      progress = AppText.isCurrentEnglish ? 'Creating session…' : '正在创建会话…';
      busy.value = true;
      error = null;
    });

    try {
      // 默认模型允许跳过选择面板，开发会话仍须按模型目录校验推理要求。
      // 仅目录未加载且未选推理时查询一次；提交闸门防止重复请求。
      if (!creatingAssistantSession &&
          selectedProviderCapabilities.runtimeConfig.reasoningEffort &&
          selectedProviderModels.isEmpty &&
          (newSessionRuntimeConfig.reasoningEffort?.trim().isEmpty ?? true)) {
        await loadRuntimeModelProvider(
          selectedProvider,
          providerConfigId: selectedProviderConfigId,
        );
        if (!active || runtimeGeneration != newSessionRuntimeGeneration) {
          return;
        }
      }
      // 模型可来自 Provider 默认项；对话允许不指定推理强度。
      final runtimeError = newSessionRuntimeConfig.validateForCreation(
        assistantSession: creatingAssistantSession,
        capabilities: selectedProviderCapabilities.runtimeConfig,
        models: selectedProviderModels,
      );
      if (runtimeError != null) {
        change(() => error = runtimeError);
        return;
      }
      if (!active || submittedVersion != draftVersion) return;
      if (files.isNotEmpty) {
        _requestId ??= List.generate(
          4,
          (_) => Random.secure().nextInt(1 << 32),
        ).join('-');
        if (_activationUncertain && _pendingId != null) {
          RemoteSessionModel? existing;
          try {
            existing = await api.fetchSession(config, _pendingId!);
          } on GatewayApiException catch (e) {
            // 暂存过期时允许重新创建，网络错误则保留现场等待确认。
            if (e.statusCode != 404) rethrow;
            _uploaded.clear();
            _pendingId = null;
          }
          if (!active || submittedVersion != draftVersion) return;
          if (existing != null && !existing.pendingFirstTurn) {
            _resetPending(activated: true);
            attachments.clearAll();
            onCreated(existing);
            return;
          }
          _activationUncertain = false;
        }
      }
      var session = await api.createSession(
        config,
        sessionType: selectedSessionType,
        workspacePath: creatingAssistantSession ? null : workspacePath,
        prompt: files.isEmpty ? prompt : '',
        deferFirstTurn: files.isNotEmpty,
        clientRequestId: _requestId,
        hasAttachments: files.isNotEmpty,
        title: files.isEmpty ? prompt : null,
        provider: selectedProvider,
        providerConfigId: selectedProviderConfigId,
        agentPreset: creatingAssistantSession ? null : selectedAgentPreset,
        model:
            (creatingAssistantSession ||
                selectedProviderCapabilities.runtimeConfig.model)
            ? newSessionRuntimeConfig.model
            : null,
        reasoningEffort:
            (creatingAssistantSession ||
                selectedProviderCapabilities.runtimeConfig.reasoningEffort)
            ? newSessionRuntimeConfig.reasoningEffort
            : null,
        serviceTier:
            (creatingAssistantSession ||
                selectedProviderCapabilities.runtimeConfig.serviceTier)
            ? newSessionRuntimeConfig.serviceTier
            : null,
        permissionMode: creatingAssistantSession
            ? null
            : filterRuntimeConfigForCapabilities(
                newSessionRuntimeConfig,
                selectedProviderCapabilities,
              ).permissionMode,
      );

      if (files.isNotEmpty) {
        if (!session.pendingFirstTurn || session.id.isEmpty) {
          throw StateError('draft_unavailable');
        }
        if (session.id != _pendingId) _uploaded.clear();
        _pendingId = session.id;
        for (final (index, file) in files.indexed) {
          if (!active || submittedVersion != draftVersion) return;
          if (_uploaded.containsKey(file)) continue;
          final count = '(${index + 1}/${files.length})…';
          _progress(
            files.length == 1 ? '正在上传附件…' : '正在上传附件 $count',
            files.length == 1 ? 'Uploading file…' : 'Uploading files $count',
          );
          final result = await api.uploadSessionAttachments(
            config,
            sessionId: session.id,
            files: [file],
          );
          _uploaded[file] = result.single;
        }
        if (!active || submittedVersion != draftVersion) return;
        _progress('正在发送首条消息…', 'Sending message…');
        _activationUncertain = true;
        session = await api.continueSession(
          config,
          sessionId: session.id,
          prompt: prompt,
          attachments: [for (final file in files) _uploaded[file]!],
        );
        _resetPending(activated: true);
        if (!active || submittedVersion != draftVersion) return;
        attachments.removeSubmitted(files, const []);
      }
      if (!active) return;
      if (submittedVersion == draftVersion &&
          runtimeGeneration == newSessionRuntimeGeneration) {
        newSessionRuntimeConfig = newSessionRuntimeConfig.forNewSession();
        newSessionRuntimeGeneration += 1;
        sessionCreateDraftInitialized = false;
      }
      onCreated(session);
    } catch (e) {
      if (active && submittedVersion == draftVersion) {
        retrySubmission = true;
        final en = AppText.isCurrentEnglish;
        final code = e is GatewayApiException ? e.code : null;
        if (RegExp(
          '(image|vision|图片).*(unsupported|not support|不支持)|(unsupported|not support|不支持).*(image|vision|图片)',
          caseSensitive: false,
        ).hasMatch('$code $e')) {
          error = en
              ? 'Switch models or remove images.'
              : '当前模型不支持图片，请切换模型或移除图片后再试';
        } else if (files.isNotEmpty) {
          final stage = progress?.replaceAll('…', '') ?? '';
          error = en
              ? '$stage failed. Draft saved. Try again.'
              : '$stage失败，草稿已保留，请重试';
        } else {
          error = e.toString().replaceFirst('Exception: ', '');
        }
      }
    } finally {
      if (!active || submittedVersion != draftVersion) _resetPending();
      progress = null;
      if (active) {
        creating = false;
        busy.value = importing;
        refresh();
      }
    }
  }
}

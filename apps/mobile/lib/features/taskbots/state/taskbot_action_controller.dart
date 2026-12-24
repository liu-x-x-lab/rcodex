import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/taskbot.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../../models/input_request.dart';
import '../../../services/input_request_interaction_controller.dart';

class TaskBotActionController extends ChangeNotifier {
  TaskBotActionController({
    required this.api,
    required this.config,
    required this.botId,
    required this.view,
    required this.haptic,
    required this.stopHaptic,
    required this.noticeToast,
    required this.errorToast,
    required this.extracted,
    this.onCleared,
    required this.confirmClear,
    required this.reload,
  });
  final VoidCallback? onCleared;
  final GatewayApi api;
  final AuthConfig config;
  final String botId;
  final TaskBotPrimaryChatView? Function() view;
  final VoidCallback haptic;
  final VoidCallback stopHaptic;
  final ValueChanged<String> noticeToast;
  final ValueChanged<String> errorToast;
  final ValueChanged<int> extracted;
  final Future<bool> Function(Future<void> Function()) confirmClear;
  final Future<void> Function({
    bool silent,
    bool scrollToBottom,
    bool resetHistory,
  })
  reload;

  bool _disposed = false;
  void _change(VoidCallback update) {
    if (_disposed) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    inputRequestController.dispose();
    super.dispose();
  }

  bool mutatingTask = false;
  bool extractingPersona = false;
  bool interrupting = false;
  final InputRequestInteractionController inputRequestController =
      InputRequestInteractionController();
  final Set<String> _hapticNotifiedInputIds = <String>{};
  final Map<String, String?> _pendingInputTaskIds = <String, String?>{};
  List<InputRequestModel> collectPendingInputs(TaskBotPrimaryChatView? view) {
    if (_disposed || view == null) return const [];
    final items = <InputRequestModel>[];
    final seenIds = <String>{};
    final threadInput = view.thread.pendingInput;
    if (threadInput != null && threadInput.isPending) {
      seenIds.add(threadInput.id);
      _pendingInputTaskIds[threadInput.id] = null;
      items.add(threadInput);
    }
    for (final task in view.activeTasks) {
      final taskInput = task.pendingInput;
      if (taskInput == null || !taskInput.isPending) continue;
      if (!seenIds.add(taskInput.id)) continue;
      _pendingInputTaskIds[taskInput.id] = task.id;
      items.add(taskInput);
    }
    return items;
  }

  void checkNewPendingInputHaptic(List<InputRequestModel> inputs) {
    if (_disposed) return;
    for (final req in inputs) {
      if (!req.isPending) continue;
      if (_hapticNotifiedInputIds.add(req.id)) {
        haptic();
        break;
      }
    }
  }

  Future<InputRequestModel> resolveInputRequest(
    InputRequestModel request,
    InputAnswerSubmission answers,
  ) async {
    if (_disposed) throw StateError("会话已切换");
    try {
      final taskId = _pendingInputTaskIds[request.id];
      final updated = (taskId != null && taskId.isNotEmpty)
          ? await api.resolveTaskBotTaskInput(
              config,
              botId,
              taskId,
              request.id,
              answers: answers.answers,
              submissionId: answers.submissionId,
              skippedQuestionIds: answers.skippedQuestionIds,
              continueAfterTurn: request.canContinue,
              cancel: answers.cancel,
            )
          : await api.resolveTaskBotChatInput(
              config,
              botId,
              request.id,
              answers: answers.answers,
              submissionId: answers.submissionId,
              skippedQuestionIds: answers.skippedQuestionIds,
              continueAfterTurn: request.canContinue,
              cancel: answers.cancel,
            );
      if (_disposed) return updated;
      inputRequestController.updateRequests([updated]);
      unawaited(reload(silent: true));
      return updated;
    } catch (_) {
      if (!_disposed) unawaited(reload(silent: true));
      rethrow;
    }
  }

  Future<bool> interruptChat() async {
    if (_disposed) return false;
    stopHaptic();
    if (interrupting) return false;
    final currentView = view();
    final hadAutomationOrTask =
        (currentView?.heartbeatState?.running ?? false) ||
        ((currentView?.scheduleSummary?.runningCount ?? 0) > 0) ||
        (currentView?.activeTasks ?? const <TaskBotActiveTask>[]).any(
          (t) =>
              t.isRunning ||
              t.status == 'waiting_approval' ||
              t.status == 'waiting_input',
        );
    _change(() => interrupting = true);
    try {
      final result = await api.interruptTaskBotChat(config, botId);
      if (!_disposed) {
        final notice = (result.stoppedAutomationOrTask || hadAutomationOrTask)
            ? '已停止本次运行（定时规则保持启用）'
            : '已停止本次回复';
        noticeToast(notice);
      }
      if (!_disposed) await reload();
      return !_disposed &&
          (result.stoppedChat || result.stoppedAutomationOrTask);
    } catch (error) {
      if (!_disposed) {
        errorToast(error.toString().replaceFirst('Exception: ', ''));
      }
      return false;
    } finally {
      if (!_disposed) _change(() => interrupting = false);
    }
  }

  Future<void> clearChat() async {
    if (_disposed || _clearing) return;
    _clearing = true;
    try {
      final confirmed = await confirmClear(() async {
        if (_disposed) throw StateError('会话已切换');
        await api.clearTaskBotChat(config, botId);
      });
      if (confirmed && !_disposed) {
        onCleared?.call();
        await reload(scrollToBottom: true, resetHistory: true);
      }
    } catch (error) {
      if (!_disposed) errorToast(error.toString());
    } finally {
      _clearing = false;
    }
  }

  bool _clearing = false;
  Future<void> _runTask(
    Future<void> Function() run,
    String message, {
    bool scroll = true,
  }) async {
    if (_disposed || mutatingTask) return;
    _change(() => mutatingTask = true);
    try {
      await run();
      if (_disposed) return;
      noticeToast(message);
      await reload(scrollToBottom: scroll);
    } catch (error) {
      if (!_disposed) errorToast(error.toString());
    } finally {
      if (!_disposed) _change(() => mutatingTask = false);
    }
  }

  Future<void> confirmTask(String id, String note) => _runTask(() async {
    await api.confirmTaskBotTask(config, botId, id, note: note);
  }, '已确认并开始执行');
  Future<void> reviseTask(String id, String note) async {
    if (_disposed) return;
    if (note.isEmpty) {
      errorToast('请先填写修改意见');
      return;
    }
    await _runTask(() async {
      await api.reviseTaskBotTask(config, botId, id, note: note);
    }, '已提交重析');
  }

  Future<void> cancelTask(String id) => _runTask(
    () async {
      await api.cancelTaskBotTask(config, botId, id);
    },
    '任务已取消',
    scroll: false,
  );
  Future<void> handlePersonaBootstrap(String action) async {
    if (_disposed) return;
    try {
      await api.triggerTaskBotPersonaBootstrap(config, botId, action: action);
      if (!_disposed) await reload(scrollToBottom: action == 'start');
    } catch (error) {
      if (!_disposed) errorToast(error.toString());
    }
  }

  Future<void> quickExtractPersona() async {
    if (_disposed || extractingPersona) return;
    _change(() => extractingPersona = true);
    try {
      final res = await api.extractTaskBotPersona(config, botId);
      final completeness =
          ((res['personaState'] as Map<String, dynamic>?)?['completeness']
                  as num?)
              ?.toInt() ??
          0;
      if (!_disposed) {
        extracted(completeness);
      }
      if (!_disposed) await reload();
    } catch (error) {
      if (!_disposed) errorToast(error.toString());
    } finally {
      if (!_disposed) _change(() => extractingPersona = false);
    }
  }
}

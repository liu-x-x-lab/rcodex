import '../../../services/attachment_write_through_service.dart';
import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/taskbot.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../../models/session_attachment.dart';
import '../../../services/app_media_picker_service.dart';
import '../../../services/gateway_api_exception.dart';

/// 本地乐观上屏的小助手发送消息条目，保留上传态与失败重试能力。
class PendingTaskBotOutbound {
  const PendingTaskBotOutbound({
    required this.localId,
    required this.content,
    this.pendingAttachments = const [],
    this.uploadedAttachments = const [],
    this.uploadingAttachments = false,
    this.failed = false,
    this.errorMessage,
  });

  final String localId;
  final String content;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final List<SessionAttachmentModel> uploadedAttachments;
  final bool uploadingAttachments;
  final bool failed;
  final String? errorMessage;

  PendingTaskBotOutbound copyWith({
    List<SessionAttachmentModel>? uploadedAttachments,
    bool? uploadingAttachments,
    bool? failed,
    String? errorMessage,
    bool clearError = false,
  }) {
    return PendingTaskBotOutbound(
      localId: localId,
      content: content,
      pendingAttachments: pendingAttachments,
      uploadedAttachments: uploadedAttachments ?? this.uploadedAttachments,
      uploadingAttachments: uploadingAttachments ?? this.uploadingAttachments,
      failed: failed ?? this.failed,
      errorMessage: clearError ? null : (errorMessage ?? this.errorMessage),
    );
  }
}

/// 一个目标独享发送队列，失败条目保留已上传附件供重试。
class TaskBotOutboundController extends ChangeNotifier {
  TaskBotOutboundController({
    required this.writer,
    required this.namespaceId,
    required this.api,
    required this.config,
    required this.bot,
    required this.providerId,
    required this.saving,
    required this.readDraft,
    required this.writeDraft,
    required this.errorToast,
    required this.limitToast,
    required this.pick,
    required this.beforeSend,
    required this.scroll,
    required this.onSent,
  });
  final AttachmentWriteThroughService writer;
  final String namespaceId;
  final GatewayApi api;
  final AuthConfig config;
  final TaskBotModel Function() bot;
  final String? Function() providerId;
  final bool Function() saving;
  final String Function() readDraft;
  final ValueChanged<String> writeDraft;
  final ValueChanged<String> errorToast;
  final ValueChanged<int> limitToast;
  final Future<List<PickedFileItem>> Function(int, SessionAddAction) pick;
  final VoidCallback beforeSend;
  final VoidCallback scroll;
  final Future<void> Function(TaskBotChatThread, PendingTaskBotOutbound) onSent;

  bool _disposed = false;
  void _change(VoidCallback update) {
    if (_disposed) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  bool sending = false;
  bool pickingAttachment = false;
  List<PendingSessionAttachmentModel> pendingAttachments = const [];
  List<PendingTaskBotOutbound> pendingOutbound = const [];
  void removeAttachment(int index) {
    if (_disposed || index < 0 || index >= pendingAttachments.length) return;
    _change(
      () => pendingAttachments = [...pendingAttachments]..removeAt(index),
    );
  }

  Future<void> pickAttachments(SessionAddAction action) async {
    if (_disposed || pickingAttachment || sending || saving()) return;
    final remaining = 5 - pendingAttachments.length;
    if (remaining <= 0) {
      limitToast(0);
      return;
    }
    _change(() => pickingAttachment = true);
    try {
      final files = await pick(remaining, action);
      if (_disposed || files.isEmpty) return;
      final slots = 5 - pendingAttachments.length;
      final next = [...pendingAttachments];
      for (final file in files.take(slots)) {
        final path = file.path;
        if (path == null || path.isEmpty) {
          errorToast('无法读取所选文件');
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
      _change(() => pendingAttachments = next);
      if (files.length > slots) {
        limitToast(slots);
      }
    } catch (error) {
      if (!_disposed) {
        errorToast(error.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (!_disposed) _change(() => pickingAttachment = false);
    }
  }

  void _updatePendingOutbound(
    String localId,
    PendingTaskBotOutbound Function(PendingTaskBotOutbound current) transform,
  ) {
    final idx = pendingOutbound.indexWhere((e) => e.localId == localId);
    if (idx < 0) return;
    final next = [...pendingOutbound];
    next[idx] = transform(next[idx]);
    pendingOutbound = next;
  }

  Future<void> sendMessage() async {
    if (_disposed || pickingAttachment || sending || saving()) return;
    final content = readDraft().trim();
    final pending = [...pendingAttachments];
    if (content.isEmpty && pending.isEmpty) return;

    final localId = 'pending-${DateTime.now().microsecondsSinceEpoch}';
    final outbound = PendingTaskBotOutbound(
      localId: localId,
      content: content,
      pendingAttachments: pending,
      uploadingAttachments: pending.isNotEmpty,
    );

    beforeSend();
    _change(() {
      sending = true;
      pendingAttachments = const [];
      pendingOutbound = [...pendingOutbound, outbound];
    });
    writeDraft('');
    scroll();
    await _performSendOutbound(localId);
  }

  final _retrying = <String>{};
  bool isRetrying(String localId) => _retrying.contains(localId);
  Future<void> retryPendingOutbound(String localId) async {
    if (_disposed || sending || saving()) return;
    final idx = pendingOutbound.indexWhere((e) => e.localId == localId);
    if (idx < 0) return;
    final current = pendingOutbound[idx];
    if (!current.failed || !_retrying.add(localId)) return;
    _change(() {
      sending = true;
      _updatePendingOutbound(
        localId,
        (item) => item.copyWith(
          failed: false,
          clearError: true,
          uploadingAttachments:
              current.pendingAttachments.isNotEmpty &&
              current.uploadedAttachments.isEmpty,
        ),
      );
    });
    try {
      await _performSendOutbound(localId);
    } finally {
      _retrying.remove(localId);
    }
  }

  void editFailedOutbound(String localId) {
    final idx = pendingOutbound.indexWhere((e) => e.localId == localId);
    if (idx < 0) return;
    final item = pendingOutbound[idx];
    if (!item.failed || sending || _disposed) return;
    if ((readDraft().isNotEmpty && item.content.isNotEmpty) ||
        (pendingAttachments.isNotEmpty && item.pendingAttachments.isNotEmpty)) {
      errorToast('请先处理输入框中的草稿');
      return;
    }
    _change(() {
      pendingOutbound = pendingOutbound
          .where((e) => e.localId != localId)
          .toList(growable: false);
      if (pendingAttachments.isEmpty && item.pendingAttachments.isNotEmpty) {
        pendingAttachments = item.pendingAttachments;
      }
    });
    if (item.content.isNotEmpty) writeDraft(item.content);
  }

  void dismissFailedOutbound(String localId) {
    if (_disposed ||
        !pendingOutbound.any((e) => e.localId == localId && e.failed)) {
      return;
    }
    _change(() {
      pendingOutbound = pendingOutbound
          .where((e) => e.localId != localId)
          .toList(growable: false);
    });
  }

  Future<void> _performSendOutbound(String localId) async {
    var current = pendingOutbound.firstWhere((e) => e.localId == localId);

    try {
      var uploaded = current.uploadedAttachments;
      if (current.pendingAttachments.isNotEmpty && uploaded.isEmpty) {
        final id = bot().id;
        final pending = current.pendingAttachments;
        uploaded = await writer.upload(
          config: config,
          scope: AttachmentCacheScope.taskbot,
          targetId: id,
          namespaceId: namespaceId,
          pending: pending,
          send: () =>
              api.uploadTaskBotAttachments(config, botId: id, files: pending),
        );
        if (_disposed) return;
        _change(() {
          _updatePendingOutbound(
            localId,
            (item) => item.copyWith(
              uploadedAttachments: uploaded,
              uploadingAttachments: false,
            ),
          );
        });
        current = pendingOutbound.firstWhere((e) => e.localId == localId);
      }
      final sentThread = await api.sendTaskBotChatMessage(
        config,
        bot().id,
        content: current.content,
        attachments: uploaded,
        provider: bot().provider,
        providerConfigId: providerId() ?? '',
        model: bot().model ?? '',
        reasoningEffort: bot().reasoningEffort ?? '',
      );
      if (_disposed) return;
      // 网关已接收，后续刷新失败不能将此消息置为可重发。
      try {
        await onSent(sentThread, current);
      } catch (error) {
        if (!_disposed) errorToast(error.toString());
      }
      if (_disposed) return;
      _change(() {
        pendingOutbound = pendingOutbound
            .where((e) => e.localId != localId)
            .toList(growable: false);
      });
    } catch (error) {
      if (!_disposed) {
        final msg = error.toString().replaceFirst('Exception: ', '');
        final apiError = error is GatewayApiException ? error : null;
        if (isTaskBotQueueFullError(
          error,
          statusCode: apiError?.statusCode,
          code: apiError?.code,
        )) {
          // 队列已满时不清空或丢弃用户输入草稿：若当前输入框未被二次编辑，则自动回填原文本与待发附件。
          final canRestoreComposer =
              readDraft().isEmpty && pendingAttachments.isEmpty;
          _change(() {
            if (canRestoreComposer) {
              pendingOutbound = pendingOutbound
                  .where((e) => e.localId != localId)
                  .toList(growable: false);
              if (current.pendingAttachments.isNotEmpty) {
                pendingAttachments = current.pendingAttachments;
              }
            } else {
              _updatePendingOutbound(
                localId,
                (item) => item.copyWith(
                  failed: true,
                  uploadingAttachments: false,
                  errorMessage: msg,
                ),
              );
            }
          });
          if (canRestoreComposer && current.content.isNotEmpty) {
            writeDraft(current.content);
          }
          errorToast('排队已满，请稍候再试');
        } else {
          _change(() {
            _updatePendingOutbound(
              localId,
              (item) => item.copyWith(
                failed: true,
                uploadingAttachments: false,
                errorMessage: msg,
              ),
            );
          });
          errorToast(msg);
        }
      }
    } finally {
      if (!_disposed) _change(() => sending = false);
    }
  }
}

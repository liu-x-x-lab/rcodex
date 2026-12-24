import '../../../models/session_attachment.dart';

/// 待回复的拍板卡片定位信息：随「补充说明」回填草稿绑定，发送或清空后清除。
final class PendingAskReplyTarget {
  const PendingAskReplyTarget({
    required this.seq,
    this.id,
    this.senderName,
    this.question,
  });

  final int seq;
  final String? id;
  final String? senderName;
  final String? question;
}

final class PendingOutboundMessage {
  const PendingOutboundMessage({
    required this.localId,
    required this.content,
    required this.mentions,
    required this.createdAt,
    this.pendingAttachments = const [],
    this.uploadedAttachments = const [],
    this.preferQueue = false,
    this.replyTarget,
    this.uploadingAttachments = false,
    this.failed = false,
    this.errorMessage,
  });

  final String localId;
  final String content;
  final List<String> mentions;
  final String createdAt;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final List<SessionAttachmentModel> uploadedAttachments;
  final bool preferQueue;
  final PendingAskReplyTarget? replyTarget;
  final bool uploadingAttachments;
  final bool failed;
  final String? errorMessage;

  PendingOutboundMessage copyWith({
    List<SessionAttachmentModel>? uploadedAttachments,
    bool? uploadingAttachments,
    bool? failed,
    String? errorMessage,
    bool clearError = false,
  }) {
    return PendingOutboundMessage(
      localId: localId,
      content: content,
      mentions: mentions,
      createdAt: createdAt,
      pendingAttachments: pendingAttachments,
      uploadedAttachments: uploadedAttachments ?? this.uploadedAttachments,
      preferQueue: preferQueue,
      replyTarget: replyTarget,
      uploadingAttachments: uploadingAttachments ?? this.uploadingAttachments,
      failed: failed ?? this.failed,
      errorMessage: clearError ? null : (errorMessage ?? this.errorMessage),
    );
  }
}

final class DispatchHandoffState {
  const DispatchHandoffState({
    required this.sourceSeq,
    required this.targetNames,
    this.allDeferred = false,
    this.timedOut = false,
  });

  final int sourceSeq;
  final List<String> targetNames;
  final bool allDeferred;
  final bool timedOut;

  DispatchHandoffState copyWith({bool? timedOut}) {
    return DispatchHandoffState(
      sourceSeq: sourceSeq,
      targetNames: targetNames,
      allDeferred: allDeferred,
      timedOut: timedOut ?? this.timedOut,
    );
  }
}

const int kMaxInputRequestQuestions = 32;
const int kMaxInputRequestOptions = 32;

class InputRequestOptionModel {
  const InputRequestOptionModel({
    this.id = '',
    required this.label,
    required this.description,
  });

  final String id;
  final String label;
  final String description;

  factory InputRequestOptionModel.fromJson(Map<String, dynamic> json) {
    return InputRequestOptionModel(
      id: json['id']?.toString() ?? json['label']?.toString() ?? '',
      label: json['label'] as String? ?? '',
      description: json['description'] as String? ?? '',
    );
  }
}

class InputRequestQuestionModel {
  const InputRequestQuestionModel({
    required this.id,
    required this.header,
    required this.question,
    required this.isOther,
    required this.isSecret,
    required this.options,
    this.multiSelect = false,
  });

  final String id;
  final String header;
  final String question;
  final bool isOther;
  final bool isSecret;
  final bool multiSelect;
  final List<InputRequestOptionModel> options;

  factory InputRequestQuestionModel.fromJson(Map<String, dynamic> json) {
    return InputRequestQuestionModel(
      id: json['id'] as String? ?? '',
      header: json['header'] as String? ?? '',
      question: json['question'] as String? ?? '',
      isOther: json['isOther'] as bool? ?? false,
      isSecret: json['isSecret'] as bool? ?? false,
      multiSelect: json['multiSelect'] as bool? ?? false,
      options: ((json['options'] as List?) ?? const [])
          .whereType<Map>()
          .take(kMaxInputRequestOptions)
          .map(
            (item) =>
                InputRequestOptionModel.fromJson(item.cast<String, dynamic>()),
          )
          .toList(growable: false),
    );
  }
}

class InputRequestModel {
  const InputRequestModel({
    required this.id,
    required this.sessionId,
    required this.status,
    required this.summary,
    required this.questions,
    required this.createdAt,
    this.threadId,
    this.turnId,
    this.itemId,
    this.backendRequestId,
    this.resolvedAt,
    this.answers,
    this.transport = 'server-request',
    this.isBlocking = true,
    this.submissionId,
    this.closedReason,
    this.skippedQuestionIds = const [],
    this.revision = 0,
  });

  final String id;
  final String sessionId;
  final String status;
  final String summary;
  final List<InputRequestQuestionModel> questions;
  final String createdAt;
  final String? threadId;
  final String? turnId;
  final String? itemId;
  final String? backendRequestId;
  final String? resolvedAt;
  final Map<String, List<String>>? answers;
  final String transport;
  final bool isBlocking;
  final String? submissionId;
  final String? closedReason;
  final List<String> skippedQuestionIds;
  final int revision;

  /// 服务端修订号避免 HTTP 快照和实时消息乱序时重新启用已发送的表单。
  InputRequestModel latest(InputRequestModel incoming) =>
      (isSubmitted && !incoming.isSubmitted) || revision > incoming.revision
      ? this
      : incoming;

  bool get isPending => status == 'pending';
  bool get canContinue => status == 'expired' && transport == 'async-message';
  bool get isSubmitted => status == 'submitted';
  String get messageId =>
      transport == 'async-message' && (itemId?.isNotEmpty ?? false)
      ? itemId!
      : 'input-request-$id';

  factory InputRequestModel.fromJson(Map<String, dynamic> json) {
    final answersJson = (json['answers'] as Map?)?.cast<String, dynamic>();
    return InputRequestModel(
      id: json['id'] as String? ?? '',
      sessionId: json['sessionId'] as String? ?? '',
      status: json['status'] as String? ?? '',
      summary: json['summary'] as String? ?? '',
      questions: ((json['questions'] as List?) ?? const [])
          .whereType<Map>()
          .take(kMaxInputRequestQuestions)
          .map(
            (item) => InputRequestQuestionModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      createdAt: json['createdAt'] as String? ?? '',
      threadId: json['threadId']?.toString(),
      turnId: json['turnId']?.toString(),
      itemId: json['itemId']?.toString(),
      backendRequestId: json['backendRequestId']?.toString(),
      resolvedAt: json['resolvedAt'] as String?,
      answers: answersJson?.map(
        (key, value) => MapEntry(
          key,
          ((value as List?) ?? const [])
              .map((item) => item.toString())
              .toList(),
        ),
      ),
      transport: json['transport'] as String? ?? 'server-request',
      isBlocking:
          json['isBlocking'] as bool? ?? json['transport'] != 'async-message',
      submissionId: json['submissionId'] as String?,
      closedReason: json['closedReason'] as String?,
      revision: (json['revision'] as num?)?.toInt() ?? 0,
      skippedQuestionIds: (json['skippedQuestionIds'] as List? ?? const [])
          .whereType<String>()
          .toList(),
    );
  }
}

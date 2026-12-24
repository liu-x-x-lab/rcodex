import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../features/session_detail/state/input_request_access.dart';
import '../l10n/app_text.dart';
import '../models/input_request.dart';
import 'input_request_question_field.dart';
import 'app_sheet_content.dart';
import 'session_detail/input_request_card.dart';

class InputRequestBottomSheet extends StatefulWidget {
  const InputRequestBottomSheet({
    super.key,
    required this.request,
    required this.controller,
    required this.onSubmit,
  });
  final InputRequestModel request;
  final InputRequestInteractionController controller;
  final Future<InputRequestModel> Function(
    InputRequestModel request,
    InputAnswerSubmission answers,
  )
  onSubmit;

  @override
  State<InputRequestBottomSheet> createState() =>
      _InputRequestBottomSheetState();
}

class _InputRequestBottomSheetState extends State<InputRequestBottomSheet> {
  late final InputAnswerDraft _draft = widget.controller.draftFor(
    widget.request,
  );
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    widget.controller.closeDraft(widget.request);
    super.dispose();
  }

  Future<void> _submit(InputRequestModel request, {bool cancel = false}) async {
    if (_submitting) return;
    try {
      final answers = cancel
          ? InputAnswerSubmission({}, [], _draft.submissionId, cancel: true)
          : _draft.collect(request);
      setState(() {
        _submitting = true;
        _error = null;
      });
      final updated = await widget.onSubmit(request, answers);
      widget.controller.updateRequests([updated]);
      if (!mounted) return;
      final accepted =
          updated.isSubmitted ||
          updated.status == 'sending' ||
          updated.status == 'cancelled';
      final route = ModalRoute.of(context);
      // 用户可能已关掉弹层或打开其他页面，迟到回包只能关闭自己的当前弹层。
      // RPC 的 sending 表示已接受，后续确认由会话卡片呈现，无需留在弹窗等待。
      if (accepted && route is ModalBottomSheetRoute && route.isCurrent) {
        FocusScope.of(context).unfocus();
        Navigator.of(context).pop();
      }
    } catch (error) {
      if (!mounted) return;
      setState(
        () => _error = error is FormatException
            ? error.message
            : error.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final request = widget.controller.current(widget.request);
        final canAnswer =
            request.isPending ||
            request.canContinue && !widget.controller.sessionRunning;
        final enabled = canAnswer && !_submitting;
        final notice = request.status == 'uncertain'
            ? context.tr('回答可能已发送，请先检查会话消息，避免重复发送')
            : request.canContinue
            ? context.tr(
                widget.controller.sessionRunning
                    ? '当前任务仍在进行，请在任务结束后继续回答'
                    : '回答后会继续此会话',
              )
            : null;
        return LayoutBuilder(
          builder: (context, constraints) {
            // 短题按内容收缩；长题仍受可用高度约束，避免键盘和大字号挤走提交按钮。
            return ConstrainedBox(
              constraints: BoxConstraints(
                maxHeight: math.min(
                  constraints.maxHeight,
                  MediaQuery.sizeOf(context).height * 0.82,
                ),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  AppSheetHeader(
                    title: inputRequestStatusLabel(request),
                    padding: const EdgeInsets.fromLTRB(20, 0, 12, 12),
                    trailing: IconButton(
                      tooltip: context.tr('关闭'),
                      onPressed: () => Navigator.of(context).maybePop(),
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ),
                  Flexible(
                    child: ListView.builder(
                      key: ValueKey('input-questions-${request.id}'),
                      shrinkWrap: true,
                      padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
                      itemCount:
                          request.questions.length + (notice == null ? 0 : 1),
                      itemBuilder: (context, index) {
                        if (notice != null && index == 0) {
                          return Padding(
                            padding: const EdgeInsets.only(bottom: 16),
                            child: SelectableText(notice),
                          );
                        }
                        final question =
                            request.questions[index - (notice == null ? 0 : 1)];
                        if (request.isSubmitted) {
                          return Padding(
                            padding: const EdgeInsets.only(bottom: 16),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  question.question,
                                  style: Theme.of(
                                    context,
                                  ).textTheme.titleMedium,
                                ),
                                const SizedBox(height: 12),
                                SelectableText(
                                  request.skippedQuestionIds.contains(
                                        question.id,
                                      )
                                      ? context.tr('暂不回答')
                                      : (request.answers?[question.id] ?? [])
                                            .join('\n'),
                                ),
                              ],
                            ),
                          );
                        }
                        return InputRequestQuestionField(
                          key: ValueKey('${request.id}:${question.id}'),
                          question: question,
                          draft: _draft,
                          enabled: enabled,
                          onChanged: () {
                            if (_error != null) setState(() => _error = null);
                          },
                        );
                      },
                    ),
                  ),
                  if (_error != null && !request.isSubmitted)
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 80),
                      child: SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
                        child: Semantics(
                          liveRegion: true,
                          child: SelectableText(
                            _error!,
                            style: TextStyle(
                              color: Theme.of(context).colorScheme.error,
                            ),
                          ),
                        ),
                      ),
                    ),
                  if ((request.transport == 'claude-tool' ||
                          request.transport == 'acp-elicitation') &&
                      request.isPending)
                    TextButton(
                      onPressed: enabled
                          ? () => _submit(request, cancel: true)
                          : null,
                      child: Text(context.tr('取消提问')),
                    ),
                  if (request.isPending ||
                      request.canContinue ||
                      request.status == 'sending')
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
                      child: SizedBox(
                        width: double.infinity,
                        child: FilledButton(
                          onPressed: enabled ? () => _submit(request) : null,
                          child: Text(
                            context.tr(
                              _submitting
                                  ? '发送中…'
                                  : request.status == 'sending'
                                  ? '正在确认发送'
                                  : request.canContinue
                                  ? '继续回答'
                                  : '提交回答',
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            );
          },
        );
      },
    );
  }
}

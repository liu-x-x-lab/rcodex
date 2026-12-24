import 'dart:async';
import 'package:flutter/material.dart';
import '../../../models/taskbot.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../models/approval_request.dart';
import '../../../widgets/approval_bottom_sheet.dart';

export '../state/taskbot_approval_requests.dart';

Future<void> showTaskBotApprovalSheet(
  BuildContext context, {
  required ValueNotifier<int> revision,
  required bool Function() current,
  required Map<
    String,
    ({String? taskId, TaskBotPendingApproval request, String label})
  >
  Function()
  requests,
  required void Function(void Function(Duration)) postFrame,
  required String name,
  required bool Function() busy,
  required String? Function() failure,
  required Future<void> Function(ApprovalRequestModel, String) resolve,
}) async {
  await showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.72,
    builder: (sheet) => ValueListenableBuilder<int>(
      valueListenable: revision,
      builder: (context, _, _) {
        final entries = requests();
        if (!current() || entries.isEmpty) {
          postFrame((_) {
            if (sheet.mounted &&
                ModalRoute.of(sheet)?.isCurrent == true &&
                (!current() || requests().isEmpty)) {
              Navigator.pop(sheet);
            }
          });
          return const SizedBox.shrink();
        }
        return ApprovalBottomSheet(
          providerDisplayName: name,
          submitting: busy(),
          errorMessage: failure(),
          approvals: [
            for (final e in entries.entries)
              ApprovalRequestModel(
                id: e.key,
                requestMethod: e.value.request.requestMethod,
                itemId: e.value.request.itemId,
                sessionId: e.value.request.sessionId,
                status: 'pending',
                summary: e.value.request.summary,
                reason: e.value.label,
                createdAt: e.value.request.createdAt ?? '',
                command: e.value.request.command,
                rawPermissionMetadata: const {
                  'allowedDecisions': ['approved', 'rejected'],
                },
              ),
          ],
          onResolve: resolve,
        );
      },
    ),
  );
}

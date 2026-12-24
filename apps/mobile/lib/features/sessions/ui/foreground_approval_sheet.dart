import 'package:flutter/material.dart';

import '../../../di/app_scope.dart';
import '../../../l10n/app_text.dart';
import '../../../models/approval_request.dart';
import '../../../models/remote_session.dart';
import '../../../widgets/approval_bottom_sheet.dart';

/// 从提醒打开未列出的会话。普通会话交还主界面，隐藏执行只展示命中的授权。
class ForegroundApprovalSheet extends StatefulWidget {
  const ForegroundApprovalSheet({
    super.key,
    required this.sessionId,
    required this.approvalId,
    required this.current,
    required this.fetchSession,
    required this.fetchPending,
    required this.resolve,
  });
  final String sessionId, approvalId;
  final bool Function() current;
  final Future<RemoteSessionModel> Function() fetchSession;
  final Future<List<ApprovalRequestModel>> Function() fetchPending;
  final Future<ApprovalRequestModel> Function(String) resolve;
  @override
  State<ForegroundApprovalSheet> createState() =>
      _ForegroundApprovalSheetState();
}

class _ForegroundApprovalSheetState extends State<ForegroundApprovalSheet> {
  ApprovalRequestModel? request;
  String? error;
  String title = '';
  bool busy = false;
  bool get current =>
      mounted && widget.current() && ModalRoute.of(context)?.isCurrent == true;

  @override
  void initState() {
    super.initState();
    AppScope.read(context).binding.addPostFrameCallback((_) => load());
  }

  Future<void> load() async {
    if (!current || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final session = await widget.fetchSession();
      if (!mounted || !current) return;
      if (session.id != widget.sessionId) throw StateError('session');
      if (!session.isInternalManaged && !session.isHidden) {
        Navigator.pop(context, session);
        return;
      }
      final items = await widget.fetchPending();
      if (!mounted || !current) return;
      final match = items
          .where(
            (a) =>
                a.sessionId == session.id &&
                a.id == widget.approvalId &&
                a.isPending,
          )
          .firstOrNull;
      if (match == null) {
        error = '该事项已失效';
        return;
      }
      // 人工接管必须由浏览器控制器处理。内部任务不提供工作区永久授权。
      if (match.isHumanInput) {
        error = '请在原任务中处理人工接管请求';
        return;
      }
      title = session.displayTitle;
      request = ApprovalRequestModel(
        id: match.id,
        sessionId: match.sessionId,
        status: match.status,
        summary: match.summary,
        reason: match.reason,
        createdAt: match.createdAt,
        command: match.command,
        cwd: match.cwd,
        riskLevel: match.riskLevel,
        requestMethod: match.requestMethod,
        source: match.source,
        rawPermissionMetadata: {
          ...match.permissionMetadata,
          'allowedDecisions': match.allowedDecisions
              .where((d) => d != 'always')
              .toList(),
        },
      );
    } catch (_) {
      error = '加载审批失败';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> submit(ApprovalRequestModel item, String decision) async {
    if (!current || busy || item != request || !item.canResolve(decision)) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await widget.resolve(decision);
      if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
      if (result.id != item.id ||
          result.sessionId != item.sessionId ||
          result.isPending) {
        throw StateError('approval');
      }
      Navigator.pop(context);
    } catch (_) {
      // 网络错误时提交结果未知，重新拉取前不允许再次提交。
      if (current) {
        setState(() {
          busy = false;
          request = null;
          error = '提交审批失败';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = request;
    if (widget.current() && item != null) {
      return PopScope(
        canPop: !busy,
        child: ApprovalBottomSheet(
          approvals: [item],
          providerDisplayName: title,
          submitting: busy,
          onResolve: submit,
        ),
      );
    }
    final message = widget.current() ? error : '该事项已失效';
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (message == null)
            const CircularProgressIndicator()
          else ...[
            Text(context.tr(message)),
            if (message == '加载审批失败' || message == '提交审批失败')
              TextButton(onPressed: load, child: Text(context.tr('重试'))),
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(context.tr('关闭')),
            ),
          ],
        ],
      ),
    );
  }
}

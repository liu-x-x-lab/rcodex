import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../models/approval_request.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../theme/app_settings_style.dart';
import '../../../widgets/motion/hold_to_confirm_button.dart';

/// 判断授权请求是否属于需防误触的高危操作（高危命令、删文件、正式发版/重启等）。

part 'approval_request_details.dart';

bool isHighRiskApproval(ApprovalRequestModel approval) {
  final haystack = [
    approval.command ?? '',
    approval.summary,
    approval.reason,
  ].join('\n').toLowerCase();
  const patterns = <String>[
    'rm ',
    'rm -',
    'rmdir ',
    'mkfs',
    'dd ',
    'chmod ',
    'chown ',
    'sudo ',
    'git push',
    'git reset --hard',
    'git clean',
    'docker push',
    'npm publish',
    'systemctl ',
    'kill -9',
    'pkill ',
    'reboot',
    'shutdown',
    'drop table',
    'truncate ',
    'delete from',
    '正式发布',
    '正式上线',
    '重启服务',
    '重启 gateway',
    '删除工作区',
    '删文件',
    '强制推送',
  ];
  for (final pattern in patterns) {
    if (haystack.contains(pattern)) {
      return true;
    }
  }
  return false;
}

class ApprovalBottomSheet extends StatefulWidget {
  const ApprovalBottomSheet({
    super.key,
    required this.approvals,
    required this.submitting,
    required this.onResolve,
    this.providerDisplayName = 'AI 助手',
    this.inputs = const [],
    this.errorMessage,
  });

  final List<Widget> inputs;
  final List<ApprovalRequestModel> approvals;
  final bool submitting;
  final String providerDisplayName;
  final String? errorMessage;
  final Future<void> Function(ApprovalRequestModel approval, String decision)
  onResolve;

  @override
  State<ApprovalBottomSheet> createState() => _ApprovalBottomSheetState();
}

class _ApprovalBottomSheetState extends State<ApprovalBottomSheet> {
  late String? selected = widget.approvals.firstOrNull?.id;
  String? attempted;
  @override
  void didUpdateWidget(covariant ApprovalBottomSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.approvals.any((a) => a.id == selected)) {
      selected = widget.approvals.firstOrNull?.id;
    }
  }

  @override
  Widget build(BuildContext context) {
    final approvals = widget.approvals;
    final active =
        approvals.where((a) => a.id == selected).firstOrNull ??
        approvals.firstOrNull;
    final name = widget.providerDisplayName.trim();
    final provider = name.isEmpty || name == 'AI 助手'
        ? AppText.current('AI 助手')
        : name;
    final error = attempted != null && attempted != active?.id
        ? ''
        : widget.errorMessage?.trim() ?? '';
    final actions = active == null
        ? null
        : KeyedSubtree(
            key: ValueKey(active.id),
            child: _ApprovalActions(
              approval: active,
              submitting: widget.submitting,
              hasError: error.isNotEmpty,
              onResolve: (request, decision) {
                attempted = request.id;
                return widget.onResolve(request, decision);
              },
            ),
          );
    // 单一纵向滚动区，操作固定在正文外；极短屏或大字导致按钮高于可用空间时整体滚动。
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        child: LayoutBuilder(
          builder: (context, box) {
            final pinned =
                box.maxHeight >=
                MediaQuery.textScalerOf(context).scale(14) * 16;
            final body = SingleChildScrollView(
              key: ValueKey('approval-body-${active?.id}'),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (active != null)
                    _ApprovalSheetHeader(
                      count: approvals.length,
                      providerDisplayName: provider,
                    ),
                  ...widget.inputs,
                  if (approvals.length > 1)
                    Wrap(
                      spacing: 8,
                      children: [
                        for (final (index, item) in approvals.indexed)
                          if (item != active)
                            ActionChip(
                              key: ValueKey('select-${item.id}'),
                              avatar: Text('${index + 1}'),
                              label: Text(
                                _requestLabel(context, item.requestMethod),
                              ),
                              onPressed: widget.submitting
                                  ? null
                                  : () => setState(() => selected = item.id),
                            ),
                      ],
                    ),
                  if (active != null) ...[
                    const SizedBox(height: 10),
                    _ApprovalRequestCard(
                      approval: active,
                      providerDisplayName: provider,
                    ),
                  ],
                  if (error.isNotEmpty && !pinned) _ErrorBanner(text: error),
                  if (!pinned && actions != null) actions,
                ],
              ),
            );
            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Flexible(child: body),
                if (pinned && error.isNotEmpty)
                  Text(
                    error,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: context.appThemeTokens.danger),
                  ),
                if (pinned && actions != null) ...[
                  const SizedBox(height: 8),
                  actions,
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

class _ApprovalSheetHeader extends StatelessWidget {
  const _ApprovalSheetHeader({
    required this.count,
    required this.providerDisplayName,
  });

  final int count;
  final String providerDisplayName;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(
            color: tokens.warningSoft,
            shape: BoxShape.circle,
          ),
          child: Icon(Icons.shield_outlined, color: tokens.warning),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                SessionText.authorizationActionTitle(count),
                style: Theme.of(context).textTheme.titleLarge?.copyWith(
                  color: tokens.textPrimary,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                SessionText.providerWaitingForApproval(providerDisplayName),
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

String _requestLabel(BuildContext context, String? method) {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'execCommandApproval':
    case 'antigravity/request_permission:execute':
    case 'deveco-code/request_permission:execute':
      return context.tr('命令执行');
    case 'item/fileChange/requestApproval':
    case 'applyPatchApproval':
    case 'antigravity/request_permission:edit':
    case 'antigravity/request_permission:write':
    case 'deveco-code/request_permission:edit':
    case 'deveco-code/request_permission:write':
      return context.tr('文件变更');
    case 'antigravity/request_permission:read':
    case 'deveco-code/request_permission:read':
      return context.tr('文件读取');
    case 'item/permissions/requestApproval':
    case 'permissions/requestApproval':
      return context.tr('权限授权');
    case 'mcpServer/elicitation/request':
    case 'item/tool/requestUserInput':
      return context.tr('输入确认');
    default:
      return context.tr('授权请求');
  }
}

class _ApprovalRequestCard extends StatelessWidget {
  const _ApprovalRequestCard({
    required this.approval,
    required this.providerDisplayName,
  });

  final ApprovalRequestModel approval;
  final String providerDisplayName;

  String _shortPath(String value) {
    final parts = value.split('/').where((item) => item.isNotEmpty).toList();
    if (parts.length < 2) {
      return value;
    }
    return '.../${parts[parts.length - 2]}/${parts.last}';
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final command = approval.command?.trim() ?? '';
    final cwd = approval.cwd?.trim() ?? '';
    final requestMethod = approval.requestMethod?.trim() ?? '';
    final sourceEventType = approval.sourceEventType?.trim() ?? '';
    final rawEvent = approval.rawEvent?.trim() ?? '';
    final hasDebugFields =
        (approval.threadId ?? '').isNotEmpty ||
        (approval.turnId ?? '').isNotEmpty ||
        (approval.itemId ?? '').isNotEmpty ||
        (approval.backendRequestId ?? '').isNotEmpty;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: tokens.warningSoft.withValues(alpha: 0.42),
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                _ApprovalChip(label: _requestLabel(context, requestMethod)),
                if (cwd.isNotEmpty) ...[
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      _shortPath(cwd),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 12),
            Text(
              approval.summary.trim().isEmpty
                  ? SessionText.providerAuthorizationRequest(providerDisplayName)
                  : approval.summary,
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w600,
              ),
            ),
            if (approval.reason.trim().isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                approval.reason,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: tokens.textSecondary,
                  height: 1.35,
                ),
              ),
            ],
            if (approval.permissionMode case final mode?) ...[
              const SizedBox(height: 6),
              Text('${context.tr('权限模式')}：$mode'),
            ],
            if (approval.isAutoApproved) ...[
              const SizedBox(height: 10),
              _InfoBanner(text: context.tr('这个请求已按当前项目规则自动允许。')),
            ],
            if (command.isNotEmpty) ...[
              const SizedBox(height: 12),
              _CommandPreview(command: command),
            ],
            if (cwd.isNotEmpty || requestMethod.isNotEmpty) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (cwd.isNotEmpty)
                    _MetaPill(
                      icon: Icons.folder_outlined,
                      label: _shortPath(cwd),
                    ),
                  if (requestMethod.isNotEmpty)
                    _MetaPill(icon: Icons.key_outlined, label: requestMethod),
                ],
              ),
            ],
            if (rawEvent.isNotEmpty ||
                hasDebugFields ||
                sourceEventType.isNotEmpty) ...[
              const SizedBox(height: 8),
              _TechnicalDetails(
                approval: approval,
                rawEvent: rawEvent,
                sourceEventType: sourceEventType,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

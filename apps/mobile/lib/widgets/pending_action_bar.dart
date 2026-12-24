import 'package:flutter/material.dart';

import '../l10n/domains/session_text.dart';
import '../theme/app_theme_tokens.dart';

class PendingActionBar extends StatelessWidget {
  const PendingActionBar({
    super.key,
    required this.approvalCount,
    required this.inputRequestCount,
    required this.onTap,
  });

  final int approvalCount;
  final int inputRequestCount;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final parts = <String>[
      if (approvalCount > 0) SessionText.pendingApprovalCount(approvalCount),
      if (inputRequestCount > 0) SessionText.pendingChoiceCount(inputRequestCount),
    ];

    if (parts.isEmpty) {
      return const SizedBox.shrink();
    }

    // 位于底部输入区正上方时，底部安全区已由输入栏承载，避免重复留白。
    return SafeArea(
      top: false,
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 4),
        child: Material(
          color: tokens.warning,
          borderRadius: BorderRadius.circular(12),
          child: InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
              child: Row(
                children: [
                  Icon(Icons.pending_actions, color: tokens.onDarkAction),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      parts.join(' · '),
                      style: TextStyle(
                        color: tokens.onDarkAction,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Icon(Icons.keyboard_arrow_up, color: tokens.onDarkAction),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

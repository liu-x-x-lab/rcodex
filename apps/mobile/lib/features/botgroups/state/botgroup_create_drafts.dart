import 'package:flutter/widgets.dart';
import '../../../models/botgroup_creation.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_creation.dart';

const int botGroupMaxMembers = 12;
const int botGroupMaxAiNewBots = 6;

enum BotGroupCreateMode { ai, template, manual }

enum BotGroupAiPhase { idle, generating, preview, creating, commitFailed }

String normalizeBotGroupDraftRole(String? rawRole) {
  final role = (rawRole ?? '').trim().toLowerCase();
  if (role == 'developer') return 'dev';
  if (role == 'lead' || role == 'dev' || role == 'ops' || role == 'reviewer') {
    return role;
  }
  return 'specialist';
}

bool isWritableBotGroupRole(String? role) =>
    role == 'dev' || role == 'developer' || role == 'ops';

String? preservedWritableBotGroupRoleFor(String? role, [String? existing]) {
  final normalized = normalizeBotGroupDraftRole(role);
  if (normalized == 'ops') return 'ops';
  if (normalized == 'dev') return 'dev';
  return existing == 'ops' || existing == 'dev' ? existing : null;
}

/// 路径过长时保留末两级目录，便于选择器单行展示。
String formatShortWorkspacePath(String rawPath) {
  final trimmed = rawPath.trim();
  if (trimmed.isEmpty) return '';
  final normalized = trimmed.replaceAll('\\', '/');
  final parts = normalized
      .split('/')
      .where((p) => p.isNotEmpty)
      .toList(growable: false);
  if (parts.length <= 2) return trimmed;
  return '…/${parts[parts.length - 2]}/${parts.last}';
}

/// AI 方案预览页中的单条可编辑成员状态。
class BotGroupAiMemberDraftItem {
  BotGroupAiMemberDraftItem({
    required this.keyId,
    required this.mode,
    this.existingBotId,
    required this.name,
    required this.avatar,
    required this.role,
    required this.handle,
    required String focus,
    this.selected = true,
    this.preservedWritableRole,
    this.newBotDraft,
  }) : focusController = TextEditingController(text: focus);

  final String keyId;
  final String mode; // 'reuse' | 'create'
  final String? existingBotId;
  final String name;
  final TaskBotAvatarConfig avatar;
  String role;
  final String handle;
  final TextEditingController focusController;
  bool selected;
  String? preservedWritableRole;
  final TaskBotAiDraftModel? newBotDraft;

  bool get isReuse => mode == 'reuse' && (existingBotId?.isNotEmpty ?? false);
  bool get isLead => role == 'lead';

  void dispose() => focusController.dispose();
}

/// 手动建群中的单条智能体成员状态。
class BotGroupManualMemberDraftItem {
  BotGroupManualMemberDraftItem({
    required this.bot,
    this.selected = false,
    this.role = 'specialist',
    required this.handle,
    required String focus,
    this.preservedWritableRole,
  }) : focusController = TextEditingController(text: focus);

  final TaskBotModel bot;
  bool selected;
  String role;
  String handle;
  String? preservedWritableRole;
  final TextEditingController focusController;

  bool get isLead => role == 'lead';

  void dispose() => focusController.dispose();
}

/// 根据当前已有成员构建不重名预览项的 BotGroupAiMemberDraftItem 列表。
List<BotGroupAiMemberDraftItem> buildAiPreviewMemberItems(
  BotGroupAiDraftModel draft,
  List<TaskBotModel> availableBots,
  bool hasWorkspace,
) {
  final botById = {for (final bot in availableBots) bot.id: bot};
  final items = <BotGroupAiMemberDraftItem>[];
  var leadAssigned = false;

  for (var i = 0; i < draft.members.length; i += 1) {
    final m = draft.members[i];
    final reusedBot = m.isReuse ? botById[m.existingBotId!] : null;
    final isReuse = reusedBot != null;
    final name = isReuse
        ? reusedBot.name
        : (m.newBotDraft?.name.trim().isNotEmpty == true
              ? m.newBotDraft!.name.trim()
              : (m.handle.isNotEmpty ? m.handle : 'Agent ${i + 1}'));
    final avatar = isReuse
        ? reusedBot.avatar
        : (m.newBotDraft?.avatar ?? const TaskBotAvatarConfig());
    var role = normalizeBotGroupDraftRole(m.role);
    if (role == 'lead') {
      if (leadAssigned) {
        role = hasWorkspace ? 'dev' : 'specialist';
      } else {
        leadAssigned = true;
      }
    } else if (!hasWorkspace && isWritableBotGroupRole(role)) {
      role = 'specialist';
    }
    items.add(
      BotGroupAiMemberDraftItem(
        keyId: isReuse ? 'reuse-${reusedBot.id}-$i' : 'create-$i',
        mode: isReuse ? 'reuse' : 'create',
        existingBotId: isReuse ? reusedBot.id : null,
        name: name,
        avatar: avatar,
        role: role,
        handle: m.handle.isNotEmpty
            ? m.handle
            : (isReuse ? reusedBot.id : 'member-${i + 1}'),
        focus: m.focus.isNotEmpty
            ? m.focus
            : (isReuse
                  ? reusedBot.description
                  : (m.newBotDraft?.description ?? '')),
        selected: true,
        preservedWritableRole: preservedWritableBotGroupRoleFor(role),
        newBotDraft: isReuse ? null : m.newBotDraft,
      ),
    );
  }

  if (!leadAssigned && items.isNotEmpty) {
    items.first.role = 'lead';
  }
  return items;
}

part of 'botgroup_editor_controller.dart';

String _normalizeMemberRole(String? rawRole) {
  final role = (rawRole ?? '').trim().toLowerCase();
  if (role == 'developer') return 'dev';
  if (role == 'lead' || role == 'dev' || role == 'ops') return role;
  return 'specialist';
}

bool isWritableMemberRole(String? role) =>
    role == 'dev' || role == 'developer' || role == 'ops';

String? _preservedWritableRoleFor(String? role, [String? existing]) {
  final normalized = _normalizeMemberRole(role);
  if (normalized == 'ops') return 'ops';
  if (normalized == 'dev') return 'dev';
  return existing == 'ops' || existing == 'dev' ? existing : null;
}

extension BotGroupEditorMembers on BotGroupEditorController {
  List<BotGroupManualMemberDraftItem> _buildMemberDrafts(
    List<TaskBotModel> bots,
  ) {
    final g = initialGroup;
    final existingMap = {
      for (final m in g?.members ?? const <BotGroupMemberModel>[]) m.botId: m,
    };
    // 优先保持群内顺序。目录缺失的历史成员也要保留，避免改群名时静默减员。
    final available = {for (final bot in bots) bot.id: bot};
    final ordered = [
      for (final m in existingMap.values)
        available.remove(m.botId) ??
            TaskBotModel.fromJson({
              'id': m.botId,
              'name': m.name.isEmpty ? m.handle : m.name,
              'description': m.description,
              'provider': m.provider,
              'model': m.model,
            }),
      ...available.values,
    ];
    return ordered.map((bot) {
      final bound = existingMap[bot.id];
      final normalizedRole = bound != null
          ? _normalizeMemberRole(bound.role)
          : 'specialist';
      final rawFocus = bound != null
          ? (bound.focus.trim().isNotEmpty
                ? bound.focus.trim()
                : bot.description.trim())
          : bot.description.trim();
      final clippedFocus = rawFocus.characters.take(300).toString();
      return BotGroupManualMemberDraftItem(
        bot: bot,
        selected: bound != null,
        role: normalizedRole,
        handle: bound?.handle ?? bot.id,
        focus: clippedFocus,
        preservedWritableRole: _preservedWritableRoleFor(bound?.role),
      );
    }).toList();
  }

  void _clearUndo() {
    _undoTimer?.cancel();
    notice = null;
    undo = null;
  }

  void applySelection(
    Set<String> ids, {
    BotGroupManualMemberDraftItem? removed,
  }) {
    if (!_active || loadingBots || ids.isEmpty || submitting) return;
    final old = members.where((m) => m.selected).toList();
    if (ids.length == old.length && old.every((m) => ids.contains(m.bot.id))) {
      return;
    }
    final previous = {
      for (final m in old) m: (m.role, m.preservedWritableRole),
    };
    final lookup = {for (final m in members) m.bot.id: m};
    if (!ids.every(lookup.containsKey)) return;
    _change(() {
      _clearUndo();
      validationError = null;
      for (final m in old) {
        if (!ids.contains(m.bot.id)) {
          m.selected = false;
          if (m.isLead) m.role = 'specialist';
        }
      }
      // 保留原有负责人，否则按原顺序顺延，全部替换时按勾选顺序选首位。
      final kept = old.where((m) => m.selected);
      final lead =
          kept.where((m) => m.isLead).firstOrNull ??
          kept.firstOrNull ??
          lookup[ids.first]!;
      for (final id in ids) {
        final m = lookup[id]!;
        if (!m.selected) {
          m.selected = true;
          m.role = hasWorkspace && m != lead
              ? m.preservedWritableRole ?? 'dev'
              : 'specialist';
        }
        if (m == lead) {
          m.preservedWritableRole = _preservedWritableRoleFor(
            m.role,
            m.preservedWritableRole,
          );
          m.role = 'lead';
        } else if (m.isLead) {
          m.role = 'specialist';
        }
      }
      if (removed == null) return;
      notice = '${AppText.current('已移出')} ${removed.bot.name}';
      if (previous[removed]?.$1 == 'lead') {
        notice = '$notice · ${AppText.current('新负责人')} ${lead.bot.name}';
      }
      undo = () => _change(() {
        for (final entry in previous.entries) {
          entry.key.selected = true;
          entry.key.role = entry.value.$1;
          entry.key.preservedWritableRole = entry.value.$2;
        }
        validationError = null;
        _clearUndo();
      });
      _undoTimer = Timer(const Duration(seconds: 5), () {
        if (_active) _change(_clearUndo);
      });
    });
  }

  void promoteMemberToLead(BotGroupManualMemberDraftItem target) {
    if (!_active || submitting || !target.selected || target.role == 'lead') {
      return;
    }
    _change(() {
      _clearUndo();
      validationError = null;
      for (final m in members) {
        if (m == target) {
          m.preservedWritableRole = _preservedWritableRoleFor(
            m.role,
            m.preservedWritableRole,
          );
          m.role = 'lead';
        } else if (m.role == 'lead') {
          m.role = 'specialist';
        }
      }
    });
  }

  void toggleMemberWritable(
    BotGroupManualMemberDraftItem target,
    bool allowWrite,
  ) {
    if (!_active || submitting || !target.selected || target.role == 'lead') {
      return;
    }
    _change(() {
      validationError = null;
      _clearUndo();
      if (allowWrite) {
        final restored =
            (target.role == 'ops' || target.preservedWritableRole == 'ops')
            ? 'ops'
            : 'dev';
        target.role = restored;
        target.preservedWritableRole = restored;
      } else {
        target.preservedWritableRole = _preservedWritableRoleFor(
          target.role,
          target.preservedWritableRole,
        );
        target.role = 'specialist';
      }
    });
  }
}

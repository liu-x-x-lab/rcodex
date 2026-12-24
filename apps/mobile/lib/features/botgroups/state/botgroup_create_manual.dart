part of 'botgroup_create_controller.dart';

extension BotGroupCreateManual on BotGroupCreateController {
  void selectManualMembers(Set<String> pickedIds) {
    if (isBusy) return;
    _change(() {
      errorMessage = null;
      for (final item in manualMembers) {
        final nextSelected = pickedIds.contains(item.bot.id);
        item.selected = nextSelected;
        if (!nextSelected && item.isLead) {
          item.role = item.preservedWritableRole ?? 'specialist';
        }
      }
      final selected = manualMembers
          .where((m) => m.selected)
          .toList(growable: false);
      if (selected.isNotEmpty) {
        final leads = selected.where((m) => m.isLead).toList(growable: false);
        if (leads.isEmpty) {
          final first = selected.first;
          first.preservedWritableRole = preservedWritableBotGroupRoleFor(
            first.role,
            first.preservedWritableRole,
          );
          first.role = 'lead';
        } else if (leads.length > 1) {
          for (var i = 1; i < leads.length; i += 1) {
            leads[i].role = _hasWorkspace
                ? (leads[i].preservedWritableRole ?? 'dev')
                : 'specialist';
          }
        }
        for (final m in selected) {
          if (!m.isLead && _hasWorkspace && m.role == 'specialist') {
            m.role = m.preservedWritableRole ?? 'dev';
            m.preservedWritableRole = m.role;
          }
        }
      }
    });
  }

  void promoteManualLead(BotGroupManualMemberDraftItem target) {
    if (isBusy || !target.selected || target.isLead) return;
    _change(() {
      errorMessage = null;
      for (final m in manualMembers) {
        if (m == target) {
          m.preservedWritableRole = preservedWritableBotGroupRoleFor(
            m.role,
            m.preservedWritableRole,
          );
          m.role = 'lead';
        } else if (m.isLead) {
          m.role = _hasWorkspace
              ? (m.preservedWritableRole ?? 'dev')
              : 'specialist';
        }
      }
    });
  }

  void toggleManualMemberWritable(
    BotGroupManualMemberDraftItem target,
    bool allowWrite,
  ) {
    if (isBusy || !target.selected || target.isLead) return;
    _change(() {
      errorMessage = null;
      if (allowWrite) {
        final restored =
            (target.role == 'ops' || target.preservedWritableRole == 'ops')
            ? 'ops'
            : 'dev';
        target.role = restored;
        target.preservedWritableRole = restored;
      } else {
        target.preservedWritableRole = preservedWritableBotGroupRoleFor(
          target.role,
          target.preservedWritableRole,
        );
        target.role = 'specialist';
      }
    });
  }

  void removeManualMember(BotGroupManualMemberDraftItem target) {
    if (isBusy || !target.selected) return;
    _change(() {
      errorMessage = null;
      final wasLead = target.isLead;
      target.selected = false;
      if (wasLead) {
        target.role = target.preservedWritableRole ?? 'specialist';
        for (final candidate in manualMembers) {
          if (candidate.selected && candidate != target) {
            candidate.preservedWritableRole = preservedWritableBotGroupRoleFor(
              candidate.role,
              candidate.preservedWritableRole,
            );
            candidate.role = 'lead';
            break;
          }
        }
      }
    });
  }

  Future<void> submitManualGroup() async {
    final config = this.config;
    if (!_active || config == null || isBusy) return;
    final name = manualNameController.text.trim();
    if (name.isEmpty) {
      _change(() => errorMessage = AppText.current('请填写协作群名称'));
      return;
    }
    final selected = manualMembers
        .where((m) => m.selected)
        .toList(growable: false);
    if (selected.isEmpty) {
      _change(() => errorMessage = AppText.current('请至少选择 1 位群成员'));
      return;
    }
    if (!selected.any((m) => m.isLead)) {
      selected.first.role = 'lead';
    }

    final payload = <String, dynamic>{
      'name': name,
      'description': manualDescController.text.trim(),
      if (_hasWorkspace) 'workspacePath': workspacePath.trim(),
      if (_hasWorkspace) 'worktreeMode': manualWorktreeMode,
      'members': selected
          .map(
            (m) => {
              'botId': m.bot.id,
              'role': m.role,
              'handle': m.handle.trim().isEmpty ? m.bot.id : m.handle.trim(),
              if (m.focusController.text.trim().isNotEmpty)
                'focus': m.focusController.text.trim(),
            },
          )
          .toList(growable: false),
      'orchestration': {
        'autonomousEnabled': manualAutonomousEnabled,
        'maxAutonomousHops': manualMaxHops,
        if (manualGuidelinesController.text.trim().isNotEmpty)
          'guidelines': manualGuidelinesController.text.trim(),
        'autoRouteProviderConfigId':
            (autoRouteProviderConfigId?.trim().isNotEmpty ?? false)
            ? autoRouteProviderConfigId!.trim()
            : null,
        'autoRouteModel':
            (autoRouteProviderConfigId?.trim().isNotEmpty ?? false) &&
                (autoRouteModel?.trim().isNotEmpty ?? false)
            ? autoRouteModel!.trim()
            : null,
      },
    };

    _change(() {
      manualSubmitting = true;
      errorMessage = null;
    });
    try {
      final created = await gatewayApi.createBotGroup(config, payload);
      if (!_active) return;
      onCreated(BotGroupCreateResult(group: created));
    } catch (error) {
      if (!_active) return;
      _change(() {
        manualSubmitting = false;
        errorMessage = _cleanError(error);
      });
    }
  }
}

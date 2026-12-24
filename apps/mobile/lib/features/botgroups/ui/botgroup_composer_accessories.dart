part of 'botgroup_composer_bar_view.dart';

extension on _BotGroupComposerBarState {
  void _handleControllerChanged() {
    final hasText = _body.trim().isNotEmpty;
    if (_hasTextNotifier.value != hasText) {
      _hasTextNotifier.value = hasText;
    }
    final value = widget.controller.value;
    if (!value.composing.isCollapsed) return;
    final previous = _previous;
    _previous = value.text;
    final pos = value.selection.isValid
        ? value.selection.extentOffset
        : value.text.length;
    final typedAt =
        pos > 0 && value.text[pos - 1] == '@' && previous != value.text;
    if (_draft?.restoring == true ||
        value.text.length < previous.length ||
        (!typedAt && (_candidates.isEmpty || value.text == previous))) {
      if (_candidates.isNotEmpty) {
        _update(() {
          _candidates = const [];
          _activeIndex = 0;
        });
        widget.onMentionPopupVisibilityChanged?.call(false);
      }
      return;
    }
    _syncMentionCandidates();
  }

  void _syncMentionCandidates() {
    final value = widget.controller.value;
    final cursor = value.selection.baseOffset >= 0
        ? value.selection.baseOffset
        : value.text.length;
    final before = value.text.substring(0, cursor.clamp(0, value.text.length));
    final match = _BotGroupComposerBarState._mentionPattern.firstMatch(before);
    if (match == null) {
      if (_candidates.isNotEmpty) {
        _update(() {
          _candidates = const [];
          _activeIndex = 0;
        });
        widget.onMentionPopupVisibilityChanged?.call(false);
      }
      return;
    }

    final query = (match.group(1) ?? '').trim().toLowerCase();
    final start = cursor - (match.group(1)?.length ?? 0) - 1;
    final available = widget.members.where((m) => m.available).toList();
    final allItems = <_MentionCandidate>[
      for (final m in available)
        _MentionCandidate(
          handle: m.handle.isEmpty ? m.botId : m.handle,
          name: m.displayName,
          roleLabel: botGroupRoleLabel(m.role),
          model: m.model ?? m.provider,
          avatar: m.avatar,
          botId: m.botId,
        ),
      if (available.length > 1)
        const _MentionCandidate(
          handle: 'all',
          name: '所有人',
          roleLabel: '全员',
          model: '最多同时唤醒 3 位成员',
        ),
    ];

    final filtered = query.isEmpty
        ? allItems
        : allItems
              .where((item) {
                final haystack =
                    '${item.handle} ${item.name} ${item.roleLabel} ${item.model ?? ''}'
                        .toLowerCase();
                return haystack.contains(query);
              })
              .toList(growable: false);

    final wasVisible = _candidates.isNotEmpty;
    _update(() {
      _mentionStart = start;
      _mentionEnd = cursor;
      _candidates = filtered;
      if (_activeIndex >= filtered.length) {
        _activeIndex = 0;
      }
    });
    if (wasVisible != filtered.isNotEmpty) {
      widget.onMentionPopupVisibilityChanged?.call(filtered.isNotEmpty);
    }
  }

  void _applyMention(_MentionCandidate item) {
    final text = widget.controller.text;
    final safeStart = _mentionStart.clamp(0, text.length);
    final safeEnd = _mentionEnd.clamp(safeStart, text.length);
    if (!widget.controller.value.composing.isCollapsed) return;
    final draft = _draft;
    if (draft != null) {
      final member = widget.members
          .where((m) => (m.handle.isEmpty ? m.botId : m.handle) == item.handle)
          .firstOrNull;
      if (item.handle != 'all' && (member == null || !member.available)) return;
      draft.add(
        item.handle == 'all' ? null : member,
        start: safeStart,
        end: safeEnd,
      );
    } else {
      final displayToken = item.handle == 'all' ? '全体成员' : item.name;
      final inserted = '@$displayToken ';
      final nextText =
          '${text.substring(0, safeStart)}$inserted${text.substring(safeEnd)}';
      final nextOffset = safeStart + inserted.length;
      widget.controller.value = TextEditingValue(
        text: nextText,
        selection: TextSelection.collapsed(offset: nextOffset),
      );
    }
    final wasVisible = _candidates.isNotEmpty;
    _update(() {
      _candidates = const [];
      _activeIndex = 0;
    });
    if (wasVisible) {
      widget.onMentionPopupVisibilityChanged?.call(false);
    }
    AppHaptics.tick();
    _focusNode.requestFocus();
  }

  List<BotGroupMemberModel> _resolveBusyMentionedMembers(String text) {
    if (widget.liveActivities.isEmpty || text.trim().isEmpty) return const [];
    final extracted = extractBotGroupMentions(text, widget.members);
    if (extracted.botIds.isEmpty) return const [];
    final busyIds = {for (final a in widget.liveActivities) a.botId};
    return widget.members
        .where(
          (m) =>
              extracted.botIds.contains(m.botId) && busyIds.contains(m.botId),
        )
        .toList(growable: false);
  }

  KeyEventResult _handleKeyEvent(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent && event is! KeyRepeatEvent) {
      return KeyEventResult.ignored;
    }
    if (!widget.controller.value.composing.isCollapsed) {
      return KeyEventResult.ignored;
    }
    if (_candidates.isEmpty) return KeyEventResult.ignored;

    if (event.logicalKey == LogicalKeyboardKey.arrowDown) {
      _update(() {
        _activeIndex = (_activeIndex + 1) % _candidates.length;
      });
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.arrowUp) {
      _update(() {
        _activeIndex =
            (_activeIndex - 1 + _candidates.length) % _candidates.length;
      });
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.enter ||
        event.logicalKey == LogicalKeyboardKey.tab) {
      _applyMention(_candidates[_activeIndex]);
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.escape) {
      final wasVisible = _candidates.isNotEmpty;
      _update(() {
        _candidates = const [];
        _activeIndex = 0;
      });
      if (wasVisible) {
        widget.onMentionPopupVisibilityChanged?.call(false);
      }
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }
}

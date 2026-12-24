import '../../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../../models/remote_session.dart';
import '../../features/schedules/state/schedule_access.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_sheet_content.dart';
import 'schedule_layout.dart';
import 'schedule_picker_sheet.dart';
import 'schedule_ui.dart';

class ScheduleSessionPicker extends StatefulWidget {
  const ScheduleSessionPicker({
    super.key,
    required this.repository,
    required this.sessionId,
    required this.onSelected,
  });
  final ScheduleRepository repository;
  final String? sessionId;
  final ValueChanged<RemoteSessionModel> onSelected;
  @override
  State<ScheduleSessionPicker> createState() => _ScheduleSessionPickerState();
}

class _ScheduleSessionPickerState extends State<ScheduleSessionPicker> {
  String? _title;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = widget.sessionId;
    if (id == null || id.isEmpty) return;
    try {
      final session = await widget.repository.targetSession(id);
      if (mounted && id == widget.sessionId) {
        setState(() => _title = session.displayTitle);
      }
    } catch (_) {
      if (mounted) setState(() => _title = AppText.current('会话暂不可用，请重新选择'));
    }
  }

  @override
  Widget build(BuildContext context) => FormField<String>(
    validator: (_) => widget.sessionId?.isNotEmpty != true
        ? AppText.current('请选择目标会话')
        : null,
    builder: (state) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScheduleSelectRow(
          icon: Icons.forum_outlined,
          label: AppText.current('目标会话'),
          value:
              _title ??
              (widget.sessionId == null
                  ? AppText.current('选择继续执行的会话')
                  : AppText.current('正在读取会话')),
          onTap: () async {
            final session = await showAppModalBottomSheet<RemoteSessionModel>(
              context: context,
              isScrollControlled: true,
              builder: (_) => _SessionChoices(repository: widget.repository),
            );
            if (!mounted || session == null) return;
            setState(() => _title = session.displayTitle);
            widget.onSelected(session);
          },
        ),
        if (state.hasError) ScheduleHint(state.errorText!, error: true),
      ],
    ),
  );
}

class _SessionChoices extends StatefulWidget {
  const _SessionChoices({required this.repository});
  final ScheduleRepository repository;
  @override
  State<_SessionChoices> createState() => _SessionChoicesState();
}

class _SessionChoicesState extends State<_SessionChoices> {
  final List<RemoteSessionModel> _items = [];
  bool _loading = false;
  bool _hasMore = false;
  String? _cursor;
  String? _error;
  String _search = '';
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final page = await widget.repository.targetSessions(cursor: _cursor);
      if (!mounted) return;
      setState(() {
        _items.addAll(
          page.items.where((s) => s.isResumable && s.provider == 'codex'),
        );
        _cursor = page.nextCursor;
        _hasMore = page.hasMore;
      });
    } catch (error) {
      if (mounted) setState(() => _error = scheduleError(error));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items
        .where(
          (s) => s.displayTitle.toLowerCase().contains(_search.toLowerCase()),
        )
        .toList();
    return SchedulePickerSheet(
      title: AppText.current('选择目标会话'),
      subtitle: AppText.current('会话巡检沿用目标会话的模型和权限。'),
      expand: true,
      header: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            style: ScheduleType.body(context),
            decoration: InputDecoration(
              hintText: AppText.current('筛选已加载的会话'),
              prefixIcon: const Icon(Icons.search_rounded, size: 20),
            ),
            onChanged: (v) => setState(() => _search = v),
          ),
          if (_loading) const LinearProgressIndicator(minHeight: 2),
          if (_error != null)
            ScheduleHint(_error!, error: true, onRetry: _load),
        ],
      ),
      itemCount: items.length + 1,
      itemBuilder: (context, index) {
        if (index == items.length) {
          return Column(
            children: [
              if (items.isEmpty && !_loading)
                ScheduleHint(AppText.current('没有符合条件的可继续会话。')),
              if (_hasMore)
                TextButton(
                  onPressed: _loading ? null : _load,
                  child: Text(AppText.current('加载更多会话')),
                ),
            ],
          );
        }
        final session = items[index];
        return AppSheetOption(
          title: Text(
            session.displayTitle,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          subtitle: Text(session.providerLabel),
          onTap: () => Navigator.pop(context, session),
        );
      },
    );
  }
}

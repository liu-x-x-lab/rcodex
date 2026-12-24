import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/botgroup_todo.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../state/botgroup_todos.dart';

part 'botgroup_todo_widgets.dart';

Future<void> showGroupTodos(
  BuildContext context,
  GroupTodos store,
  Future<void> Function(int) jump,
  Future<void> Function() settings,
) async {
  if (store.opened || store.closed) return;
  store.opened = true;
  try {
    final seq = await showAppModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => TodoSheet(store),
    );
    if (!context.mounted || store.closed || seq == null) return;
    if (seq == 0) {
      await settings();
    } else {
      await jump(seq);
    }
  } finally {
    store.opened = false;
  }
}

class TodoSheet extends StatefulWidget {
  const TodoSheet(this.store, {super.key});
  final GroupTodos store;
  @override
  State<TodoSheet> createState() => _TodoSheetState();
}

class _TodoSheetState extends State<TodoSheet> {
  GroupTodos get s => widget.store;
  TodoDraft get d => s.draft;
  final scroll = ScrollController();
  final focus = FocusNode();
  String filter = '', category = '', full = '';
  bool config = false;
  int version = 0;
  String t(String key) => context.tr(labels[key] ?? key);
  @override
  void initState() {
    super.initState();
    s.load();
  }

  @override
  void dispose() {
    scroll.dispose();
    focus.dispose();
    super.dispose();
  }

  Future<bool> confirm(String title) => mounted
      ? showAppConfirmDialog(context, title: t(title))
      : Future.value(false);
  void reset() {
    s.draft = TodoDraft();
    if (mounted) setState(() => version++);
  }

  Future<void> save() async {
    if (s.busy || s.data == null || d.title.trim().isEmpty) return;
    await s.run(() async {
      final body = {
        'title': d.title.trim(),
        'description': d.description,
        'category': d.category,
        'priority': d.priority,
      };
      if (d.editing == null) {
        await s.api.createTodo(s.config, s.group, {
          ...body,
          'status': d.ready ? 'ready' : 'note',
        });
      } else {
        await s.api.editTodo(s.config, s.group, d.editing!, body);
      }
      reset();
    });
  }

  Widget editor() => panel(
    Column(
      key: ValueKey(version),
      children: [
        Row(
          children: [
            Expanded(
              child: TextFormField(
                focusNode: focus,
                readOnly: s.busy,
                initialValue: d.title,
                maxLength: 120,
                decoration: InputDecoration(
                  hintText: t('记录灵感或 Bug'),
                  counterText: '',
                ),
                onChanged: (v) => setState(() => d.title = v),
                onFieldSubmitted: (_) => save(),
              ),
            ),
            IconButton(
              tooltip: t('保存'),
              onPressed: d.title.trim().isEmpty || s.data == null ? null : save,
              icon: Icon(
                d.editing == null ? Icons.add_circle : Icons.check_circle,
              ),
            ),
          ],
        ),
        Wrap(
          spacing: 6,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            pick(
              d.category,
              ['idea', 'bug'],
              (v) => setState(() => d.category = v),
              '分类',
            ),
            pick(
              d.priority,
              ['P0', 'P1', 'P2'],
              (v) => setState(() => d.priority = v),
              '优先级',
            ),
            if (d.editing == null)
              TextButton(
                onPressed: () => setState(() => d.ready = !d.ready),
                child: Text(t(d.ready ? 'ready' : 'note')),
              )
            else
              TextButton(onPressed: reset, child: Text(t('取消'))),
            IconButton(
              tooltip: t('说明'),
              onPressed: () => setState(() => d.details = !d.details),
              icon: Icon(d.details ? Icons.expand_less : Icons.notes),
            ),
          ],
        ),
        if (d.details)
          TextFormField(
            initialValue: d.description,
            readOnly: s.busy,
            maxLines: 4,
            minLines: 2,
            maxLength: 1000,
            decoration: InputDecoration(hintText: t('补充说明')),
            onChanged: (v) => d.description = v,
          ),
      ],
    ),
  );
  Widget schedule(TodoSnapshot data) {
    final c = data.config, state = s.change!.schedule;
    final enabled = c['enabled'] == true;
    void patch(String field, Object value) =>
        s.run(() => s.api.configureTodos(s.config, s.group, {field: value}));
    return panel(
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextButton.icon(
            onPressed: () => setState(() => config = !config),
            icon: Icon(config ? Icons.expand_less : Icons.settings_outlined),
            label: Text(
              "${t('自动推进')} · ${enabled ? "${data.used}/${c['dailyLimit']} · ${t(state['state'])}" : t('disabled')}${enabled && state['state'] == 'counting_down' ? " ${state['remainingMinutes']} min" : ''}",
              style: const TextStyle(
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
          ),
          if (!data.lead)
            TextButton(
              onPressed: () => Navigator.pop(context, 0),
              child: Text(t('去群设置指定 Lead')),
            ),
          if (config) ...[
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(t('Lead 空闲自动推进')),
              value: enabled,
              onChanged: data.lead || enabled
                  ? (v) => patch('enabled', v)
                  : null,
            ),
            for (final field in ['idleThresholdMinutes', 'dailyLimit'])
              Wrap(
                spacing: 12,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(t(field == 'dailyLimit' ? '每日上限' : '空闲分钟')),
                  pick(
                    c[field].toString(),
                    field == 'dailyLimit'
                        ? List.generate(10, (i) => (i + 1).toString())
                        : ['5', '10', '30'],
                    (v) => patch(field, int.parse(v)),
                    field == 'dailyLimit' ? '每日上限' : '空闲分钟',
                  ),
                ],
              ),
            pick(
              c['mode'],
              ['plan_only', 'standard_flow'],
              (v) => patch('mode', v),
              '推进方式',
            ),
          ],
        ],
      ),
    );
  }

  Widget row(GroupTodo x, bool next) {
    final tokens = context.appThemeTokens;
    final done = x.status == 'done',
        running = x.status == 'in_progress',
        paused = x.status == 'interrupted',
        ready = x.status == 'ready';
    void move(String status) => s.run(
      () => s.api.editTodo(s.config, s.group, x.id, {'status': status}),
    );
    void send() => s.dispatch(x.id, () => confirm('群忙，确认排队交办给 Lead？'));
    void jump() => Navigator.pop(context, x.seq);
    void edit() {
      setState(() {
        d.editing = x.id;
        d.title = x.title;
        d.description = x.description;
        d.details = true;
        d.priority = x.priority;
        d.category = x.category;
        version++;
      });
      scroll.jumpTo(0);
      focus.requestFocus();
    }

    final actions = <String, VoidCallback>{
      if (!done && !running && s.data!.lead) '交给 Lead': send,
      if (ready) '仅记录': () => move('note'),
      if (!done &&
          !running &&
          d.title.isEmpty &&
          d.description.isEmpty &&
          d.editing == null)
        '编辑': edit,
      if (!running && d.editing != x.id)
        '删除': () async {
          if (await confirm('删除此待办？')) {
            await s.run(() => s.api.deleteTodo(s.config, s.group, x.id));
          }
        },
      if (paused && x.seq != null) '查看群聊': jump,
    };
    return panel(
      stripe: paused
          ? tokens.warning
          : running || ready
          ? tokens.primary
          : null,
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                x.category == 'bug'
                    ? Icons.bug_report_outlined
                    : Icons.lightbulb_outline,
                size: 16,
                color: x.category == 'bug' ? tokens.danger : tokens.textMuted,
                semanticLabel: t(x.category),
              ),
              Expanded(
                child: Text(
                  " ${x.priority} · ${t(x.queued ? '排队中' : x.status)}${next ? " · ${t('下个自动推进')}" : ''}",
                  style: Theme.of(context).textTheme.labelMedium,
                ),
              ),
              if (actions.isNotEmpty)
                IconButton(
                  icon: const Icon(Icons.more_vert),
                  tooltip: t('更多操作'),
                  onPressed: () async {
                    final action = await showAppModalBottomSheet<String>(
                      context: context,
                      builder: (ctx) => SingleChildScrollView(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            for (final key in actions.keys)
                              ListTile(
                                title: Text(t(key)),
                                onTap: () => Navigator.pop(ctx, key),
                              ),
                          ],
                        ),
                      ),
                    );
                    if (mounted && !s.busy && action != null) {
                      actions[action]?.call();
                    }
                  },
                ),
            ],
          ),
          Row(
            children: [
              Checkbox(
                value: done,
                semanticLabel: t(done ? '取消完成' : '标记完成'),
                onChanged: (_) => move(done ? 'note' : 'done'),
              ),
              Expanded(
                child: Text(
                  x.title,
                  style: TextStyle(
                    decoration: done ? TextDecoration.lineThrough : null,
                    color: done ? tokens.textMuted : null,
                  ),
                ),
              ),
            ],
          ),
          if (x.description.isNotEmpty)
            InkWell(
              onTap: () => setState(() => full = full == x.id ? '' : x.id),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Text(
                  x.description,
                  maxLines: full == x.id ? null : 2,
                  overflow: full == x.id ? null : TextOverflow.ellipsis,
                ),
              ),
            ),
          if (x.summary.isNotEmpty) Text(x.summary),
          Align(
            alignment: Alignment.centerRight,
            child: running || done
                ? x.seq == null
                      ? const SizedBox.shrink()
                      : TextButton(onPressed: jump, child: Text(t('查看群聊')))
                : FilledButton.tonal(
                    onPressed: ready
                        ? s.data!.lead
                              ? send
                              : null
                        : () => move('ready'),
                    child: Text(
                      t(
                        ready
                            ? '交给 Lead'
                            : paused
                            ? '重置待推进'
                            : '设为待推进',
                      ),
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: s,
    builder: (ctx, _) {
      final data = s.data;
      final all = data?.items ?? <GroupTodo>[];
      final next = all.where((x) => x.status == 'ready').firstOrNull;
      final rows = all
          .where(
            (x) =>
                (filter.isEmpty || x.status == filter) &&
                (category.isEmpty || x.category == category),
          )
          .toList();
      return SizedBox(
        height: MediaQuery.sizeOf(ctx).height * .82,
        child: Column(
          children: [
            Row(
              children: [
                const SizedBox(width: 16),
                Expanded(
                  child: Text(
                    t('待办池'),
                    style: Theme.of(ctx).textTheme.titleMedium,
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.pop(ctx),
                  tooltip: t('关闭'),
                  icon: const Icon(Icons.close),
                ),
              ],
            ),
            if (s.busy || data == null && s.error == null)
              const LinearProgressIndicator(),
            if (s.error != null)
              TextButton(
                onPressed: () => s.load(),
                child: Text("${t(s.error!)} · ${t('刷新')}"),
              ),
            Expanded(
              child: AbsorbPointer(
                absorbing: s.busy,
                child: ListView.builder(
                  controller: scroll,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  itemCount: 1 + rows.length,
                  itemBuilder: (ctx, i) {
                    if (i != 0) {
                      return row(
                        rows[i - 1],
                        data!.config['enabled'] == true && rows[i - 1] == next,
                      );
                    }
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        editor(),
                        if (data != null) schedule(data),
                        Wrap(
                          spacing: 12,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            pick(
                              filter,
                              ['', ...todoStates],
                              (v) => setState(() => filter = v),
                              '状态',
                            ),
                            pick(
                              category,
                              ['', 'idea', 'bug'],
                              (v) => setState(() => category = v),
                              '分类',
                            ),
                            if (all.any((x) => x.status == 'done'))
                              TextButton(
                                onPressed: () async {
                                  if (await confirm('清理全部已完成？')) {
                                    await s.run(
                                      () => s.api.clearDone(s.config, s.group),
                                    );
                                  }
                                },
                                child: Text(t('清理已完成')),
                              ),
                          ],
                        ),
                        if (data != null && rows.isEmpty)
                          TextButton(
                            onPressed: () {
                              setState(() {
                                filter = '';
                                category = '';
                              });
                              focus.requestFocus();
                            },
                            child: Text(
                              t(all.isEmpty ? '记下第一条灵感' : '暂无匹配 · 查看全部'),
                            ),
                          ),
                      ],
                    );
                  },
                ),
              ),
            ),
          ],
        ),
      );
    },
  );
}

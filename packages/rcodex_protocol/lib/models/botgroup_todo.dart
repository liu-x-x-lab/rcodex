typedef TodoJson = Map<String, dynamic>;
const todoStates = ['interrupted', 'in_progress', 'ready', 'note', 'done'];

class GroupTodo {
  GroupTodo(TodoJson v)
    : id = v['id'],
      title = v['title'],
      description = v['description'] ?? '',
      priority = v['priority'],
      category = v['category'],
      status = v['status'],
      created = v['createdAt'],
      seq = v['linkedMessageSeq'],
      summary = v['lastRunSummary'] ?? '',
      queued = v['queuedForDispatch'] == true;
  final String id,
      title,
      description,
      priority,
      category,
      status,
      created,
      summary;
  final int? seq;
  final bool queued;
  static int compare(GroupTodo a, GroupTodo b) {
    final state = todoStates
        .indexOf(a.status)
        .compareTo(todoStates.indexOf(b.status));
    if (state != 0) return state;
    if (a.status == 'ready') {
      final priority = a.priority.compareTo(b.priority);
      if (priority != 0) return priority;
    }
    final date = a.created.compareTo(b.created);
    return date == 0
        ? a.id.compareTo(b.id)
        : a.status == 'ready'
        ? date
        : -date;
  }
}

class TodoChange {
  TodoChange(TodoJson v)
    : group = v['groupId'],
      revision = v['revision'],
      ready = v['counts']['ready'],
      interrupted = v['counts']['interrupted'],
      schedule = v['autoSchedule'];
  final String group;
  final int revision, ready, interrupted;
  final TodoJson schedule;
}

class TodoSnapshot extends TodoChange {
  TodoSnapshot(TodoJson v)
    : items = (v['items'] as List).cast<TodoJson>().map(GroupTodo.new).toList()
        ..sort(GroupTodo.compare),
      config = v['autoConfig'],
      used = v['dailyQuota']['usedCount'],
      lead = v['hasValidLead'],
      super(v);
  final List<GroupTodo> items;
  final TodoJson config;
  final int used;
  final bool lead;
}

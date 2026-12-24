part of 'botgroup_todo_sheet.dart';

const labels = {
  'note': '仅记录',
  'ready': '待推进',
  'in_progress': '推进中',
  'interrupted': '已中断',
  'done': '已完成',
  'idea': '灵感',
  'bug': 'Bug',
  '': '全部',
  'disabled': '已关闭',
  'no_lead': '未指定 Lead',
  'empty_ready': '暂无待推进',
  'quota_reached': '今日已达上限',
  'paused_pending_ask': '等待拍板',
  'waiting_busy': '等待群空闲',
  'counting_down': '还需空闲',
  'running': '推进中',
  'plan_only': '先出方案待拍板',
  'standard_flow': '按群标准流推进',
};

extension _TodoSheetSections on _TodoSheetState {
  Widget pick(
    String value,
    List<String> choices,
    ValueChanged<String> change,
    String hint,
  ) => Semantics(
    label: t(hint),
    child: DropdownButton<String>(
      underline: const SizedBox.shrink(),
      value: value,
      items: [
        for (final key in choices)
          DropdownMenuItem(
            value: key,
            child: Text(t(key), style: Theme.of(context).textTheme.bodyMedium),
          ),
      ],
      onChanged: (v) {
        if (v != null) change(v);
      },
    ),
  );

  Widget panel(Widget child, {Color? stripe}) => Container(
    margin: const EdgeInsets.only(bottom: 10),
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: context.appThemeTokens.surface,
      borderRadius: BorderRadius.circular(15),
      border: stripe == null
          ? null
          : Border(left: BorderSide(width: 3, color: stripe)),
    ),
    child: child,
  );
}

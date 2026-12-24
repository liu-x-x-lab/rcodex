import '../models/botgroup.dart';
import '../models/taskbot.dart';

/// 左侧抽屉顶部分类分段。固定顺序：会话 | 智能体 | 协作群。
enum DrawerCategoryTab { sessions, taskbots, botgroups }

/// 根据当前停留主视图自动推导打开抽屉时的默认落位 Tab。
DrawerCategoryTab resolveContextDrawerTab({
  TaskBotModel? selectedTaskBot,
  BotGroupModel? selectedBotGroup,
}) {
  if (selectedBotGroup != null) return DrawerCategoryTab.botgroups;
  if (selectedTaskBot != null) return DrawerCategoryTab.taskbots;
  return DrawerCategoryTab.sessions;
}

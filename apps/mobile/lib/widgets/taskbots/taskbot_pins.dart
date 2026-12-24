import 'package:flutter/material.dart';
import '../../features/taskbots/state/taskbot_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../app_anchored_menu.dart';
import '../app_anchored_menu_items.dart';
import '../app_toast.dart';

/// 同一节点的列表和详情共享置顶状态。只叠加置顶字段，避免回滚时覆盖消息与运行状态。
class TaskBotPins extends ChangeNotifier {
  final _pending = <String, ({bool pinned, String? at})>{};
  final _confirmed = <String, ({bool pinned, String? at})>{};
  int revision = 0;
  bool _closed = false;

  TaskBotModel apply(TaskBotModel bot) {
    final pin = _pending[bot.id] ?? _confirmed[bot.id];
    return pin == null || (pin.pinned == bot.isPinned && pin.at == bot.pinnedAt)
        ? bot
        : bot.copyWith(
            pinned: pin.pinned,
            pinnedAt: pin.at,
            clearPinnedAt: pin.at == null,
          );
  }

  void sync(List<TaskBotModel> bots, int startedAt) {
    if (_closed || startedAt != revision) return;
    _confirmed.clear();
    for (final bot in bots) {
      _confirmed[bot.id] = (pinned: bot.isPinned, at: bot.pinnedAt);
    }
    notifyListeners();
  }

  Future<void> showActions(
    BuildContext context,
    TaskBotModel bot,
    GatewayApi api,
    AuthConfig config, {
    required BuildContext toastContext,
  }) async {
    if (_pending.containsKey(bot.id) || _closed) return;
    final accepted = await showAppAnchoredMenu<bool>(
      context: context,
      menuKey: const ValueKey('taskbot-pin-menu'),
      minWidth: 168,
      maxWidth: 208,
      horizontalAlignment: AppAnchoredMenuHorizontalAlignment.end,
      gap: 6,
      builder: (ctx) => AppAnchoredMenuList(
        children: [
          AppAnchoredMenuItem(
            value: true,
            icon: Icon(
              bot.isPinned ? Icons.push_pin_rounded : Icons.push_pin_outlined,
            ),
            title: bot.isPinned ? ctx.tr('取消置顶') : ctx.tr('置顶智能体'),
          ),
        ],
      ),
    );
    if (accepted == true && context.mounted && toastContext.mounted) {
      await toggle(toastContext, bot, api, config);
    }
  }

  Future<void> toggle(
    BuildContext context,
    TaskBotModel bot,
    GatewayApi api,
    AuthConfig config,
  ) async {
    final id = bot.id;
    if (_closed ||
        _pending.containsKey(id) ||
        apply(bot).isPinned != bot.isPinned) {
      return;
    }
    final pinned = !bot.isPinned;
    _pending[id] = (
      pinned: pinned,
      at: pinned ? DateTime.now().toUtc().toIso8601String() : null,
    );
    notifyListeners();
    try {
      final result = await (pinned
          ? api.pinTaskBot(config, id)
          : api.unpinTaskBot(config, id));
      if (_closed) return;
      revision++;
      _confirmed[id] = (pinned: result.isPinned, at: result.pinnedAt);
      if (context.mounted) {
        AppToast.show(
          context,
          pinned ? context.tr('已置顶智能体') : context.tr('已取消智能体置顶'),
        );
      }
    } catch (error) {
      if (!_closed && context.mounted) {
        AppToast.showError(
          context,
          error is GatewayApiException && error.statusCode == 404
              ? context.tr('智能体不存在')
              : context.tr('更新置顶状态失败'),
        );
      }
    } finally {
      _pending.remove(id);
      if (!_closed) notifyListeners();
    }
  }

  @override
  void dispose() {
    _closed = true;
    super.dispose();
  }
}

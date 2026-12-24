import 'package:flutter/material.dart';
import '../../models/taskbot.dart';
import '../../models/botgroup.dart';
import '../../l10n/app_text.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../settings_ui.dart';
import 'dispatch_common.dart';

class DispatchPolicyPanel extends StatelessWidget {
  const DispatchPolicyPanel({
    super.key,
    required this.policy,
    required this.load,
    required this.changed,
  });
  final TaskBotGroupDispatchPolicy policy;
  final Future<List<BotGroupModel>> Function() load;
  final ValueChanged<TaskBotGroupDispatchPolicy> changed;

  void patch(Map<String, dynamic> values) => changed(
    TaskBotGroupDispatchPolicy.fromJson({...policy.toJson(), ...values}),
  );

  Future<void> select(BuildContext context) async {
    final ids = policy.allowedGroupIds.toSet();
    final groups = load();
    var search = '';
    final saved = await showAppModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      isDismissible: false,
      enableDrag: false,
      showDragHandle: false,
      maxHeightRatio: .85,
      builder: (_) => StatefulBuilder(
        builder: (ctx, update) => DispatchForm(
          title: '免确认白名单群',
          action: '确定',
          dirty: ids.join(',') != policy.allowedGroupIds.join(','),
          submit: () async {},
          children: [
            dispatchField(
              ctx,
              '搜索协作群',
              (s) => update(() => search = s.trim().toLowerCase()),
            ),
            FutureBuilder(
              future: groups,
              builder: (context, snapshot) {
                if (snapshot.hasError) {
                  return dispatchErrorBanner(
                    ctx,
                    dispatchError(snapshot.error!),
                  );
                }
                if (!snapshot.hasData) {
                  return const Center(child: dispatchSpinner);
                }
                final items = {for (final g in snapshot.data!) g.id: g};
                final options =
                    {
                          ...ids.where((id) => !items.containsKey(id)),
                          ...items.keys,
                        }
                        .where(
                          (id) => (items[id]?.name ?? ctx.tr('不可用协作群'))
                              .toLowerCase()
                              .contains(search),
                        )
                        .toList();
                return SizedBox(
                  height: MediaQuery.sizeOf(ctx).height * .4,
                  child: ListView.builder(
                    itemCount: options.length,
                    itemBuilder: (_, i) {
                      final id = options[i], g = items[id];
                      final enabled = g?.enabled == true;
                      return CheckboxListTile(
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 10,
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                        selected: ids.contains(id),
                        selectedTileColor: ctx.appThemeTokens.primarySoft,

                        minTileHeight: 52,
                        title: Text(
                          g?.name ?? ctx.tr('不可用协作群'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        subtitle: enabled ? null : Text(ctx.tr('已停用')),
                        value: ids.contains(id),
                        onChanged:
                            !ids.contains(id) && (!enabled || ids.length >= 20)
                            ? null
                            : (v) => update(() {
                                if (v == true) {
                                  ids.add(id);
                                } else {
                                  ids.remove(id);
                                }
                              }),
                      );
                    },
                  ),
                );
              },
            ),
          ],
        ),
      ),
    );
    if (saved == true && context.mounted) {
      patch({'allowedGroupIds': ids.toList()});
    }
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(context.tr('协作群直投')),
      SettingsPanel(
        children: [
          dispatchSwitch(
            context,
            '协作群直投授权',
            policy.enabled,
            (v) => patch({'enabled': v}),
          ),
          if (policy.enabled) ...[
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(context.tr('免确认白名单群')),
              trailing: Text(
                '${context.tr('已选 N 个').replaceFirst('N', '${policy.allowedGroupIds.length}')} ›',
              ),
              onTap: () => select(context),
            ),
            if (policy.allowedGroupIds.isEmpty)
              Text(context.tr('请至少选 1 个群，否则仍需确认')),
            dispatchSwitch(
              context,
              '直投后自动回传结果',
              policy.autoCallback,
              (v) => patch({'autoCallback': v, 'wakeSourceBot': v}),
            ),
            if (policy.autoCallback)
              dispatchSwitch(
                context,
                '回传后自动唤醒继续',
                policy.wakeSourceBot,
                (v) => patch({'wakeSourceBot': v}),
              ),
          ],
        ],
      ),
    ],
  );
}

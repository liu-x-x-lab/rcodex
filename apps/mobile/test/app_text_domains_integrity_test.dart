import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/bot_memory_text.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/auth_gateway_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/botgroups_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/common_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/compact_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/memory_files_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/provider_usage_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/sessions_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/settings_appearance_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/taskbots_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/pi_model_translations.dart';
import 'package:remote_vibecoding_mobile/l10n/schedule_translations.dart';

void main() {
  const en = Locale('en');
  const zh = Locale('zh');
  const domains = [
    authGatewayEnglish,
    botgroupsEnglish,
    commonEnglish,
    memoryFilesEnglish,
    providerUsageEnglish,
    sessionsEnglish,
    settingsAppearanceEnglish,
    taskbotsEnglish,
  ];
  const ordinary = <String, String>{
    ...authGatewayEnglish,
    ...botgroupsEnglish,
    ...commonEnglish,
    ...memoryFilesEnglish,
    ...providerUsageEnglish,
    ...sessionsEnglish,
    ...settingsAppearanceEnglish,
    ...taskbotsEnglish,
  };

  test('各域非空且普通域之间没有重复键', () {
    final seen = <String>{};
    for (final domain in domains) {
      for (final key in domain.keys) {
        expect(seen.add(key), isTrue, reason: key);
      }
    }
    for (final domain in [
      ...domains,
      compactEnglish,
      piModelEnglish,
      scheduleEnglish,
    ]) {
      expect(domain, isNotEmpty);
      for (final entry in domain.entries) {
        expect(entry.key.trim(), isNotEmpty);
        expect(entry.value.trim(), isNotEmpty, reason: entry.key);
      }
    }
  });

  test('显式锁定旧词表的重叠范围，避免新增词条被静默遮蔽', () {
    final keys = ordinary.keys.toSet();
    expect(keys.intersection(piModelEnglish.keys.toSet()), {'应用', '搜索模型'});
    expect(keys.intersection(scheduleEnglish.keys.toSet()), {
      '任务',
      '任务内容',
      '任务名称',
      '保存中…',
      '全部',
      '删除任务',
      '刷新',
      '加载更多',
      '单次',
      '取消',
      '失败',
      '完成',
      '定时任务',
      '已停用',
      '已取消',
      '已启用',
      '已完成',
      '已跳过',
      '执行中',
      '执行失败',
      '搜索',
      '放弃未保存的修改？',
      '新建定时任务',
      '目标会话',
      '确认',
      '等待审批',
      '选择 Provider',
      '通知',
      '重新加载',
      '问题详情',
      '需处理',
      '需要处理',
      '高级设置',
    });
    expect(
      piModelEnglish.keys.toSet().intersection(scheduleEnglish.keys.toSet()),
      <String>{},
    );
    expect(compactEnglish.keys.toSet().difference(keys), {'允许目录'});
  });

  test('逐条核对普通和紧凑模式，中文原样返回，日程不参与紧凑回退', () {
    final standard = {...scheduleEnglish, ...piModelEnglish, ...ordinary};
    final compact = {...piModelEnglish, ...ordinary, ...compactEnglish};
    for (final key in {...standard.keys, ...compact.keys}) {
      expect(AppText.translate(key, zh), key);
      expect(AppText.translateCompact(key, zh), key);
      expect(AppText.translate(key, en), standard[key] ?? key, reason: key);
      expect(
        AppText.translateCompact(key, en),
        compact[key] ?? key,
        reason: key,
      );
    }
  });

  test('各域代表文案和动态倒计时保持精确输出', () {
    const samples = {
      'P2P 直连': 'P2P Direct',
      '协作默认模型': 'Default Collaboration Model',
      '体验与安全': 'Preferences & Safety',
      '无法读取本地文件': 'Cannot read local file',
      '删除模型服务': 'Delete Model Service',
      '插话已提交': 'Steering message submitted',
      '主题': 'Theme',
      '助手正在处理任务。': 'The assistant is working.',
      'API 协议': 'API protocol',
      '正在联网检索': 'Searching the web',
      '请 17 秒后重试': 'Retry in 17s',
      '尝试过于频繁，请 17 秒后重试': 'Too many attempts. Retry in 17s',
    };
    samples.forEach((key, value) => expect(AppText.translate(key, en), value));
    expect(AppText.translateCompact('允许目录', en), 'Roots');
    expect(AppText.translateCompact('正在联网检索', en), '正在联网检索');
  });

  test('拍板选项保留原键并跟随语言切换', () {
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
    AppText.setLocalePreset(AppLocalePreset.en);
    expect(
      BotMemoryText.botGroupConfirmOption('A', hold: true),
      'Hold to confirm option A',
    );
    expect(BotMemoryText.botGroupConfirmOption('B', hold: false), 'Confirm option B');
    AppText.setLocalePreset(AppLocalePreset.zh);
    expect(BotMemoryText.botGroupConfirmOption('A', hold: true), '长按确认方案 A');
    expect(BotMemoryText.botGroupConfirmOption('B', hold: false), '确认选择方案 B');
  });
}

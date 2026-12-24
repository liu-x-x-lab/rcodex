import 'demo_mode_config.dart';

/// 本地离线「体验演示模式」双语预置数据生成器。
///
/// 严格保证 `english == true` 时零中文字符残留，覆盖会话、审批、代码 Diff、
/// 协作群、小助手、定时任务、模型目录与用量统计。
class DemoSeedData {
  const DemoSeedData._();

  static const String devSessionId = 'demo-sess-dev';
  static const String assistantSessionId = 'demo-sess-assistant';
  static const String doneSessionId = 'demo-sess-done';
  static const String devApprovalId = 'demo-appr-1';
  static const String botGroupId = 'demo-group-release';

  static String isoOffset({
    int days = 0,
    int hours = 0,
    int minutes = 0,
  }) {
    return DateTime.utc(2026, 12, 14, 9, 0)
        .subtract(Duration(days: days, hours: hours, minutes: minutes))
        .toIso8601String();
  }

  static List<Map<String, dynamic>> buildSeedSessions({
    required bool english,
  }) {
    return [
      {
        'id': devSessionId,
        'provider': 'codex',
        'providerConfigId': 'prov-openai',
        'providerDisplayName': 'OpenAI',
        'sessionType': 'development',
        'providerSessionId': 'thread_demo_auth',
        'title': english
            ? 'Token Auth & Rate Limit Guard'
            : '优化令牌登录与防爆破限流',
        'latestPrompt': english
            ? 'Verify token verification rate-limit behavior and inspect changed files.'
            : '核对令牌登录的限流保护并检查改动文件。',
        'workspacePath': DemoModeConfig.demoWorkspacePath,
        'status': 'waiting-approval',
        'command': 'codex',
        'args': const <String>[],
        'prompt': english
            ? 'Harden token sign-in with sliding-window IP throttling and constant-time comparison.'
            : '为令牌登录补充滑动窗口限流与常量时间校验。',
        'modelLabel': 'gpt-5.4',
        'modelProvider': 'openai',
        'reasoningEffort': 'high',
        'permissionMode': 'ask',
        'createdAt': isoOffset(hours: 2),
        'lastUpdatedAt': isoOffset(minutes: 4),
        'activeTurnId': 'turn-demo-1',
        'lastCompletedTurnId': 'turn-demo-0',
        'canResume': true,
        'resumeStatus': 'resumable',
        'startedAt': isoOffset(hours: 2),
        'lastTurnStartedAt': isoOffset(minutes: 6),
      },
      {
        'id': assistantSessionId,
        'provider': 'anthropic',
        'providerConfigId': 'prov-anthropic',
        'providerDisplayName': 'Anthropic',
        'sessionType': 'assistant',
        'providerSessionId': 'thread_demo_sheet',
        'title': english
            ? 'Mobile Sheet Transitions Review'
            : '移动端底部弹窗动效与手势评审',
        'latestPrompt': english
            ? 'Compare modal bottom sheet curve options for 120Hz displays.'
            : '对比高刷屏下底部弹窗过渡曲线方案。',
        'workspacePath': '',
        'status': 'completed',
        'command': 'claude',
        'args': const <String>[],
        'prompt': english
            ? 'Compare spring vs cubic deceleration curves for nested mobile sheets.'
            : '对比嵌套底部弹窗的弹簧曲线与减速曲线体验差异。',
        'modelLabel': 'claude-sonnet-4.6',
        'modelProvider': 'anthropic',
        'createdAt': isoOffset(hours: 6),
        'lastUpdatedAt': isoOffset(hours: 5, minutes: 40),
        'lastCompletedTurnId': 'turn-demo-assistant-2',
        'canResume': true,
        'resumeStatus': 'resumable',
        'startedAt': isoOffset(hours: 6),
        'finishedAt': isoOffset(hours: 5, minutes: 40),
      },
      {
        'id': doneSessionId,
        'provider': 'codex',
        'providerConfigId': 'prov-openai',
        'providerDisplayName': 'OpenAI',
        'sessionType': 'development',
        'providerSessionId': 'thread_demo_wal',
        'title': english
            ? 'SQLite WAL Backup Checklist'
            : 'SQLite WAL 定时备份核对清单',
        'latestPrompt': english
            ? 'Summarize pre-backup checkpoint verification items.'
            : '整理备份前的 WAL checkpoint 核对清单。',
        'workspacePath': DemoModeConfig.demoWorkspacePath,
        'status': 'completed',
        'command': 'codex',
        'args': const <String>[],
        'prompt': english
            ? 'Draft an operational checklist for hot SQLite WAL snapshots.'
            : '整理一份 SQLite WAL 热备份操作核对清单。',
        'modelLabel': 'gpt-5.4-mini',
        'modelProvider': 'openai',
        'permissionMode': 'auto',
        'createdAt': isoOffset(days: 1, hours: 3),
        'lastUpdatedAt': isoOffset(days: 1, hours: 2),
        'lastCompletedTurnId': 'turn-demo-done-1',
        'canResume': true,
        'resumeStatus': 'resumable',
        'startedAt': isoOffset(days: 1, hours: 3),
        'finishedAt': isoOffset(days: 1, hours: 2),
      },
    ];
  }

  static Map<String, List<Map<String, dynamic>>> buildSeedEvents({
    required bool english,
  }) {
    return {
      devSessionId: [
        _event(
          seq: 1,
          sessionId: devSessionId,
          ts: isoOffset(hours: 2),
          type: 'session-output',
          payload: {
            'eventType': 'userMessage',
            'text': english
                ? 'Harden token sign-in with sliding-window IP throttling and constant-time comparison.'
                : '为令牌登录补充滑动窗口限流与常量时间校验。',
          },
        ),
        _event(
          seq: 2,
          sessionId: devSessionId,
          ts: isoOffset(hours: 1, minutes: 58),
          type: 'session-output',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'turnId': 'turn-demo-0',
              'item': {
                'id': 'tool-read-auth',
                'type': 'commandExecution',
                'command': 'rg -n "timingSafeEqual|rateLimit" src/auth/',
                'status': 'completed',
                'exitCode': 0,
                'aggregatedOutput': english
                    ? 'Inspected src/auth/rate-limiter.ts and src/routes/auth.ts'
                    : '已扫描 src/auth/rate-limiter.ts 与 src/routes/auth.ts',
              },
            },
          },
        ),
        _event(
          seq: 3,
          sessionId: devSessionId,
          ts: isoOffset(hours: 1, minutes: 55),
          type: 'session-output',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'turnId': 'turn-demo-0',
              'item': {
                'id': 'tool-patch-auth',
                'type': 'fileChange',
                'status': 'completed',
                'changes': [
                  {'path': 'src/auth/rate-limiter.ts', 'kind': 'add'},
                  {'path': 'src/routes/auth.ts', 'kind': 'update'},
                ],
              },
            },
          },
        ),
        _event(
          seq: 4,
          sessionId: devSessionId,
          ts: isoOffset(minutes: 6),
          type: 'session-output',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'turnId': 'turn-demo-0',
              'item': {
                'id': 'msg-demo-dev-1',
                'type': 'agentMessage',
                'phase': 'final_answer',
                'text': english
                    ? 'Added bounded IP failure throttling and constant-time token comparison across two files.\n\n```ts\nexport function verifyAccessToken(input: string, expected: string): boolean {\n  const a = sha256Digest(input.trim());\n  const b = sha256Digest(expected);\n  return timingSafeEqual(a, b);\n}\n```\n\nNext, approve running the unit tests to verify cooldown recovery.'
                    : '已完成滑动窗口限流器与常量时间令牌比对，共更新 2 个文件。\n\n```ts\nexport function verifyAccessToken(input: string, expected: string): boolean {\n  const a = sha256Digest(input.trim());\n  const b = sha256Digest(expected);\n  return timingSafeEqual(a, b);\n}\n```\n\n请先确认执行下方的单元测试命令，以验证冷却恢复边界。',
              },
            },
          },
        ),
      ],
      assistantSessionId: [
        _event(
          seq: 1,
          sessionId: assistantSessionId,
          ts: isoOffset(hours: 6),
          type: 'session-output',
          payload: {
            'eventType': 'userMessage',
            'text': english
                ? 'Compare spring vs cubic deceleration curves for nested mobile sheets.'
                : '对比嵌套底部弹窗的弹簧曲线与减速曲线体验差异。',
          },
        ),
        _event(
          seq: 2,
          sessionId: assistantSessionId,
          ts: isoOffset(hours: 5, minutes: 58),
          type: 'session-output',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'turnId': 'turn-demo-assistant-1',
              'item': {
                'id': 'msg-demo-asst-1',
                'type': 'agentMessage',
                'phase': 'final_answer',
                'text': english
                    ? '| Curve | Feel | Best For |\n| --- | --- | --- |\n| `Curves.easeOutCubic` | Crisp settle, zero overshoot | Forms & nested pickers |\n| Critically damped spring | Gesture-continuous velocity | Drag-to-dismiss sheets |\n\n- Keep dismiss duration ~180ms so back gestures never feel sticky.\n- Respect `MediaQuery.disableAnimations` for instant state transitions.'
                    : '| 曲线 | 手感特征 | 适用场景 |\n| --- | --- | --- |\n| `Curves.easeOutCubic` | 收尾干脆、无过冲 | 表单与二级选择器 |\n| 临界阻尼弹簧 | 延续松手初速度 | 拖拽关闭型面板 |\n\n- 退场时长建议控制在 180ms 内，连续返回不拖沓。\n- 若用户开启减弱动画，自动切换为零延迟直切。',
              },
            },
          },
        ),
        _event(
          seq: 3,
          sessionId: assistantSessionId,
          ts: isoOffset(hours: 5, minutes: 45),
          type: 'session-output',
          payload: {
            'eventType': 'userMessage',
            'text': english
                ? 'What backdrop scrim opacity works best across light and dark themes?'
                : '亮暗双主题下遮罩透明度多少最自然？',
          },
        ),
        _event(
          seq: 4,
          sessionId: assistantSessionId,
          ts: isoOffset(hours: 5, minutes: 40),
          type: 'session-output',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'turnId': 'turn-demo-assistant-2',
              'item': {
                'id': 'msg-demo-asst-2',
                'type': 'agentMessage',
                'phase': 'final_answer',
                'text': english
                    ? 'Use `0.32` black scrim on light surfaces and `0.56` on dark surfaces so floating capsules retain clear depth separation.'
                    : '浅色主题建议用 `0.32` 黑色遮罩，深色主题用 `0.56`，能让前景浮层保持清晰的层次对比。',
              },
            },
          },
        ),
      ],
      doneSessionId: [
        _event(
          seq: 1,
          sessionId: doneSessionId,
          ts: isoOffset(days: 1, hours: 3),
          type: 'session-output',
          payload: {
            'eventType': 'userMessage',
            'text': english
                ? 'Draft an operational checklist for hot SQLite WAL snapshots.'
                : '整理一份 SQLite WAL 热备份操作核对清单。',
          },
        ),
        _event(
          seq: 2,
          sessionId: doneSessionId,
          ts: isoOffset(days: 1, hours: 2),
          type: 'session-output',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'turnId': 'turn-demo-done-1',
              'item': {
                'id': 'msg-demo-done-1',
                'type': 'agentMessage',
                'phase': 'final_answer',
                'text': english
                    ? '- [x] Run `sqlite3 db.sqlite ".backup db.bak.sqlite"` instead of raw `cp`\n- [x] Verify `PRAGMA integrity_check;` returns `ok` on the snapshot\n- [x] Prune WAL backups older than 14 days on archive storage'
                    : '- [x] 使用 `sqlite3 db.sqlite ".backup db.bak.sqlite"` 热备份，避免直接 `cp`\n- [x] 在备份副本执行 `PRAGMA integrity_check;` 校验返回 `ok`\n- [x] 清理归档目录中超过 14 天的历史 WAL 快照',
              },
            },
          },
        ),
      ],
    };
  }

  static Map<String, dynamic> _event({
    required int seq,
    required String sessionId,
    required String ts,
    required String type,
    required Map<String, dynamic> payload,
  }) {
    return {
      'seq': seq,
      'message': {
        'type': type,
        'timestamp': ts,
        'sessionId': sessionId,
        'payload': payload,
      },
    };
  }

  static List<Map<String, dynamic>> buildSeedApprovals({
    required bool english,
  }) {
    return [
      {
        'id': devApprovalId,
        'sessionId': devSessionId,
        'status': 'pending',
        'summary': english
            ? 'Run unit tests: npm test -- auth-rate-limit'
            : '运行单元测试：npm test -- auth-rate-limit',
        'reason': english
            ? 'Verify sliding-window lockout and constant-time token checks.'
            : '验证滑动窗口限流与常量时间令牌比对逻辑。',
        'command': 'npm test -- auth-rate-limit',
        'cwd': DemoModeConfig.demoWorkspacePath,
        'createdAt': isoOffset(minutes: 4),
        'permissionMetadata': {
          'allowedDecisions': ['approved', 'rejected'],
          'permissionMode': 'ask',
        },
      },
    ];
  }

  static Map<String, dynamic> buildSeedFileChanges({
    required bool english,
  }) {
    return {
      'files': [
        {
          'path': 'src/auth/rate-limiter.ts',
          'status': 'added',
          'insertions': 18,
          'deletions': 0,
          'hasLargeDiff': false,
          'summary': english
              ? 'Added bounded IP sliding-window limiter.'
              : '新增有界 IP 滑动窗口限流器。',
          'updatedAt': isoOffset(minutes: 6),
        },
        {
          'path': 'src/routes/auth.ts',
          'status': 'modified',
          'insertions': 9,
          'deletions': 3,
          'hasLargeDiff': false,
          'summary': english
              ? 'Enforced cooldown checks on /auth/token-login.'
              : '为 /auth/token-login 接入失败限流校验。',
          'updatedAt': isoOffset(minutes: 5),
        },
      ],
      'changedFilesCount': 2,
      'insertions': 27,
      'deletions': 3,
      'hasLargeDiff': false,
      'updatedAt': isoOffset(minutes: 5),
    };
  }

  static Map<String, String> buildSeedDiffs() {
    return {
      'src/auth/rate-limiter.ts': '''--- /dev/null
+++ b/src/auth/rate-limiter.ts
@@ -0,0 +1,18 @@
+export interface RateLimitDecision {
+  allowed: boolean;
+  retryAfterSec: number;
+}
+
+export class AuthRateLimiter {
+  private readonly failures = new Map<string, number[]>();
+  private readonly maxTrackedIps = 4096;
+
+  check(ip: string, now = Date.now()): RateLimitDecision {
+    const list = (this.failures.get(ip) ?? []).filter((t) => now - t < 60_000);
+    if (list.length >= 10) {
+      const oldest = list[0]!;
+      return { allowed: false, retryAfterSec: Math.ceil((oldest + 60_000 - now) / 1000) };
+    }
+    return { allowed: true, retryAfterSec: 0 };
+  }
+}''',
      'src/routes/auth.ts': '''--- a/src/routes/auth.ts
+++ b/src/routes/auth.ts
@@ -41,9 +41,15 @@
 export async function handleTokenLogin(ip: string, rawToken: string, expected: string) {
-  if (rawToken !== expected) {
-    return { status: 401, error: 'invalid_token' };
+  const guard = limiter.check(ip);
+  if (!guard.allowed) {
+    return { status: 429, error: 'rate_limited', retryAfterSec: guard.retryAfterSec };
+  }
+  if (!verifyAccessToken(rawToken, expected)) {
+    limiter.recordFailure(ip);
+    return { status: 401, error: 'invalid_token' };
   }
+  limiter.reset(ip);
   return { status: 200, ok: true };
 }''',
    };
  }

  static List<Map<String, dynamic>> buildSeedBots({required bool english}) {
    return [
      {
        'id': 'bot-alex',
        'name': 'Alex',
        'handle': 'alex',
        'role': 'lead',
        'description': english
            ? 'Product Lead · Scoping milestones & release readiness'
            : '产品统筹 · 需求拆解与版本验收',
        'defaultProvider': 'openai',
        'defaultProviderConfigId': 'prov-openai',
        'defaultModel': 'gpt-5.4',
        'enabled': true,
        'avatar': {
          'kind': 'preset',
          'presetId': 'indigo',
          'emoji': '🧭',
        },
      },
      {
        'id': 'bot-maya',
        'name': 'Maya',
        'handle': 'maya',
        'role': 'dev',
        'description': english
            ? 'Mobile Engineer · Flutter UI, motion & offline state'
            : '客户端研发 · Flutter 体验与离线状态管理',
        'defaultProvider': 'anthropic',
        'defaultProviderConfigId': 'prov-anthropic',
        'defaultModel': 'claude-sonnet-4.6',
        'enabled': true,
        'avatar': {
          'kind': 'preset',
          'presetId': 'emerald',
          'emoji': '📱',
        },
      },
      {
        'id': 'bot-noah',
        'name': 'Noah',
        'handle': 'noah',
        'role': 'ops',
        'description': english
            ? 'Release & QA · Build checksums & stability checks'
            : '质量与发布 · 构建产物与稳定性验证',
        'defaultProvider': 'openai',
        'defaultProviderConfigId': 'prov-openai',
        'defaultModel': 'gpt-5.4-mini',
        'enabled': true,
        'avatar': {
          'kind': 'preset',
          'presetId': 'amber',
          'emoji': '🛠️',
        },
      },
    ];
  }

  static Map<String, dynamic> buildSeedBotGroup({required bool english}) {
    final bots = buildSeedBots(english: english);
    return {
      'id': botGroupId,
      'name': english ? 'Mobile Release Crew' : '移动端发版协作组',
      'description': english
          ? 'Coordinate mobile release verification and offline resilience.'
          : '协同完成移动端发版清单核对与离线稳定性验证。',
      'workspacePath': DemoModeConfig.demoWorkspacePath,
      'worktreeMode': 'isolated',
      'enabled': true,
      'members': [
        {
          'botId': 'bot-alex',
          'name': 'Alex',
          'handle': 'alex',
          'role': 'lead',
          'specialty': english ? 'Product Lead' : '产品统筹',
          'isLead': true,
          'canEditFiles': false,
          'provider': 'openai',
          'model': 'gpt-5.4',
          'avatar': bots[0]['avatar'],
        },
        {
          'botId': 'bot-maya',
          'name': 'Maya',
          'handle': 'maya',
          'role': 'dev',
          'specialty': english ? 'Mobile Engineer' : '客户端研发',
          'isLead': false,
          'canEditFiles': true,
          'provider': 'anthropic',
          'model': 'claude-sonnet-4.6',
          'avatar': bots[1]['avatar'],
        },
        {
          'botId': 'bot-noah',
          'name': 'Noah',
          'handle': 'noah',
          'role': 'ops',
          'specialty': english ? 'Release & QA' : '质量与发布',
          'isLead': false,
          'canEditFiles': false,
          'provider': 'openai',
          'model': 'gpt-5.4-mini',
          'avatar': bots[2]['avatar'],
        },
      ],
      'orchestration': {
        'mode': 'autonomous',
        'maxHandoffSteps': 6,
        'autoRoute': true,
      },
      'stats': {
        'messageCount': 4,
        'lastMessageAt': isoOffset(minutes: 15),
      },
      'createdAt': isoOffset(days: 1),
    };
  }

  static List<Map<String, dynamic>> buildSeedBotGroupMessages({
    required bool english,
  }) {
    final bots = buildSeedBots(english: english);
    return [
      {
        'seq': 1,
        'id': 'bg-msg-1',
        'groupId': botGroupId,
        'senderType': 'user',
        'senderName': english ? 'You' : '我',
        'kind': 'chat',
        'content': english
            ? 'Let\'s prepare v2.1 mobile release notes and verify offline resilience.'
            : '准备一下 v2.1 移动端发版清单，重点核对弱网和离线体验。',
        'createdAt': isoOffset(minutes: 30),
      },
      {
        'seq': 2,
        'id': 'bg-msg-2',
        'groupId': botGroupId,
        'senderType': 'bot',
        'senderBotId': 'bot-alex',
        'senderName': english ? 'Alex · Product Lead' : 'Alex · 产品统筹',
        'senderRole': 'lead',
        'senderModel': 'gpt-5.4',
        'senderAvatar': bots[0]['avatar'],
        'kind': 'chat',
        'mentions': ['maya', 'noah'],
        'content': english
            ? 'Scoped the checklist. @maya please verify token login & sheet transitions; @noah please run the release build check.'
            : '已拆解清单。@maya 请核对令牌登录与弹窗过渡；@noah 请跟进构建与安装校验。',
        'createdAt': isoOffset(minutes: 25),
      },
      {
        'seq': 3,
        'id': 'bg-msg-3',
        'groupId': botGroupId,
        'senderType': 'bot',
        'senderBotId': 'bot-maya',
        'senderName': english ? 'Maya · Mobile Engineer' : 'Maya · 客户端研发',
        'senderRole': 'dev',
        'senderModel': 'claude-sonnet-4.6',
        'senderAvatar': bots[1]['avatar'],
        'kind': 'chat',
        'content': english
            ? 'Verified token login flow, dark/light contrast, and 320px compact layout. All widget tests pass.'
            : '已验证令牌登录流、亮暗对比度与 320px 窄屏适配，Widget 单测全部通过。',
        'createdAt': isoOffset(minutes: 20),
      },
      {
        'seq': 4,
        'id': 'bg-msg-4',
        'groupId': botGroupId,
        'senderType': 'bot',
        'senderBotId': 'bot-noah',
        'senderName': english ? 'Noah · Release & QA' : 'Noah · 质量与发布',
        'senderRole': 'ops',
        'senderModel': 'gpt-5.4-mini',
        'senderAvatar': bots[2]['avatar'],
        'kind': 'chat',
        'content': english
            ? 'Build checksums and changelog are uploaded to group files: `release-checklist.md`.'
            : '构建校验与更新说明已归档到群文件：`release-checklist.md`。',
        'createdAt': isoOffset(minutes: 15),
      },
    ];
  }

  static String buildReleaseChecklistMarkdown({required bool english}) {
    if (english) {
      return '''# v2.1 Mobile Release Checklist

- [x] Verify Token-first sign-in & link paste extraction
- [x] Validate light/dark contrast & 320px narrow screen layout
- [x] Confirm offline Demo Mode isolates storage with zero network calls
- [x] Check streaming markdown, diff viewer, and approval resolution
''';
    }
    return '''# v2.1 移动端发版核对清单

- [x] 验证访问令牌直登与智能链接提取
- [x] 核对亮暗双主题对比度与 320px 窄屏适配
- [x] 确认离线演示模式严格隔离存储与网络请求
- [x] 校验流式排版、Diff 查看与审批决策闭环
''';
  }

  static List<Map<String, dynamic>> buildSeedSchedules({
    required bool english,
  }) {
    return [
      {
        'id': 'sched-daily-digest',
        'version': 1,
        'name': english ? 'Morning PR & CI Digest' : '工作日晨间 PR 与单测巡检',
        'prompt': english
            ? 'Summarize merged PRs, failing checks, and open approvals from the past 24 hours.'
            : '汇总过去 24 小时已合入 PR、单测结果与待处理审批事项。',
        'status': 'active',
        'executionMode': 'assistant',
        'targetBotName': 'Alex',
        'nextRunAt': DateTime.utc(2026, 12, 15, 1, 0).toIso8601String(),
        'lastRunAt': isoOffset(hours: 1),
        'lastRunStatus': 'succeeded',
        'trigger': {
          'kind': 'cron',
          'expression': '0 9 * * 1-5',
          'timezone': 'Asia/Shanghai',
          'label': english ? 'Weekdays 09:00' : '工作日 09:00',
        },
      },
      {
        'id': 'sched-weekly-audit',
        'version': 1,
        'name': english ? 'Weekly Dependency Audit' : '每周依赖安全审计',
        'prompt': english
            ? 'Scan workspace dependencies for outdated packages and security advisories.'
            : '检查工作区依赖包过期版本与潜在安全公告。',
        'status': 'paused',
        'executionMode': 'development',
        'targetBotName': 'Noah',
        'lastRunAt': isoOffset(days: 6),
        'lastRunStatus': 'succeeded',
        'trigger': {
          'kind': 'cron',
          'expression': '0 10 * * 1',
          'timezone': 'Asia/Shanghai',
          'label': english ? 'Mon 10:00' : '每周一 10:00',
        },
      },
    ];
  }

  static List<Map<String, dynamic>> buildSeedProviders({
    required bool english,
  }) {
    return [
      {
        'id': 'prov-openai',
        'type': 'codex',
        'sessionProvider': 'codex',
        'displayName': 'OpenAI',
        'enabled': true,
        'requiresApiKey': false,
        'hasApiKey': true,
        'models': const ['gpt-5.4', 'gpt-5.4-mini'],
        'defaultModel': 'gpt-5.4',
        'modelsSource': 'catalog',
        'order': 0,
        'capabilities': {
          'sessionTypes': ['development', 'assistant'],
          'actions': {
            'continue': true,
            'interrupt': true,
            'steer': true,
            'fork': true,
            'rebuild': true,
            'updateRuntimeConfig': true,
          },
          'runtimeConfig': {
            'model': true,
            'reasoningEffort': true,
            'serviceTier': true,
            'permissionModes': ['ask', 'auto', 'full'],
          },
          'features': {
            'memory': true,
            'agentPresets': false,
            'contextUsage': true,
            'accountUsage': true,
            'extensions': true,
            'extensionAccess': 'manage',
            'externalSessionImport': true,
            'diagnostics': true,
          },
        },
      },
      {
        'id': 'prov-anthropic',
        'type': 'claude-code',
        'sessionProvider': 'claude-code',
        'displayName': 'Anthropic',
        'enabled': true,
        'requiresApiKey': false,
        'hasApiKey': true,
        'models': const ['claude-sonnet-4.6', 'claude-opus-4.6'],
        'defaultModel': 'claude-sonnet-4.6',
        'modelsSource': 'catalog',
        'order': 1,
        'capabilities': {
          'sessionTypes': ['development', 'assistant'],
          'actions': {
            'continue': true,
            'interrupt': true,
            'steer': true,
            'fork': false,
            'rebuild': true,
            'updateRuntimeConfig': true,
          },
          'runtimeConfig': {
            'model': true,
            'reasoningEffort': false,
            'serviceTier': false,
            'permissionModes': const <String>[],
          },
          'features': {
            'memory': false,
            'agentPresets': false,
            'contextUsage': true,
            'accountUsage': false,
            'extensions': true,
            'extensionAccess': 'isolated',
            'externalSessionImport': true,
            'diagnostics': true,
          },
        },
      },
    ];
  }

  static Map<String, dynamic> buildSeedModels({required bool english}) {
    final providers = buildSeedProviders(english: english);
    return {
      'providers': [
        {
          'provider': 'codex',
          'providerConfigId': 'prov-openai',
          'providerType': 'codex',
          'label': 'OpenAI',
          'enabled': true,
          'defaultModel': 'gpt-5.4',
          'defaultModelSource': 'catalog',
          'models': [
            {
              'id': 'gpt-5.4',
              'label': 'GPT-5.4',
              'supportedReasoningEfforts': const ['low', 'medium', 'high'],
              'defaultReasoningEffort': 'medium',
            },
            {
              'id': 'gpt-5.4-mini',
              'label': 'GPT-5.4 Mini',
              'supportedReasoningEfforts': const ['low', 'medium'],
              'defaultReasoningEffort': 'low',
            },
          ],
          'capabilities': providers[0]['capabilities'],
        },
        {
          'provider': 'claude-code',
          'providerConfigId': 'prov-anthropic',
          'providerType': 'claude-code',
          'label': 'Anthropic',
          'enabled': true,
          'defaultModel': 'claude-sonnet-4.6',
          'defaultModelSource': 'catalog',
          'models': [
            {'id': 'claude-sonnet-4.6', 'label': 'Claude Sonnet 4.6'},
            {'id': 'claude-opus-4.6', 'label': 'Claude Opus 4.6'},
          ],
          'capabilities': providers[1]['capabilities'],
        },
      ],
    };
  }

  static Map<String, dynamic> buildUsageSummary({
    String? selectedDate,
    required String period,
    required bool english,
  }) {
    final now = DateTime.now();
    final todayDate = DateTime.utc(now.year, now.month, now.day);
    final day = selectedDate != null ? DateTime.parse('${selectedDate}T00:00Z') :
        period == 'yesterday' ? todayDate.subtract(const Duration(days:1)) : todayDate;
    final hourly = const ['date','today','yesterday'].contains(period);
    final count = switch(period) {
      'this_week' => todayDate.weekday,
      'this_month' => todayDate.day,
      '30d' => 30,
      'all' => 12,
      _ => hourly ? (day == todayDate ? now.hour + 1 : 24) : 7,
    };
    final total = switch(period) {
      '30d' => 4120000, 'all' => 4860000, '7d' => 1420000,
      _ => hourly ? (day == todayDate ? 215000 : 160000 + day.day * 2000) : count * 215000,
    };
    final sessionsCount = hourly ? 5 : (total / 50000).ceil();
    final dailyDays = List<Map<String, dynamic>>.generate(84, (index) {
      final dt = todayDate.subtract(Duration(days: 83 - index));
      final dateStr =
          '${dt.year.toString().padLeft(4, '0')}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
      final recentBoost = index >= 72 ? 2 : 1;
      final inactive = index < 60 && index % 5 == 0;
      final tokens = inactive
          ? 0
          : ((index * 19 + 45) % 140 + 25) * 1000 * recentBoost;
      final sessions = inactive ? 0 : ((index % 6) + 1) * recentBoost;
      return {
        'date': dateStr,
        'tokens': tokens,
        'sessionCount': sessions,
      };
    });
    final rhythmWeights = <int>[
      22, 14, 8, 4, 3, 4, 6, 12,
      26, 44, 62, 58, 36, 48, 66, 72,
      64, 52, 46, 68, 84, 92, 100, 62,
    ];
    final rhythmTotalWeight = rhythmWeights.reduce((a, b) => a + b);
    final hourlyBuckets = List<Map<String, dynamic>>.generate(24, (hour) {
      final weight = rhythmWeights[hour];
      final bucketTokens = (total * weight / rhythmTotalWeight).round();
      final share = (weight * 100 / rhythmTotalWeight);
      return {
        'hour': hour,
        'tokens': bucketTokens,
        'sharePercent': double.parse(share.toStringAsFixed(1)),
      };
    });
    // 按累计权重取整，保证模拟趋势各桶和与当前汇总一致。
    final weights = List.generate(count,(i)=> hourly ? rhythmWeights[i] : 4 + i % 5);
    final sum = weights.reduce((a,b)=>a+b);
    var cumulative = 0;
    final trendList = List.generate(count,(i){
      final dt = hourly ? DateTime.utc(day.year,day.month,day.day,i)
          : period=='all' ? DateTime.utc(day.year,day.month-count+i+1)
          : day.subtract(Duration(days:count-i-1));
      final key = hourly ? dt.toIso8601String() : dt.toIso8601String().substring(0,period=='all'?7:10);
      final before = (total*cumulative/sum).round();
      cumulative += weights[i];
      final val = (total*cumulative/sum).round()-before;
      return {
        'key':key,'label':hourly ? '$i:00' : period=='all'? key : '${dt.month}/${dt.day}',
        'tokens':val,'inputTokens':(val*0.48).round(),'cachedInputTokens':(val*0.32).round(),
        'outputTokens':(val*0.16).round(),'reasoningOutputTokens':(val*0.04).round(),
      };
    });

    return {
      'period':period,
      'selectedDate': ?selectedDate,
      'generatedAt': isoOffset(),
      'totalTokens': total,
      'comparisonPercent': 14.5,
      'breakdownAvailable': true,
      'breakdown': {
        'totalTokens': total,
        'inputTokens': (total * 0.48).round(),
        'cachedInputTokens': (total * 0.32).round(),
        'outputTokens': (total * 0.16).round(),
        'reasoningOutputTokens': (total * 0.04).round(),
      },
      'estimatedCost': {
        'currency': 'USD',
        'amount': double.parse((total / 1000000 * 2.85).toStringAsFixed(2)),
        'cacheSavedAmount': double.parse((total / 1000000 * 0.92).toStringAsFixed(2)),
        'pricingSource': 'builtin',
        'matchedTokenPercent': 96.0,
      },
      'metrics': {
        'activeSessions': sessionsCount,
        'averageTokensPerSession': (total / sessionsCount).round(),
        'medianTokensPerSession': (total / sessionsCount * 0.82).round(),
        'peakLabel': '22:00',
        'peakTokens': (total * 0.24).round(),
        'effectiveTokens': (total * 0.68).round(),
        'cacheHitRate': 32.0,
        'outputRate': 16.0,
        'topThreeRate': 58.0,
      },
      'dailyActivity': {
        'windowDays': 84,
        'days': dailyDays,
        'currentStreak': 12,
        'longestStreak': 19,
        'activeDays': dailyDays.where((d) => (d['tokens'] as int) > 0).length,
        'peakDay': {
          'date': dailyDays.last['date'],
          'tokens': 328000,
        },
      },
      'hourlyRhythm': {
        'buckets': hourlyBuckets,
        'peakHour': hourlyBuckets[22],
      },
      'providerBreakdown': [
        {
          'id': 'claude',
          'label': 'Claude',
          'sessionCount': (sessionsCount * 0.55).round(),
          'tokens': (total * 0.56).round(),
          'sharePercent': 56.0,
          'estimatedCostUsd': double.parse((total / 1000000 * 1.60).toStringAsFixed(2)),
        },
        {
          'id': 'codex',
          'label': 'Codex',
          'sessionCount': (sessionsCount * 0.30).round(),
          'tokens': (total * 0.29).round(),
          'sharePercent': 29.0,
          'estimatedCostUsd': double.parse((total / 1000000 * 0.84).toStringAsFixed(2)),
        },
        {
          'id': 'antigravity',
          'label': 'Antigravity',
          'sessionCount': (sessionsCount * 0.15).round(),
          'tokens': (total * 0.15).round(),
          'sharePercent': 15.0,
          'estimatedCostUsd': double.parse((total / 1000000 * 0.41).toStringAsFixed(2)),
        },
      ],
      'sourceBreakdown': [
        {
          'id': 'botgroup',
          'label': english ? 'Groups' : '协作群',
          'sessionCount': (sessionsCount * 0.50).round(),
          'tokens': (total * 0.54).round(),
          'sharePercent': 54.0,
        },
        {
          'id': 'taskbot',
          'label': english ? 'Agents' : '智能体',
          'sessionCount': (sessionsCount * 0.28).round(),
          'tokens': (total * 0.26).round(),
          'sharePercent': 26.0,
        },
        {
          'id': 'session',
          'label': english ? 'Sessions' : '普通会话',
          'sessionCount': (sessionsCount * 0.22).round(),
          'tokens': (total * 0.20).round(),
          'sharePercent': 20.0,
        },
      ],
      'trend': trendList,
      'topSessions': [
        {
          'sessionId': devSessionId,
          'title': english
              ? 'Token Auth & Rate Limit Guard'
              : '优化令牌登录与防爆破限流',
          'workspacePath': DemoModeConfig.demoWorkspacePath,
          'tokens': 524000,
        },
        {
          'sessionId': assistantSessionId,
          'title': english
              ? 'Mobile Sheet Transitions Review'
              : '移动端底部弹窗动效与手势评审',
          'workspacePath': '',
          'tokens': 312000,
        },
      ],
      'rankings': {
        'sessions': [
          {
            'id': devSessionId,
            'label': english
                ? 'Token Auth & Rate Limit Guard'
                : '优化令牌登录与防爆破限流',
            'sublabel': DemoModeConfig.demoWorkspacePath,
            'count': 12,
            'tokens': 524000,
            'sessionId': devSessionId,
            'estimatedCostUsd': 1.48,
          },
          {
            'id': assistantSessionId,
            'label': english
                ? 'Mobile Sheet Transitions Review'
                : '移动端底部弹窗动效与手势评审',
            'sublabel': english ? 'Assistant' : '日常助手',
            'count': 8,
            'tokens': 312000,
            'sessionId': assistantSessionId,
            'estimatedCostUsd': 0.88,
          },
        ],
        'workspaces': [
          {
            'id': DemoModeConfig.demoWorkspacePath,
            'label': 'rcodex-demo',
            'sublabel': DemoModeConfig.demoWorkspacePath,
            'count': 24,
            'tokens': (total * 0.72).round(),
            'estimatedCostUsd': double.parse((total * 0.72 / 1000000 * 2.85).toStringAsFixed(2)),
          },
        ],
        'models': [
          {
            'id': 'gpt-5.4',
            'label': 'gpt-5.4',
            'sublabel': 'OpenAI',
            'count': 22,
            'tokens': (total * 0.62).round(),
            'estimatedCostUsd': double.parse((total * 0.62 / 1000000 * 2.85).toStringAsFixed(2)),
          },
          {
            'id': 'claude-sonnet-4.6',
            'label': 'claude-sonnet-4.6',
            'sublabel': 'Anthropic',
            'count': 16,
            'tokens': (total * 0.38).round(),
            'estimatedCostUsd': double.parse((total * 0.38 / 1000000 * 2.85).toStringAsFixed(2)),
          },
        ],
      },
      'sessionRankings': [
        {
          'id': devSessionId,
          'label': english
              ? 'Token Auth & Rate Limit Guard'
              : '优化令牌登录与防爆破限流',
          'sublabel': DemoModeConfig.demoWorkspacePath,
          'count': 12,
          'tokens': 524000,
          'sessionId': devSessionId,
        },
        {
          'id': assistantSessionId,
          'label': english
              ? 'Mobile Sheet Transitions Review'
              : '移动端底部弹窗动效与手势评审',
          'sublabel': english ? 'Assistant' : '日常助手',
          'count': 8,
          'tokens': 312000,
          'sessionId': assistantSessionId,
        },
      ],
      'workspaceRankings': [
        {
          'id': DemoModeConfig.demoWorkspacePath,
          'label': 'rcodex-demo',
          'sublabel': DemoModeConfig.demoWorkspacePath,
          'count': 24,
          'tokens': (total * 0.72).round(),
        },
      ],
      'modelRankings': [
        {
          'id': 'gpt-5.4',
          'label': 'gpt-5.4',
          'sublabel': 'OpenAI',
          'count': 22,
          'tokens': (total * 0.62).round(),
        },
        {
          'id': 'claude-sonnet-4.6',
          'label': 'claude-sonnet-4.6',
          'sublabel': 'Anthropic',
          'count': 16,
          'tokens': (total * 0.38).round(),
        },
      ],
    };
  }

  static Map<String, dynamic> buildQuotaSummary({required bool english}) {
    return {
      'fetchedAt': isoOffset(),
      'items': [
        {
          'providerId': 'prov-openai',
          'providerName': 'OpenAI',
          'providerType': 'codex',
          'kind': 'rate-limits',
          'accountId': 'default',
          'accountLabel': english ? 'Primary' : '主账号',
          'isActive': true,
          'loggedIn': true,
          'checkedAt': isoOffset(),
          'snapshot': {
            'planType': 'Pro',
            'resetCreditsAvailable': 2,
            'windows': [
              {
                'id': '5h',
                'period': 'primary',
                'usedPercent': 24,
                'windowDurationMins': 300,
                'resetsAt': DateTime.utc(2026, 12, 14, 12, 0).toIso8601String(),
              },
              {
                'id': 'weekly',
                'period': 'secondary',
                'usedPercent': 14,
                'windowDurationMins': 10080,
                'resetsAt': DateTime.utc(2026, 12, 20, 0, 0).toIso8601String(),
              },
            ],
          },
        },
        {
          'providerId': 'prov-anthropic',
          'providerName': 'Anthropic',
          'providerType': 'claude-code',
          'kind': 'balance',
          'loggedIn': true,
          'checkedAt': isoOffset(),
          'snapshot': {
            'unit': 'USD',
            'unitSymbol': '\$',
            'limit': 100,
            'used': 28.4,
            'remaining': 71.6,
          },
        },
      ],
    };
  }

  static Map<String, dynamic> buildDiagnostics({required bool english}) {
    final providers = buildSeedProviders(english: english);
    return {
      'gatewayName': english ? 'Demo Workspace' : '演示空间',
      'gatewayVersion': '2.1.0',
      'timestamp': isoOffset(),
      'updateSourceUrl': '',
      'allowedFilesystemRoots': [DemoModeConfig.demoWorkspacePath],
      'sessionCount': 3,
      'runningCount': 0,
      'pendingApprovalCount': 1,
      'sessionRuntime': {
        'turnLock': {'lockedCount': 0, 'lockedSessionIds': const <String>[]},
      },
      'agentProviders': {
        'items': providers
            .map(
              (p) => {
                'providerConfigId': p['id'],
                'type': p['type'],
                'sessionProvider': p['sessionProvider'],
                'displayName': p['displayName'],
                'enabled': true,
                'configured': true,
                'status': 'ready',
                'capabilities': p['capabilities'],
              },
            )
            .toList(growable: false),
      },
    };
  }

  static String generateAssistantReply({
    required String prompt,
    required bool english,
  }) {
    final lower = prompt.toLowerCase();
    if (lower.contains('test') ||
        lower.contains('测试') ||
        lower.contains('diff') ||
        lower.contains('code')) {
      return english
          ? 'Reviewed recent diffs and ran targeted checks:\n\n```bash\n\$ flutter test test/demo_mode_test.dart\nAll tests passed.\n```\n\nNo regressions found in session routing or approval handling.'
          : '已核对相关代码改动并运行定向检查：\n\n```bash\n\$ flutter test test/demo_mode_test.dart\nAll tests passed.\n```\n\n会话流与审批状态机均通过验证，无异常回归。';
    }
    if (lower.contains('plan') ||
        lower.contains('方案') ||
        lower.contains('design') ||
        lower.contains('架构')) {
      return english
          ? 'Proposed execution plan:\n\n1. Isolate offline routing at the HTTP & socket transport boundary.\n2. Preload bilingual engineering sessions, diffs, and approval items.\n3. Keep state strictly in memory so real Gateway configs stay untouched.'
          : '建议按以下三步推进：\n\n1. 在 HTTP 与 WebSocket 传输底层统一拦截本地演示地址。\n2. 预置双语开发会话、代码 Diff 与可交互审批卡片。\n3. 状态仅存内存、零写入本地配置，退出即净回真网关。';
    }
    return english
        ? 'Got it — I\'ve reviewed "$prompt" and prepared next steps:\n\n- Checked current workspace context (`${DemoModeConfig.demoWorkspacePath}`)\n- Verified local runtime capabilities remain healthy\n- Ready whenever you want to dive into code or approvals'
        : '收到，已结合你的说明“$prompt”整理了下一步建议：\n\n- 已关联演示工作区（`${DemoModeConfig.demoWorkspacePath}`）\n- 确认可用模型与运行态均处于就绪状态\n- 如需进一步查文件 Diff 或发起审批，可随时继续提问';
  }
}

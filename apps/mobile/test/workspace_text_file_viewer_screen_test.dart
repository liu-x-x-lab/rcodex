import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_text_file_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/code_document_view.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';

import 'support/code_reader_test_support.dart';

void main() {
  test('isMarkdownFilePath 去除 anchor/query/line 后忽略大小写匹配 .md/.markdown', () {
    expect(stripFilePathSuffix('docs/spec.md#section'), 'docs/spec.md');
    expect(stripFilePathSuffix('docs/spec.md?raw=1'), 'docs/spec.md');
    expect(stripFilePathSuffix('docs/spec.md:12:4'), 'docs/spec.md');

    expect(isMarkdownFilePath('README.md'), isTrue);
    expect(isMarkdownFilePath('docs/GUIDE.MD'), isTrue);
    expect(isMarkdownFilePath('notes/plan.Markdown#L12'), isTrue);
    expect(isMarkdownFilePath('/workspace/prd.md?v=1'), isTrue);
    expect(isMarkdownFilePath('docs/notes.md:18'), isTrue);

    expect(isMarkdownFilePath('index.html'), isFalse);
    expect(isMarkdownFilePath('lib/main.dart'), isFalse);
    expect(isMarkdownFilePath('md.txt'), isFalse);
  });

  test('isWithinMarkdownPreviewBudget 正确校验 512KB 上限', () {
    expect(isWithinMarkdownPreviewBudget(''), isTrue);
    expect(isWithinMarkdownPreviewBudget('# hello'), isTrue);
    expect(isWithinMarkdownPreviewBudget('a' * (512 * 1024)), isTrue);
    expect(isWithinMarkdownPreviewBudget('a' * (512 * 1024 + 1)), isFalse);
    // 中文每字符 3 字节，200K 字符 = 600 KB > 512 KB。
    expect(isWithinMarkdownPreviewBudget('中' * 200000), isFalse);
  });

  testWidgets('Markdown 文件默认展示渲染预览并保留首行 H1，支持源码与预览一键切换', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: WorkspaceTextFileViewerScreen(
          document: RemoteDocumentModel(
            title: 'cross-group-prd.md',
            markdown: '# 跨群调度方案\n\n## 核心目标\n\n- 精准路由任务',
            sourceUrl: 'botgroup://product-design-studio/deliverables/cross-group-prd.md',
          ),
          path: 'deliverables/cross-group-prd.md',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('cross-group-prd.md'), findsOneWidget);
    expect(find.byType(MarkdownMessageContent), findsOneWidget);
    expect(find.byType(SelectionArea), findsOneWidget);
    expect(find.byType(CodeDocumentView), findsNothing);
    // 完整保留首行 H1 正文，且不显示原始 # 标记。
    expect(find.text('跨群调度方案'), findsOneWidget);
    expect(find.textContaining('精准路由任务'), findsOneWidget);
    final sourceToggle = find.byTooltip('源码');
    expect(sourceToggle, findsOneWidget);
    expect(tester.getSize(sourceToggle).width, greaterThanOrEqualTo(44));
    expect(tester.getSize(sourceToggle).height, greaterThanOrEqualTo(44));

    await tester.tap(sourceToggle);
    await settleCodeReader(tester);

    expect(find.byType(CodeDocumentView), findsOneWidget);
    expect(find.byType(MarkdownMessageContent), findsNothing);
    expect(find.textContaining('# 跨群调度方案'), findsOneWidget);
    expect(find.byTooltip('预览'), findsOneWidget);

    await tester.tap(find.byTooltip('预览'));
    await tester.pumpAndSettle();

    expect(find.byType(MarkdownMessageContent), findsOneWidget);
    expect(find.byType(CodeDocumentView), findsNothing);
  });

  testWidgets('Markdown 预览支持暗黑主题渲染', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        home: const WorkspaceTextFileViewerScreen(
          document: RemoteDocumentModel(
            title: 'dark.markdown',
            markdown: '# 暗黑主题测试\n\n正文内容可读。',
            sourceUrl: 'workspace://dark.markdown',
          ),
          path: 'docs/dark.markdown',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(MarkdownMessageContent), findsOneWidget);
    expect(find.text('暗黑主题测试'), findsOneWidget);
    expect(find.text('正文内容可读。'), findsOneWidget);
  });

  testWidgets('空 Markdown 文件展示简洁空态并支持切换源码', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: WorkspaceTextFileViewerScreen(
          document: RemoteDocumentModel(
            title: 'empty.md',
            markdown: '   \n  ',
            sourceUrl: 'workspace://empty.md',
          ),
          path: 'docs/empty.md',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('暂无内容'), findsOneWidget);
    expect(find.byType(MarkdownMessageContent), findsNothing);
    expect(find.byTooltip('源码'), findsOneWidget);

    await tester.tap(find.byTooltip('源码'));
    await settleCodeReader(tester);
    expect(find.byType(CodeDocumentView), findsOneWidget);
  });

  testWidgets('超过 512KB 的超大 Markdown 自动降级为源码视图并阻止重解析卡顿', (
    tester,
  ) async {
    final largeMarkdown = '# 超大文档\n${'a' * (512 * 1024 + 64)}';
    var downloaded = false;

    await tester.pumpWidget(
      MaterialApp(
        home: WorkspaceTextFileViewerScreen(
          document: RemoteDocumentModel(
            title: 'huge.md',
            markdown: largeMarkdown,
            sourceUrl: 'workspace://huge.md',
          ),
          path: 'docs/huge.md',
          onDownload: (_) async {
            downloaded = true;
          },
        ),
      ),
    );
    await settleCodeReader(tester);

    expect(find.byType(CodeDocumentView), findsOneWidget);
    expect(find.byType(MarkdownMessageContent), findsNothing);
    expect(find.byTooltip('预览'), findsOneWidget);

    // 主动尝试切到预览时给出上限提示，不触发超大 AST 渲染。
    await tester.tap(find.byTooltip('预览'));
    await tester.pumpAndSettle();
    expect(find.byType(MarkdownMessageContent), findsNothing);
    expect(
      find.text('该 Markdown 文件超过 512 KB 预览上限，已自动切换为源码视图。'),
      findsOneWidget,
    );

    await tester.tap(find.widgetWithText(FilledButton, '下载'));
    await tester.pumpAndSettle();
    expect(downloaded, isTrue);

    await tester.tap(find.widgetWithText(OutlinedButton, '源码'));
    await settleCodeReader(tester);
    expect(find.byType(CodeDocumentView), findsOneWidget);
  });

  testWidgets('普通代码文件保持源码视图且不显示 Markdown 切换按钮', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: WorkspaceTextFileViewerScreen(
          document: RemoteDocumentModel(
            title: 'main.dart',
            markdown: 'void main() {}',
            sourceUrl: 'workspace://lib/main.dart',
          ),
          path: 'lib/main.dart',
        ),
      ),
    );
    await settleCodeReader(tester);

    expect(find.byType(CodeDocumentView), findsOneWidget);
    expect(find.byType(MarkdownMessageContent), findsNothing);
    expect(find.byTooltip('源码'), findsNothing);
    expect(find.byTooltip('预览'), findsNothing);
  });
}

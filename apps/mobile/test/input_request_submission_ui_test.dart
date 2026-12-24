import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/services/input_request_interaction_controller.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/input_request_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/input_request_card.dart';
import 'support/settings_review.dart';

InputRequestModel request({String status = 'pending'}) =>
    InputRequestModel.fromJson({
      'id': 'single',
      'sessionId': 's',
      'status': status,
      'revision': status == 'pending' ? 0 : 1,
      'transport': 'async-message',
      'questions': [
        {
          'id': 'q1',
          'isOther': true,
          'question': '你希望先完成哪一项？',
          'options': [
            {'label': '先完成主要功能'},
            {'label': '先优化交互体验'},
          ],
        },
      ],
    });

void main() {
  setUpAll(loadSettingsReviewFonts);
  for (final status in ['submitted', 'sending']) {
    testWidgets('单题暂不回答提交$status后自动关闭且连点只发送一次', (tester) async {
      final controller = InputRequestInteractionController();
      addTearDown(controller.dispose);
      final response = Completer<InputRequestModel>();
      final calls = <InputAnswerSubmission>[];
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showAppModalBottomSheet<void>(
                  context: context,
                  isScrollControlled: true,
                  builder: (_) => InputRequestBottomSheet(
                    request: request(),
                    controller: controller,
                    onSubmit: (r, data) {
                      calls.add(data);
                      return response.future;
                    },
                  ),
                ),
                child: const Text('打开问题'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开问题'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('暂不回答'));
      await tester.pump();
      await tester.tap(find.text('提交回答'));
      await tester.tap(find.text('提交回答'));
      await tester.pump();
      expect(calls, hasLength(1));
      expect(calls.single.answers, isEmpty);
      expect(calls.single.skippedQuestionIds, ['q1']);
      expect(find.byType(InputRequestBottomSheet), findsOneWidget);
      response.complete(request(status: status));
      await tester.pumpAndSettle();
      expect(find.byType(InputRequestBottomSheet), findsNothing);
      expect(find.text('打开问题'), findsOneWidget);
      expect(controller.current(request()).status, status);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('手动关闭后迟到的成功回包不关闭后来打开的页面', (tester) async {
    final controller = InputRequestInteractionController();
    addTearDown(controller.dispose);
    final response = Completer<InputRequestModel>();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                TextButton(
                  onPressed: () => showAppModalBottomSheet<void>(
                    context: context,
                    isScrollControlled: true,
                    builder: (_) => InputRequestBottomSheet(
                      request: request(),
                      controller: controller,
                      onSubmit: (_, _) => response.future,
                    ),
                  ),
                  child: const Text('打开问题'),
                ),
                TextButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const Scaffold(body: Text('另一页面')),
                    ),
                  ),
                  child: const Text('打开另一页'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开问题'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('暂不回答'));
    await tester.pump();
    await tester.tap(find.text('提交回答'));
    await tester.pump();
    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('打开另一页'));
    await tester.pumpAndSettle();
    response.complete(request(status: 'submitted'));
    await tester.pumpAndSettle();
    expect(find.text('另一页面'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('切换到自由输入只提交最终答案', (tester) async {
    final controller = InputRequestInteractionController();
    addTearDown(controller.dispose);
    final calls = <InputAnswerSubmission>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showAppModalBottomSheet<void>(
                context: context,
                isScrollControlled: true,
                builder: (_) => InputRequestBottomSheet(
                  request: request(),
                  controller: controller,
                  onSubmit: (r, data) async {
                    calls.add(data);
                    return request(status: 'submitted');
                  },
                ),
              ),
              child: const Text('打开问题'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开问题'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('先完成主要功能'));
    await tester.pump();
    await tester.tap(find.text('自己填写'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '先核对需求');
    await tester.pump();
    await tester.tap(find.text('提交回答'));
    await tester.pumpAndSettle();
    expect(calls.single.answers, {
      'q1': ['先核对需求'],
    });
  });

  for (final width in [320.0, 390.0]) {
    testWidgets('紧凑问题卡${width.toInt()}dp保留点击区与可读状态', (tester) async {
      tester.view.physicalSize = Size(width, 720);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = InputRequestInteractionController();
      addTearDown(controller.dispose);
      final reviewKey = GlobalKey();
      InputRequestModel? opened;
      await tester.pumpWidget(
        MaterialApp(
          theme: width == 320
              ? AppThemeFactory.professionalLight()
              : AppThemeFactory.developerDark(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(width == 320 ? 2 : 1)),
            child: child!,
          ),
          home: Scaffold(
            body: RepaintBoundary(
              key: reviewKey,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: InputRequestScope(
                  controller: controller,
                  onOpen: (r) => opened = r,
                  child: Align(
                    alignment: Alignment.topCenter,
                    child: InputRequestCard(request: request()),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final cardBox = tester.renderObject<RenderBox>(
        find.byType(InputRequestCard),
      );
      expect(cardBox.size.width, closeTo(width - 32, 0.1));
      expect(
        tester.getSize(find.byType(FilledButton)).height,
        greaterThanOrEqualTo(48),
      );
      if (width == 390) {
        expect(
          tester.getSize(find.byType(InputRequestCard)).height,
          lessThan(125),
        );
      }
      expect(tester.takeException(), isNull);
      await captureSettingsReview(
        tester,
        reviewKey,
        'compact-card-${width.toInt()}',
      );
      await tester.tap(find.text('你希望先完成哪一项？'));
      expect(opened?.id, 'single');
      opened = null;
      await tester.tap(find.text('回答问题'));
      expect(opened?.id, 'single');
      controller.updateRequests([request(status: 'submitted')]);
      await tester.pumpAndSettle();
      expect(find.text('已回答'), findsOneWidget);
      expect(find.byType(FilledButton), findsNothing);
      await tester.tap(find.text('你希望先完成哪一项？'));
      expect(opened?.status, 'pending');
      await tester.tap(find.text('查看回答'));
      expect(opened?.status, 'submitted');
      expect(tester.takeException(), isNull);
    });
  }
}

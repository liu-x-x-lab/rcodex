import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('Android 系统悬浮使用小米式双形态与长按拖动', () {
    final manifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    final controller = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/SessionOverlayController.kt',
    ).readAsStringSync();
    final visuals = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/SessionOverlayViewFactory.kt',
    ).readAsStringSync();
    final gesture = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/SessionOverlayLongPressLayout.kt',
    ).readAsStringSync();
    final guard = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/background/BackgroundGuardService.kt',
    ).readAsStringSync();

    expect(manifest, contains('android.permission.SYSTEM_ALERT_WINDOW'));
    expect(controller, contains('TYPE_APPLICATION_OVERLAY'));
    expect(controller, contains('FLAG_NOT_FOCUSABLE'));
    expect(controller, contains('FLAG_WATCH_OUTSIDE_TOUCH'));
    // 标题与摘要占满面板内的文字列，悬浮窗自身必须保持有界。
    expect(controller, isNot(contains('MATCH_PARENT')));
    expect(
      controller,
      matches(
        RegExp(
          r'WindowManager\.LayoutParams\(\s*windowView\.windowWidth,\s*'
          r'windowView\.windowHeight,\s*WindowManager\.LayoutParams\.TYPE_APPLICATION_OVERLAY',
        ),
      ),
    );
    final textRowWidth = RegExp(
      r'textColumn\.addView\(\s*(titleRow|summaryView),\s*'
      r'LinearLayout\.LayoutParams\(\s*LinearLayout\.LayoutParams\.MATCH_PARENT,',
    );
    expect(textRowWidth.allMatches(visuals).map((m) => m[1]), [
      'titleRow',
      'summaryView',
    ]);
    expect(
      visuals.replaceAll(textRowWidth, ''),
      isNot(contains('MATCH_PARENT')),
    );
    expect(visuals, contains('windowWidth = dp(HANDLE_WINDOW_WIDTH_DP)'));
    expect(visuals, contains('windowHeight = dp(HANDLE_WINDOW_HEIGHT_DP)'));
    expect(visuals, contains('windowWidth = panelWindowWidth()'));
    expect(
      visuals,
      contains('windowHeight = panelWindowHeight(snapshot.sessions.size)'),
    );
    expect(
      visuals,
      contains('dp(PANEL_SURFACE_WIDTH_DP + SHADOW_MARGIN_DP * 2)'),
    );
    expect(
      visuals,
      contains(
        'sessionCount.coerceIn(0, SessionOverlayPolicy.MAX_VISIBLE_SESSIONS)',
      ),
    );
    expect(
      visuals,
      contains(
        'dp(PANEL_PADDING_VERTICAL_DP * 2 + ITEM_EXTENT_DP * boundedCount)',
      ),
    );
    expect(controller, contains('WindowMode.HANDLE'));
    expect(controller, contains('WindowMode.PANEL'));
    expect(controller, contains('PANEL_AUTO_HIDE_DELAY_MS = 5_000L'));
    expect(controller, contains('ValueAnimator.ofInt'));
    expect(controller, isNot(contains('PEEK_INSET_DP')));
    expect(controller, isNot(contains('peekTouchLayer')));
    expect(controller, isNot(contains('isExpanded')));
    expect('private var windowRoot:'.allMatches(controller), hasLength(1));
    expect('private val autoHideRunnable'.allMatches(controller), hasLength(1));
    expect('private var positionAnimator'.allMatches(controller), hasLength(1));

    expect(gesture, contains('ViewConfiguration.getLongPressTimeout()'));
    expect(gesture, contains('scaledTouchSlop'));
    expect(gesture, contains('HapticFeedbackConstants.LONG_PRESS'));
    expect(gesture, contains('sendCancelToChildren'));
    expect(gesture, contains('MotionEvent.ACTION_OUTSIDE'));
    expect(gesture, contains('childScrollActive = true'));
    expect(gesture, contains('super.dispatchTouchEvent(event)'));
    expect(gesture, contains('removeCallbacks(longPressRunnable)'));

    expect(visuals, contains('fun buildHandleWindow('));
    expect(visuals, contains('fun buildPanelWindow('));
    expect(visuals, contains('const val HANDLE_VISIBLE_WIDTH_DP = 7'));
    expect(visuals, contains('const val HANDLE_WINDOW_WIDTH_DP = 22'));
    expect(visuals, contains('const val HANDLE_WINDOW_HEIGHT_DP = 64'));
    expect(visuals, contains('const val PANEL_PADDING_VERTICAL_DP = 8'));
    expect(visuals, contains('ScrollView(appContext)'));
    expect(visuals, contains('const val PANEL_SURFACE_WIDTH_DP = 204'));
    expect(visuals, contains('const val PANEL_CORNER_RADIUS_DP = 18'));
    expect(visuals, contains('const val ITEM_EXTENT_DP = 46'));
    expect(visuals, contains('const val SESSION_TILE_SIZE_DP = 34'));
    expect(visuals, contains('const val SESSION_TILE_CORNER_RADIUS_DP = 10'));
    final tileBackgroundStart = visuals.indexOf(
      'private fun createSessionTileBackground',
    );
    final tileBackgroundEnd = visuals.indexOf(
      'private fun',
      tileBackgroundStart + 1,
    );
    expect(tileBackgroundStart, greaterThanOrEqualTo(0));
    final tileBackgroundBlock = visuals.substring(
      tileBackgroundStart,
      tileBackgroundEnd < 0 ? visuals.length : tileBackgroundEnd,
    );
    expect(tileBackgroundBlock, contains('shape = GradientDrawable.RECTANGLE'));
    expect(tileBackgroundBlock, isNot(contains('setStroke')));
    expect(visuals, contains('Gravity.START or Gravity.BOTTOM'));
    expect(visuals, contains('Gravity.END or Gravity.BOTTOM'));
    expect(visuals, isNot(contains('createDragRegion')));
    expect(visuals, isNot(contains('DRAG_REGION_HEIGHT_DP')));
    expect(visuals, isNot(contains('peekTouchLayer')));
    expect(visuals, contains('contentDescription = "展开会话切换条"'));
    expect(visuals, contains('elevation = dp(8).toFloat()'));
    expect(visuals, contains('setOutlineAmbientShadowColor'));
    expect(visuals, contains('setOutlineSpotShadowColor'));
    expect(
      controller,
      contains('mainHandler.removeCallbacks(autoHideRunnable)'),
    );

    final backgroundStart = visuals.indexOf(
      'private fun createPanelBackground',
    );
    final backgroundEnd = visuals.indexOf('private fun', backgroundStart + 1);
    expect(backgroundStart, greaterThanOrEqualTo(0));
    final backgroundBlock = visuals.substring(
      backgroundStart,
      backgroundEnd < 0 ? visuals.length : backgroundEnd,
    );
    expect(backgroundBlock, isNot(contains('setStroke')));
    expect(backgroundBlock, contains('Color.argb(232, 17, 24, 39)'));
    expect(backgroundBlock, contains('Color.argb(238, 248, 250, 252)'));
    expect(visuals, isNot(contains('root.alpha')));

    expect('rcodex-background-guard'.allMatches(guard), hasLength(1));
    expect('worker = Thread('.allMatches(guard), hasLength(1));
    expect(guard, contains('sessionOverlayController.update'));
    expect(guard, contains('override fun onConfigurationChanged'));
    expect(
      guard,
      contains('sessionOverlayController.onConfigurationChanged()'),
    );
    expect(controller, contains('fun onConfigurationChanged()'));

    final configurationStart = controller.indexOf(
      'fun onConfigurationChanged()',
    );
    final configurationEnd = controller.indexOf(
      '\n    fun ',
      configurationStart + 1,
    );
    expect(configurationStart, greaterThanOrEqualTo(0));
    final configurationBlock = controller.substring(
      configurationStart,
      configurationEnd < 0 ? controller.length : configurationEnd,
    );
    expect(configurationBlock, contains('mainHandler.post'));
    expect(configurationBlock, contains('hideWindow()'));
    expect(configurationBlock, contains('reconcile()'));
    expect(configurationBlock, isNot(contains('latestSnapshot = null')));
  });

  test('MainActivity 提供悬浮权限和会话直达桥接', () {
    final activity = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/MainActivity.kt',
    ).readAsStringSync();
    final bridge = File(
      'android/app/src/main/kotlin/com/liuwei/'
      'remote_vibecoding_mobile/overlay/SessionOverlayActivityBridge.kt',
    ).readAsStringSync();
    final nativeSource = '$activity\n$bridge';

    expect(nativeSource, contains('rcodex/session_overlay'));
    expect(nativeSource, contains('ACTION_MANAGE_OVERLAY_PERMISSION'));
    expect(nativeSource, contains('consumePendingOpenRequest'));
    expect(activity, contains('override fun onNewIntent'));
    expect(nativeSource, contains('invokeMethod("openSession"'));
    expect(nativeSource, contains('EXTRA_OPEN_REQUEST_ID'));
    expect(activity, contains('FLAG_ACTIVITY_SINGLE_TOP'));

    final onCreateStart = activity.indexOf('override fun onCreate');
    final bridgeInitialization = activity.indexOf(
      'sessionOverlayBridge = SessionOverlayActivityBridge(this)',
      onCreateStart,
    );
    final superOnCreate = activity.indexOf(
      'super.onCreate(savedInstanceState)',
      onCreateStart,
    );
    expect(onCreateStart, greaterThanOrEqualTo(0));
    expect(bridgeInitialization, greaterThan(onCreateStart));
    expect(
      bridgeInitialization,
      lessThan(superOnCreate),
      reason: 'FlutterActivity 会在 super.onCreate 内回调 configureFlutterEngine',
    );
  });
}

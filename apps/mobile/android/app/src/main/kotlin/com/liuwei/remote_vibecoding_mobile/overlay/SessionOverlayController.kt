package com.liuwei.remote_vibecoding_mobile.overlay

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.app.PendingIntent
import android.content.Context
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary

internal class SessionOverlayController(context: Context) {
    private val appContext = context.applicationContext
    private val windowManager = appContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val preferences = SessionOverlayPreferences(appContext)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val density = appContext.resources.displayMetrics.density
    private val viewFactory = SessionOverlayViewFactory(
        context = appContext,
        onInteractionStart = ::handleInteractionStart,
        onInteractionEnd = ::handleInteractionEnd,
        onDragStart = ::handleDragStart,
        onDragMove = ::handleDragMove,
        onDragEnd = ::handleDragEnd,
        onOutsideTouch = ::handleOutsideTouch,
        onHandleTap = ::handleHandleTap,
        onSessionTap = ::handleSessionTap,
    )

    @Volatile
    private var latestSnapshot: OverlaySnapshot? = null

    @Volatile
    private var appInForeground = true

    @Volatile
    private var windowShowing = false

    private var renderedSnapshot: OverlaySnapshot? = null
    private var windowMode = WindowMode.HANDLE
    private var windowRoot: SessionOverlayLongPressLayout? = null
    private var windowLayoutParams: WindowManager.LayoutParams? = null
    private var dragOriginRawX = 0f
    private var dragOriginRawY = 0f
    private var dragOriginWindowX = 0
    private var dragOriginWindowY = 0
    private var dragActive = false
    private var positionAnimator: ValueAnimator? = null
    private val autoHideRunnable = Runnable {
        switchWindowMode(WindowMode.HANDLE, animated = true)
    }

    fun update(namespaceId: String, sessions: List<WidgetOverlaySessionSummary>) {
        latestSnapshot = OverlaySnapshot(
            namespaceId = namespaceId.trim().ifEmpty { "default" },
            sessions = SessionOverlayPolicy.limitCandidates(sessions),
        )
        mainHandler.post(::reconcile)
    }

    fun clear() {
        latestSnapshot = null
        mainHandler.post {
            renderedSnapshot = null
            hideWindow()
        }
    }

    fun setAppInForeground(inForeground: Boolean) {
        appInForeground = inForeground
        mainHandler.post(::reconcile)
    }

    fun onConfigurationChanged() {
        mainHandler.post {
            // 旧窗口坐标基于上一个屏幕安全区，方向变化后统一重建收起把手。
            renderedSnapshot = null
            hideWindow()
            reconcile()
        }
    }

    fun destroy() {
        latestSnapshot = null
        mainHandler.post {
            renderedSnapshot = null
            hideWindow()
        }
    }

    fun isShowing(): Boolean = windowShowing

    private fun reconcile() {
        val snapshot = latestSnapshot
        val shouldShow = SessionOverlayPolicy.shouldShowOverlay(
            enabled = preferences.isEnabled(),
            permissionGranted = hasOverlayPermission(appContext),
            appInForeground = appInForeground,
            hasCandidates = snapshot?.sessions?.isNotEmpty() == true,
        )
        if (!shouldShow || snapshot == null) {
            renderedSnapshot = null
            hideWindow()
            return
        }

        if (windowRoot == null) {
            renderWindow(WindowMode.HANDLE, snapshot, animated = false)
            return
        }
        if (windowMode == WindowMode.HANDLE) {
            // 把手不呈现会话内容，后台快照变化时只替换内存引用。
            renderedSnapshot = snapshot
            return
        }
        if (renderedSnapshot == snapshot) {
            return
        }
        renderWindow(WindowMode.PANEL, snapshot, animated = false)
    }

    private fun handleHandleTap() {
        switchWindowMode(WindowMode.PANEL, animated = true)
    }

    private fun handleSessionTap(
        namespaceId: String,
        session: WidgetOverlaySessionSummary,
    ) {
        cancelAutoHide()
        session.resultMarker?.takeIf(String::isNotBlank)?.let { marker ->
            preferences.markSeen(namespaceId, session.id, marker, kind = session.kind)
        }
        openSession(namespaceId, session)
        switchWindowMode(WindowMode.HANDLE, animated = false)
    }

    private fun handleOutsideTouch() {
        if (windowMode == WindowMode.PANEL) {
            switchWindowMode(WindowMode.HANDLE, animated = true)
        }
    }

    private fun handleInteractionStart() {
        cancelAutoHide()
    }

    private fun handleInteractionEnd() {
        if (windowMode == WindowMode.PANEL && windowRoot != null) {
            scheduleAutoHide()
        }
    }

    private fun handleDragStart(rawX: Float, rawY: Float) {
        val params = windowLayoutParams ?: return
        if (windowRoot == null) {
            return
        }
        cancelAutoHide()
        cancelPositionAnimation()
        dragOriginRawX = rawX
        dragOriginRawY = rawY
        dragOriginWindowX = params.x
        dragOriginWindowY = params.y
        dragActive = true
    }

    private fun handleDragMove(rawX: Float, rawY: Float) {
        if (!dragActive) {
            return
        }
        val root = windowRoot ?: return
        val params = windowLayoutParams ?: return
        val metrics = screenMetrics()
        val maxX = (metrics.width - params.width).coerceAtLeast(0)
        val maxY = (
            metrics.height - metrics.safeBottom - params.height
        ).coerceAtLeast(metrics.safeTop)
        params.x = (
            dragOriginWindowX + (rawX - dragOriginRawX).toInt()
        ).coerceIn(0, maxX)
        params.y = (
            dragOriginWindowY + (rawY - dragOriginRawY).toInt()
        ).coerceIn(metrics.safeTop, maxY)
        val updated = runCatching { windowManager.updateViewLayout(root, params) }.isSuccess
        if (!updated) {
            recoverFromWindowUpdateFailure(root)
        }
    }

    private fun handleDragEnd(rawX: Float, rawY: Float, cancelled: Boolean) {
        if (!dragActive) {
            return
        }
        dragActive = false
        val params = windowLayoutParams ?: return
        val snapshot = latestSnapshot ?: return
        val metrics = screenMetrics()
        val placement = SessionOverlayPlacement(
            side = SessionOverlayPolicy.snapSide(rawX, metrics.width),
            verticalFraction = SessionOverlayPolicy.resolveVerticalFraction(
                windowTop = params.y,
                windowHeight = params.height,
                screenHeight = metrics.height,
                safeTop = metrics.safeTop,
                safeBottom = metrics.safeBottom,
            ),
        )
        preferences.savePlacement(placement)
        val startX = params.x
        renderWindow(
            mode = windowMode,
            snapshot = snapshot,
            animated = !cancelled,
            startXOverride = startX,
        )
    }

    private fun switchWindowMode(mode: WindowMode, animated: Boolean) {
        val snapshot = latestSnapshot ?: return
        if (windowRoot != null && windowMode == mode) {
            if (mode == WindowMode.PANEL) {
                scheduleAutoHide()
            }
            return
        }
        renderWindow(mode, snapshot, animated)
    }

    private fun renderWindow(
        mode: WindowMode,
        snapshot: OverlaySnapshot,
        animated: Boolean,
        startXOverride: Int? = null,
        allowHandleFallback: Boolean = true,
    ) {
        removeWindowOnly()
        val placement = preferences.loadPlacement()
        val windowView = when (mode) {
            WindowMode.HANDLE -> viewFactory.buildHandleWindow(placement)
            WindowMode.PANEL -> viewFactory.buildPanelWindow(
                snapshot = snapshot,
                unreadSessionIds = preferences.unreadSessionIds(
                    snapshot.namespaceId,
                    snapshot.sessions,
                ),
            )
        }
        val params = createWindowLayoutParams(windowView, placement)
        val targetX = params.x
        params.x = when {
            startXOverride != null -> startXOverride.coerceIn(
                0,
                (screenMetrics().width - params.width).coerceAtLeast(0),
            )
            animated -> revealStartX(targetX, placement.side)
            else -> targetX
        }

        try {
            windowManager.addView(windowView.root, params)
            windowRoot = windowView.root
            windowLayoutParams = params
            renderedSnapshot = snapshot
            windowMode = mode
            windowShowing = true
            if (animated && params.x != targetX) {
                animateWindowX(targetX)
            }
            if (mode == WindowMode.PANEL) {
                scheduleAutoHide()
            }
        } catch (_: Exception) {
            runCatching { windowManager.removeViewImmediate(windowView.root) }
            clearWindowReferences()
            if (mode == WindowMode.PANEL && allowHandleFallback) {
                renderWindow(
                    mode = WindowMode.HANDLE,
                    snapshot = snapshot,
                    animated = false,
                    allowHandleFallback = false,
                )
            }
        }
    }

    private fun createWindowLayoutParams(
        windowView: SessionOverlayViewFactory.OverlayWindowView,
        placement: SessionOverlayPlacement,
    ): WindowManager.LayoutParams {
        val metrics = screenMetrics()
        val x = SessionOverlayPolicy.resolveHorizontalPosition(
            side = placement.side,
            screenWidth = metrics.width,
            windowWidth = windowView.windowWidth,
        )
        val y = SessionOverlayPolicy.resolveTop(
            verticalFraction = placement.verticalFraction,
            screenHeight = metrics.height,
            overlayHeight = windowView.windowHeight,
            safeTop = metrics.safeTop,
            safeBottom = metrics.safeBottom,
        )
        return WindowManager.LayoutParams(
            windowView.windowWidth,
            windowView.windowHeight,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            this.x = x
            this.y = y
        }
    }

    private fun revealStartX(targetX: Int, side: SessionOverlaySide): Int {
        val offset = dp(WINDOW_REVEAL_OFFSET_DP)
        return when (side) {
            SessionOverlaySide.LEFT -> targetX - offset
            SessionOverlaySide.RIGHT -> targetX + offset
        }
    }

    private fun animateWindowX(targetX: Int) {
        val root = windowRoot ?: return
        val params = windowLayoutParams ?: return
        cancelPositionAnimation()
        val animator = ValueAnimator.ofInt(params.x, targetX).apply {
            duration = WINDOW_ANIMATION_DURATION_MS
            interpolator = DecelerateInterpolator()
            addUpdateListener { valueAnimator ->
                if (windowRoot !== root || windowLayoutParams !== params) {
                    return@addUpdateListener
                }
                params.x = valueAnimator.animatedValue as Int
                val updated = runCatching {
                    windowManager.updateViewLayout(root, params)
                }.isSuccess
                if (!updated) {
                    recoverFromWindowUpdateFailure(root)
                }
            }
            addListener(
                object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        clearAnimationReference(animation)
                    }

                    override fun onAnimationCancel(animation: Animator) {
                        clearAnimationReference(animation)
                    }
                },
            )
        }
        positionAnimator = animator
        animator.start()
    }

    private fun clearAnimationReference(animation: Animator) {
        if (positionAnimator === animation) {
            positionAnimator = null
        }
    }

    private fun recoverFromWindowUpdateFailure(root: SessionOverlayLongPressLayout) {
        mainHandler.post {
            if (windowRoot !== root) {
                return@post
            }
            renderedSnapshot = null
            removeWindowOnly()
            reconcile()
        }
    }

    private fun scheduleAutoHide() {
        mainHandler.removeCallbacks(autoHideRunnable)
        if (windowMode == WindowMode.PANEL && windowRoot != null) {
            mainHandler.postDelayed(autoHideRunnable, PANEL_AUTO_HIDE_DELAY_MS)
        }
    }

    private fun cancelAutoHide() {
        mainHandler.removeCallbacks(autoHideRunnable)
    }

    private fun cancelPositionAnimation() {
        val animator = positionAnimator
        positionAnimator = null
        animator?.cancel()
    }

    private fun hideWindow() {
        windowMode = WindowMode.HANDLE
        removeWindowOnly()
    }

    private fun removeWindowOnly() {
        cancelAutoHide()
        cancelPositionAnimation()
        dragActive = false
        val root = windowRoot
        clearWindowReferences()
        if (root != null) {
            runCatching { windowManager.removeViewImmediate(root) }
        }
    }

    private fun clearWindowReferences() {
        windowRoot = null
        windowLayoutParams = null
        windowShowing = false
    }

    private fun openSession(namespaceId: String, session: WidgetOverlaySessionSummary) {
        val intent = MainActivity.openTargetIntent(
            context = appContext,
            namespaceId = namespaceId,
            targetKind = session.kind,
            targetId = session.id,
            resultMarker = session.resultMarker,
        )
        val pendingIntent = PendingIntent.getActivity(
            appContext,
            "$namespaceId\u0000${session.kind}\u0000${session.id}".hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or immutablePendingIntentFlag(),
        )
        runCatching { pendingIntent.send() }
    }

    private fun screenMetrics(): OverlayScreenMetrics {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val windowMetrics = windowManager.currentWindowMetrics
            val insets = windowMetrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
            )
            return OverlayScreenMetrics(
                width = windowMetrics.bounds.width(),
                height = windowMetrics.bounds.height(),
                safeTop = insets.top,
                safeBottom = insets.bottom,
            )
        }

        @Suppress("DEPRECATION")
        val displayMetrics = DisplayMetrics().also(windowManager.defaultDisplay::getRealMetrics)
        return OverlayScreenMetrics(
            width = displayMetrics.widthPixels,
            height = displayMetrics.heightPixels,
            safeTop = systemBarSize("status_bar_height"),
            safeBottom = systemBarSize("navigation_bar_height"),
        )
    }

    private fun systemBarSize(resourceName: String): Int {
        val identifier = appContext.resources.getIdentifier(
            resourceName,
            "dimen",
            "android",
        )
        return if (identifier > 0) appContext.resources.getDimensionPixelSize(identifier) else 0
    }

    private fun dp(value: Int): Int = (value * density + 0.5f).toInt()

    private fun immutablePendingIntentFlag(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_IMMUTABLE
        } else {
            0
        }
    }

    internal data class OverlaySnapshot(
        val namespaceId: String,
        val sessions: List<WidgetOverlaySessionSummary>,
    )

    private enum class WindowMode {
        HANDLE,
        PANEL,
    }

    private data class OverlayScreenMetrics(
        val width: Int,
        val height: Int,
        val safeTop: Int,
        val safeBottom: Int,
    )

    companion object {
        private const val PANEL_AUTO_HIDE_DELAY_MS = 5_000L
        private const val WINDOW_ANIMATION_DURATION_MS = 180L
        private const val WINDOW_REVEAL_OFFSET_DP = 12

        fun isSupported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O

        fun hasOverlayPermission(context: Context): Boolean {
            return isSupported() && Settings.canDrawOverlays(context)
        }
    }
}

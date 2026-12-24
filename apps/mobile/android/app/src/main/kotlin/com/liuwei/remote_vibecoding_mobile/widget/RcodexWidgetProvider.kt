package com.liuwei.remote_vibecoding_mobile.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.res.Configuration
import android.util.TypedValue
import android.view.View
import android.os.Bundle
import android.widget.RemoteViews
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.R
import java.time.Duration
import java.time.Instant

class RcodexWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateWidgets(context, appWidgetManager, appWidgetIds)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        updateWidgets(context, appWidgetManager, intArrayOf(appWidgetId))
    }

    companion object {
        private val refreshPolicy = SingleFlightRefreshPolicy()

        fun requestRefresh(context: Context) {
            val appWidgetManager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, RcodexWidgetProvider::class.java)
            val widgetIds = appWidgetManager.getAppWidgetIds(component)
            if (widgetIds.isNotEmpty()) {
                updateWidgets(context, appWidgetManager, widgetIds)
            }
        }

        /** 后台守候已经拿到并缓存了新摘要时，只重绘缓存，避免再次发起同一网络请求。 */
        fun renderCached(context: Context) {
            val appWidgetManager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, RcodexWidgetProvider::class.java)
            val widgetIds = appWidgetManager.getAppWidgetIds(component)
            if (widgetIds.isEmpty()) {
                return
            }
            val client = WidgetSummaryClient(context.applicationContext)
            val config = client.loadAuthConfig()
            val cached = config?.let(client::loadCachedSummary)
            val presentation = chooseInitialPresentation(config != null, cached != null)
            updateInitialViews(
                context,
                appWidgetManager,
                widgetIds,
                presentation,
                config,
                cached,
            )
        }

        private fun updateWidgets(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetIds: IntArray,
        ) {
            val client = WidgetSummaryClient(context.applicationContext)
            val config = client.loadAuthConfig()
            val cached = config?.let(client::loadCachedSummary)
            val presentation = chooseInitialPresentation(config != null, cached != null)
            updateInitialViews(
                context,
                appWidgetManager,
                appWidgetIds,
                presentation,
                config,
                cached,
            )
            if (config == null || !refreshPolicy.requestRefresh()) {
                return
            }
            val requestIdentity = widgetConfigIdentity(config)

            // AppWidgetProvider 回调在主线程，网络请求必须放到后台线程，避免系统判定桌面组件 ANR。
            Thread {
                var refreshCurrentConfig = false
                try {
                    val buildViews: (Int, Int) -> RemoteViews = try {
                        val summary = client.fetchSummary(config)
                        val renderer: (Int, Int) -> RemoteViews = { layoutId, minWidthDp ->
                            summaryViews(context, config, summary, layoutId, minWidthDp)
                        }
                        renderer
                    } catch (error: WidgetSummaryException) {
                        if (error.message == "unauthorized") {
                            { layoutId: Int, _ -> signedOutViews(context, layoutId) }
                        } else {
                            { layoutId: Int, minWidthDp: Int ->
                                cachedOrOfflineViews(context, client, config, layoutId, minWidthDp)
                            }
                        }
                    } catch (_: Exception) {
                        { layoutId: Int, minWidthDp: Int ->
                            cachedOrOfflineViews(context, client, config, layoutId, minWidthDp)
                        }
                    }

                    val currentConfig = client.loadAuthConfig()
                    if (currentConfig == null || widgetConfigIdentity(currentConfig) != requestIdentity) {
                        // namespace 已切换，旧请求只能更新自己的缓存，不能覆盖当前空间桌面状态。
                        refreshCurrentConfig = true
                    } else {
                        for (widgetId in appWidgetIds) {
                            val spec = widgetSpec(appWidgetManager, widgetId)
                            appWidgetManager.updateAppWidget(
                                widgetId,
                                buildViews(spec.first, spec.second),
                            )
                        }
                    }
                } finally {
                    val hasPendingRefresh = refreshPolicy.completeRefresh()
                    if (refreshCurrentConfig || hasPendingRefresh) {
                        requestRefresh(context.applicationContext)
                    }
                }
            }.start()
        }

        private fun updateInitialViews(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetIds: IntArray,
            presentation: WidgetInitialPresentation,
            config: WidgetAuthConfig?,
            cached: WidgetCachedSummary?,
        ) {
            for (widgetId in appWidgetIds) {
                val (layoutId, minWidthDp) = widgetSpec(appWidgetManager, widgetId)
                val views = when (presentation) {
                    WidgetInitialPresentation.SIGNED_OUT -> signedOutViews(context, layoutId)
                    WidgetInitialPresentation.CACHED -> summaryViews(
                        context,
                        config,
                        requireNotNull(cached).summary,
                        layoutId,
                        minWidthDp,
                        cached.savedAtMillis,
                    )
                    WidgetInitialPresentation.INITIALIZING -> loadingViews(context, layoutId)
                }
                appWidgetManager.updateAppWidget(widgetId, views)
            }
        }

        private fun widgetSpec(appWidgetManager: AppWidgetManager, widgetId: Int): Pair<Int, Int> {
            val options = appWidgetManager.getAppWidgetOptions(widgetId)
            val minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
            val maxHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
            val minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250)
                .takeIf { it > 0 } ?: 250
            // 2 行桌面小组件的可用高度很低，完整布局会把 token / 计数裁掉；低高度优先展示核心状态。
            val layoutId = if (WidgetPresentationFormatter.compact(minWidth, minHeight, maxHeight)) {
                R.layout.rcodex_widget_compact
            } else {
                R.layout.rcodex_widget
            }
            return layoutId to minWidth
        }

        private fun cachedOrOfflineViews(
            context: Context,
            client: WidgetSummaryClient,
            config: WidgetAuthConfig,
            layoutId: Int,
            minWidthDp: Int,
        ): RemoteViews {
            val cached = client.loadCachedSummary(config)
            return if (cached == null) {
                offlineViews(context, layoutId)
            } else {
                summaryViews(context, config, cached.summary, layoutId, minWidthDp, cached.savedAtMillis)
            }
        }

        private fun loadingViews(context: Context, layoutId: Int) =
            render(context, layoutId, WidgetRenderedContent("idle", "同步中", "正在同步动态", "稍候即显示最新进展"))

        private fun signedOutViews(context: Context, layoutId: Int) =
            render(context, layoutId, WidgetRenderedContent("idle", "未连接", "连接你的 AI 团队", "轻点打开 rCodex 完成登录"))

        private fun offlineViews(context: Context, layoutId: Int) =
            render(context, layoutId, WidgetRenderedContent("idle", "暂离线", "暂时无法同步状态", "请检查网络连接，轻点打开重试"))

        private fun summaryViews(
            context: Context,
            config: WidgetAuthConfig?,
            summary: WidgetSummary,
            layoutId: Int,
            minWidthDp: Int,
            staleSavedAtMillis: Long? = null,
        ): RemoteViews {
            val rendered = WidgetPresentationFormatter.format(
                summary = summary,
                compact = layoutId == R.layout.rcodex_widget_compact,
                minWidthDp = minWidthDp,
                staleSavedAtMillis = staleSavedAtMillis,
                relativeLocalTimeFn = ::relativeLocalTime,
                relativeIsoTimeFn = ::relativeTime,
            )
            return render(context, layoutId, rendered, config, minWidthDp, summary.tokenTrend.points)
        }

        private fun render(
            context: Context,
            layoutId: Int,
            content: WidgetRenderedContent,
            config: WidgetAuthConfig? = null,
            width: Int = 0,
            points: List<WidgetTokenPoint> = emptyList(),
        ): RemoteViews {
            val compact = layoutId == R.layout.rcodex_widget_compact
            val style = WidgetStyle.forState(content.visualState)
            val narrow = !compact && width in 210..269
            val series = if (compact) emptyList() else WidgetTrend.series(width, points)
            return baseViews(context, layoutId, config, content.targetKind, content.targetId).apply {
                // 桌面可能复用上一次的布局，空值和可见性均需双向更新。
                fun text(id: Int, value: String) {
                    setTextViewText(id, value)
                    setViewVisibility(id, if (value.isBlank()) View.GONE else View.VISIBLE)
                }
                setContentDescription(R.id.widget_root, content.description)
                setImageViewResource(R.id.widget_branch, style.branch)
                setImageViewResource(R.id.widget_dot, style.dot)
                setInt(R.id.widget_guide, "setBackgroundResource", style.guide)
                setInt(R.id.widget_pill, "setBackgroundResource", style.pill)
                setTextColor(R.id.widget_status, context.getColor(style.text))
                text(R.id.widget_status, content.statusText)
                // 来源为空时仍保留 weight 占位，状态胶囊始终靠右。
                setTextViewText(R.id.widget_source, content.source.takeIf { it.isNotEmpty() }?.let { "· $it" }.orEmpty())
                text(R.id.widget_title, content.rawTitle)
                text(R.id.widget_subtitle, content.subtitle)
                text(R.id.widget_meta, content.metaText)
                if (!compact) {
                    val pad = ((if (narrow) 12 else 14) * context.resources.displayMetrics.density + 0.5f).toInt()
                    setViewPadding(R.id.widget_root, pad, pad, pad, pad)
                    setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, if (narrow) 15f else 16f)
                    setTextViewTextSize(R.id.widget_subtitle, TypedValue.COMPLEX_UNIT_SP, if (narrow) 12f else 12.5f)
                    text(R.id.widget_counts, content.countsText)
                    setViewVisibility(R.id.widget_chart, if (series.isEmpty()) View.GONE else View.VISIBLE)
                    if (series.isNotEmpty()) {
                        val night = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                            Configuration.UI_MODE_NIGHT_YES
                        setImageViewBitmap(R.id.widget_chart, WidgetTrend.draw(series, context.getColor(style.accent), night))
                    } else {
                        setImageViewResource(R.id.widget_chart, 0)
                    }
                }
                val dock = content.metaText.isNotBlank() || content.countsText.isNotBlank() || series.isNotEmpty()
                setViewVisibility(R.id.widget_dock, if (dock) View.VISIBLE else View.GONE)
            }
        }

        private fun baseViews(
            context: Context,
            layoutId: Int,
            config: WidgetAuthConfig? = null,
            targetKind: String? = null,
            targetId: String? = null,
        ): RemoteViews {
            val intent = if (config != null && !targetKind.isNullOrBlank() && !targetId.isNullOrBlank()) {
                MainActivity.openTargetIntent(
                    context = context,
                    namespaceId = widgetNamespaceId(config),
                    targetKind = targetKind,
                    targetId = targetId,
                )
            } else {
                MainActivity.openAppIntent(context)
            }
            val requestCode = if (!targetKind.isNullOrBlank() && !targetId.isNullOrBlank()) {
                ("$targetKind:$targetId").hashCode()
            } else {
                0
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            return RemoteViews(context.packageName, layoutId).apply {
                setOnClickPendingIntent(R.id.widget_root, pendingIntent)
            }
        }

        private fun relativeLocalTime(savedAtMillis: Long): String {
            val minutes = Duration.between(
                Instant.ofEpochMilli(savedAtMillis),
                Instant.now(),
            ).toMinutes().coerceAtLeast(0)
            return when {
                minutes < 1 -> "刚刚"
                minutes < 60 -> "${minutes}分钟前"
                minutes < 24 * 60 -> "${minutes / 60}小时前"
                else -> "${minutes / (24 * 60)}天前"
            }
        }

        private fun relativeTime(isoTime: String): String {
            val instant = runCatching { Instant.parse(isoTime) }.getOrNull() ?: return "刚刚"
            val minutes = Duration.between(instant, Instant.now()).toMinutes().coerceAtLeast(0)
            return when {
                minutes < 1 -> "刚刚"
                minutes < 60 -> "${minutes}分钟前"
                minutes < 24 * 60 -> "${minutes / 60}小时前"
                else -> "${minutes / (24 * 60)}天前"
            }
        }
    }
}

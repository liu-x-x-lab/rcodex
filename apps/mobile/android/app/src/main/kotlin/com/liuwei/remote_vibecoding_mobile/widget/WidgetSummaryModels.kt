package com.liuwei.remote_vibecoding_mobile.widget

data class WidgetAuthConfig(
    val baseUrl: String,
    val token: String,
    val lanBaseUrl: String?,
    val connectionMode: String,
    val namespaceId: String? = null,
)

data class WidgetSummary(
    val gatewayName: String,
    val gatewayVersion: String,
    val timestamp: String,
    val counts: WidgetCounts,
    val primarySession: WidgetSessionSummary?,
    val overlaySessions: List<WidgetOverlaySessionSummary>,
    val tokenTrend: WidgetTokenTrend,
    val primaryFocus: WidgetPrimaryFocus? = null,
    val groupSummary: WidgetGroupSummary = WidgetGroupSummary(),
    val botSummary: WidgetBotSummary = WidgetBotSummary(),
)

data class WidgetCachedSummary(
    val summary: WidgetSummary,
    val savedAtMillis: Long,
)

data class WidgetCounts(
    val sessions: Int,
    val running: Int,
    val waitingApproval: Int,
    val pendingInput: Int,
    val resumable: Int,
    val completed: Int = 0,
)

data class WidgetPrimaryFocus(
    val kind: String,
    val id: String,
    val title: String,
    val status: String,
    val statusLabel: String,
    val summary: String,
    val badgeText: String? = null,
    val lastActivityAt: String = "",
)

data class WidgetGroupHighlight(
    val id: String,
    val name: String,
    val activeCount: Int = 0,
    val waitingApprovalCount: Int = 0,
    val pendingAsk: Boolean = false,
    val summary: String = "",
)

data class WidgetGroupSummary(
    val total: Int = 0,
    val activeGroups: Int = 0,
    val activeWorkers: Int = 0,
    val pendingAskCount: Int = 0,
    val waitingApprovalCount: Int = 0,
    val highlights: List<WidgetGroupHighlight> = emptyList(),
)

data class WidgetBotSummary(
    val total: Int = 0,
    val running: Int = 0,
    val activeToday: Int = 0,
    val todayTasks: Int = 0,
    val todayFailed: Int = 0,
    val topActiveId: String? = null,
    val topActiveName: String? = null,
    val topActiveAction: String? = null,
)

data class WidgetSessionSummary(
    val id: String,
    val title: String,
    val workspaceName: String,
    val status: String,
    val statusLabel: String,
    val lastActivityAt: String,
    val activitySummary: String,
    val pendingApprovalCount: Int,
    val pendingInputCount: Int,
    val pendingSummary: String,
    val tokenUsage: WidgetTokenUsage?,
)

data class WidgetOverlaySessionSummary(
    val id: String,
    val title: String,
    val status: String,
    val lastActivityAt: String,
    val resultMarker: String?,
    val kind: String = "session",
    val summary: String = "",
)

data class WidgetTokenUsage(
    val totalTokens: Long,
    val lastTokens: Long,
    val modelContextWindow: Long,
)

data class WidgetTokenTrend(
    val totalTokens: Long,
    val sevenDayTokens: Long,
    val todayTokens: Long,
    val lastHourTokens: Long,
    val peakHourlyTokens: Long,
    val points: List<WidgetTokenPoint>,
)

data class WidgetTokenPoint(
    val tokens: Long,
)

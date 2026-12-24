package com.liuwei.remote_vibecoding_mobile.widget

import org.json.JSONObject

object WidgetSummaryJsonParser {
    private const val OVERLAY_SESSION_LIMIT = 12
    private const val GROUP_HIGHLIGHT_LIMIT = 2

    fun parse(json: JSONObject): WidgetSummary {
        val counts = json.optJSONObject("counts") ?: JSONObject()
        val primarySession = json.optJSONObject("primarySession")?.let(::parseSession)
        val tokenTrend = json.optJSONObject("tokenTrend") ?: JSONObject()
        val overlaySessions = parseOverlaySessions(json).ifEmpty {
            primarySession?.takeIf { it.id.isNotBlank() }?.let {
                listOf(
                    WidgetOverlaySessionSummary(
                        id = it.id,
                        title = it.title,
                        status = it.status,
                        lastActivityAt = it.lastActivityAt,
                        resultMarker = null,
                        kind = "session",
                        summary = it.pendingSummary.ifBlank { it.activitySummary }.trim(),
                    ),
                )
            }.orEmpty()
        }

        return WidgetSummary(
            gatewayName = json.optString("gatewayName", "rCodex"),
            gatewayVersion = json.optString("gatewayVersion", ""),
            timestamp = json.optString("timestamp", ""),
            counts = WidgetCounts(
                sessions = counts.optInt("sessions", 0),
                running = counts.optInt("running", 0),
                waitingApproval = counts.optInt("waitingApproval", 0),
                pendingInput = counts.optInt("pendingInput", 0),
                resumable = counts.optInt("resumable", 0),
                completed = counts.optInt("completed", 0),
            ),
            primarySession = primarySession,
            overlaySessions = overlaySessions,
            tokenTrend = WidgetTokenTrend(
                totalTokens = tokenTrend.optLong("totalTokens", 0),
                sevenDayTokens = tokenTrend.optLong("sevenDayTokens", 0),
                todayTokens = tokenTrend.optLong("todayTokens", 0),
                lastHourTokens = tokenTrend.optLong("lastHourTokens", 0),
                peakHourlyTokens = tokenTrend.optLong("peakHourlyTokens", 0),
                points = parseTrendPoints(tokenTrend),
            ),
            primaryFocus = json.optJSONObject("primaryFocus")?.let(::parsePrimaryFocus),
            groupSummary = parseGroupSummary(json.optJSONObject("groupSummary")),
            botSummary = parseBotSummary(json.optJSONObject("botSummary")),
        )
    }

    private fun parsePrimaryFocus(json: JSONObject): WidgetPrimaryFocus? {
        val kind = json.optString("kind", "").trim()
        val id = json.optString("id", "").trim()
        val title = json.optString("title", "").trim()
        if (kind.isEmpty() && title.isEmpty()) return null
        return WidgetPrimaryFocus(
            kind = kind.ifEmpty { "session" },
            id = id,
            title = title,
            status = json.optString("status", "idle").trim().ifEmpty { "idle" },
            statusLabel = json.optString("statusLabel", "").trim(),
            summary = json.optString("summary", "").trim(),
            badgeText = json.optString("badgeText", "").trim().takeIf(String::isNotEmpty),
            lastActivityAt = json.optString("lastActivityAt", "").trim(),
        )
    }

    private fun parseGroupSummary(json: JSONObject?): WidgetGroupSummary {
        if (json == null) return WidgetGroupSummary()
        val highlightsArray = json.optJSONArray("highlights")
        val highlights = buildList {
            if (highlightsArray != null) {
                for (index in 0 until minOf(highlightsArray.length(), GROUP_HIGHLIGHT_LIMIT)) {
                    val item = highlightsArray.optJSONObject(index) ?: continue
                    val id = item.optString("id", "").trim()
                    val name = item.optString("name", "").trim()
                    if (id.isEmpty() && name.isEmpty()) continue
                    add(
                        WidgetGroupHighlight(
                            id = id,
                            name = name,
                            activeCount = item.optInt("activeCount", 0),
                            waitingApprovalCount = item.optInt("waitingApprovalCount", 0),
                            pendingAsk = item.optBoolean("pendingAsk", false),
                            summary = item.optString("summary", "").trim(),
                        ),
                    )
                }
            }
        }
        return WidgetGroupSummary(
            total = json.optInt("total", 0),
            activeGroups = json.optInt("activeGroups", 0),
            activeWorkers = json.optInt("activeWorkers", 0),
            pendingAskCount = json.optInt("pendingAskCount", 0),
            waitingApprovalCount = json.optInt("waitingApprovalCount", 0),
            highlights = highlights,
        )
    }

    private fun parseBotSummary(json: JSONObject?): WidgetBotSummary {
        if (json == null) return WidgetBotSummary()
        return WidgetBotSummary(
            total = json.optInt("total", 0),
            running = json.optInt("running", 0),
            activeToday = json.optInt("activeToday", 0),
            todayTasks = json.optInt("todayTasks", 0),
            todayFailed = json.optInt("todayFailed", 0),
            topActiveId = json.optString("topActiveId", "").trim().takeIf(String::isNotEmpty),
            topActiveName = json.optString("topActiveName", "").trim().takeIf(String::isNotEmpty),
            topActiveAction = json.optString("topActiveAction", "").trim().takeIf(String::isNotEmpty),
        )
    }

    private fun parseSession(json: JSONObject): WidgetSessionSummary {
        val tokenUsage = json.optJSONObject("tokenUsage")
        return WidgetSessionSummary(
            id = json.optString("id", ""),
            title = json.optString("title", "未命名任务"),
            workspaceName = json.optString("workspaceName", ""),
            status = json.optString("status", "unknown"),
            statusLabel = json.optString("statusLabel", "未知"),
            lastActivityAt = json.optString("lastActivityAt", ""),
            activitySummary = json.optString("activitySummary", ""),
            pendingApprovalCount = json.optInt("pendingApprovalCount", 0),
            pendingInputCount = json.optInt("pendingInputCount", 0),
            pendingSummary = json.optString("pendingSummary", ""),
            tokenUsage = tokenUsage?.let {
                WidgetTokenUsage(
                    totalTokens = it.optLong("totalTokens", 0),
                    lastTokens = it.optLong("lastTokens", 0),
                    modelContextWindow = it.optLong("modelContextWindow", 0),
                )
            },
        )
    }

    private fun parseOverlaySessions(json: JSONObject): List<WidgetOverlaySessionSummary> {
        val sessions = json.optJSONArray("overlaySessions") ?: return emptyList()
        return buildList {
            for (index in 0 until minOf(sessions.length(), OVERLAY_SESSION_LIMIT)) {
                val item = sessions.optJSONObject(index) ?: continue
                val id = item.optString("id", "").trim()
                if (id.isEmpty()) continue
                val rawKind = item.optString("kind", "").trim().lowercase()
                val kind = when (rawKind) {
                    "session", "botgroup", "taskbot" -> rawKind
                    else -> "session"
                }
                add(
                    WidgetOverlaySessionSummary(
                        id = id,
                        title = item.optString("title", "未命名任务"),
                        status = item.optString("status", "unknown"),
                        lastActivityAt = item.optString("lastActivityAt", ""),
                        resultMarker = item.optString("resultMarker", "")
                            .trim()
                            .takeIf(String::isNotEmpty),
                        kind = kind,
                        summary = item.optString("summary", "").trim(),
                    ),
                )
            }
        }
    }

    private fun parseTrendPoints(json: JSONObject): List<WidgetTokenPoint> {
        val points = json.optJSONArray("points") ?: return emptyList()
        return buildList {
            for (index in 0 until points.length()) {
                val point = points.optJSONObject(index) ?: continue
                add(WidgetTokenPoint(tokens = point.optLong("tokens", 0)))
            }
        }
    }
}

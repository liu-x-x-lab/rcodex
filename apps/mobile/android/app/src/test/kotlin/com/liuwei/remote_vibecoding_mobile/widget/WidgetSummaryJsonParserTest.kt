package com.liuwei.remote_vibecoding_mobile.widget

import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetSummaryJsonParserTest {
    @Test
    fun `keeps twelve overlay candidates for a six item viewport`() {
        val sessions = JSONArray().apply {
            repeat(14) { index ->
                put(
                    JSONObject()
                        .put("id", "session-$index")
                        .put("title", "任务 $index")
                        .put("status", "completed")
                        .put("lastActivityAt", "2026-07-28T11:00:00Z"),
                )
            }
        }
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject()
                .put("gatewayName", "rCodex")
                .put("timestamp", "2026-07-28T12:00:00Z")
                .put("counts", JSONObject())
                .put("overlaySessions", sessions)
                .put("tokenTrend", JSONObject()),
        )

        assertEquals(12, summary.overlaySessions.size)
        assertEquals("session-11", summary.overlaySessions.last().id)
    }

    @Test
    fun `parses bounded overlay sessions`() {
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject(
                """
                {
                  "gatewayName":"rCodex",
                  "timestamp":"2026-07-28T12:00:00Z",
                  "counts":{},
                  "overlaySessions":[
                    {
                      "id":"s1",
                      "title":"任务一",
                      "status":"completed",
                      "lastActivityAt":"2026-07-28T11:00:00Z",
                      "resultMarker":"completed:2026-07-28T11:00:00Z"
                    }
                  ],
                  "tokenTrend":{}
                }
                """.trimIndent(),
            ),
        )

        assertEquals("s1", summary.overlaySessions.single().id)
        assertEquals("completed", summary.overlaySessions.single().status)
        assertEquals(
            "completed:2026-07-28T11:00:00Z",
            summary.overlaySessions.single().resultMarker,
        )
    }

    @Test
    fun `falls back to primary session for older gateway`() {
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject(
                """
                {
                  "gatewayName":"rCodex",
                  "timestamp":"2026-07-28T12:00:00Z",
                  "counts":{},
                  "primarySession":{
                    "id":"legacy",
                    "title":"旧会话",
                    "status":"running",
                    "statusLabel":"执行中",
                    "lastActivityAt":"2026-07-28T11:30:00Z"
                  },
                  "tokenTrend":{}
                }
                """.trimIndent(),
            ),
        )

        assertEquals(listOf("legacy"), summary.overlaySessions.map { it.id })
        assertEquals("running", summary.overlaySessions.single().status)
        assertEquals(null, summary.overlaySessions.single().resultMarker)
        assertEquals(null, summary.primaryFocus)
        assertEquals(0, summary.groupSummary.total)
        assertEquals(0, summary.botSummary.total)
    }

    @Test
    fun `parses primary focus and capped team summaries`() {
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject(
                """
                {
                  "gatewayName":"rCodex",
                  "timestamp":"2026-07-28T12:00:00Z",
                  "counts":{"sessions":3,"running":1,"completed":9,"waitingApproval":0,"pendingInput":0,"failed":0,"cancelled":0,"resumable":0},
                  "primaryFocus":{
                    "kind":"botgroup",
                    "id":"group-1",
                    "title":"产品设计工作室",
                    "status":"ask_user",
                    "statusLabel":"待拍板",
                    "summary":"PM 请求拍板小组件配色",
                    "lastActivityAt":"2026-07-28T12:00:00Z"
                  },
                  "groupSummary":{
                    "total":3,
                    "activeGroups":2,
                    "activeWorkers":5,
                    "pendingAskCount":1,
                    "waitingApprovalCount":2,
                    "highlights":[
                      {"id":"g1","name":"一组","summary":"等待确认","activeCount":3,"waitingApprovalCount":2,"pendingAsk":true},
                      {"id":"g2","name":"二组","summary":"联调中","activeCount":2,"waitingApprovalCount":0,"pendingAsk":false},
                      {"id":"g3","name":"三组","summary":"应被截断","activeCount":0,"waitingApprovalCount":0,"pendingAsk":false}
                    ]
                  },
                  "botSummary":{
                    "total":6,
                    "running":2,
                    "activeToday":4,
                    "todayTasks":11,
                    "todayFailed":1,
                    "topActiveId":"bot-1",
                    "topActiveName":"日报Bot",
                    "topActiveAction":"整理今日产出"
                  },
                  "tokenTrend":{}
                }
                """.trimIndent(),
            ),
        )

        assertEquals(9, summary.counts.completed)
        assertEquals("botgroup", summary.primaryFocus?.kind)
        assertEquals("group-1", summary.primaryFocus?.id)
        assertEquals("ask_user", summary.primaryFocus?.status)
        assertEquals(3, summary.groupSummary.total)
        assertEquals(2, summary.groupSummary.activeGroups)
        assertEquals(5, summary.groupSummary.activeWorkers)
        assertEquals(1, summary.groupSummary.pendingAskCount)
        assertEquals(2, summary.groupSummary.waitingApprovalCount)
        assertEquals(listOf("g1", "g2"), summary.groupSummary.highlights.map { it.id })
        assertEquals(6, summary.botSummary.total)
        assertEquals(2, summary.botSummary.running)
        assertEquals(4, summary.botSummary.activeToday)
        assertEquals(11, summary.botSummary.todayTasks)
        assertEquals(1, summary.botSummary.todayFailed)
        assertEquals("bot-1", summary.botSummary.topActiveId)
        assertEquals("日报Bot", summary.botSummary.topActiveName)
        assertEquals("整理今日产出", summary.botSummary.topActiveAction)
    }

    @Test
    fun `parses overlay kind and summary with session fallback`() {
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject(
                """
                {
                  "gatewayName":"rCodex",
                  "timestamp":"2026-12-09T09:00:00Z",
                  "counts":{},
                  "overlaySessions":[
                    {"id":"grp-1","title":"产品设计群","status":"running","kind":"botgroup","summary":"Claude: 正在推进需求"},
                    {"id":"bot-1","title":"前端工程师","status":"running","kind":"taskbot","summary":"执行构建测试"},
                    {"id":"sess-1","title":"旧客户端会话","status":"completed"},
                    {"id":"sess-2","title":"未知类型回退","status":"completed","kind":"weird_kind","summary":"  简要动态  "}
                  ],
                  "tokenTrend":{}
                }
                """.trimIndent(),
            ),
        )

        assertEquals(4, summary.overlaySessions.size)
        assertEquals("botgroup", summary.overlaySessions[0].kind)
        assertEquals("Claude: 正在推进需求", summary.overlaySessions[0].summary)
        assertEquals("taskbot", summary.overlaySessions[1].kind)
        assertEquals("执行构建测试", summary.overlaySessions[1].summary)
        assertEquals("session", summary.overlaySessions[2].kind)
        assertEquals("", summary.overlaySessions[2].summary)
        assertEquals("session", summary.overlaySessions[3].kind)
        assertEquals("简要动态", summary.overlaySessions[3].summary)
    }
}

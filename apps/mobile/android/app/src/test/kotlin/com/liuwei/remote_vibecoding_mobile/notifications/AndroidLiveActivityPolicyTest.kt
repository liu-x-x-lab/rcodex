package com.liuwei.remote_vibecoding_mobile.notifications

import com.liuwei.remote_vibecoding_mobile.widget.WidgetCounts
import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetPrimaryFocus
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetTokenTrend
import org.junit.Assert.*
import org.junit.Test
import com.liuwei.remote_vibecoding_mobile.notifications.AndroidLiveActivityPolicy as Policy

class AndroidLiveActivityPolicyTest {
    private fun task(id: String, status: String = "running") =
        LiveUpdate(LiveTarget("space", "session", id), status)

    @Test fun onlyLightXiaomiLiveTextUsesSpans() {
        for (brand in listOf("XIAOMI", "Redmi", "poco")) {
            assertTrue(Policy.useIslandColors(36, false, brand, "", false))
            assertTrue(Policy.useIslandColors(37, false, "", brand, false))
            assertFalse(Policy.useIslandColors(36, false, brand, "", true))
            assertFalse(Policy.useIslandColors(35, false, brand, "", false))
            assertFalse(Policy.useIslandColors(36, true, brand, "", false))
        }
        assertFalse(Policy.useIslandColors(36, false, "vivo", "Google", false))
    }

    @Test fun expandedCardProtectsDetailsAndUsesRealTime() {
        val group = LiveUpdate(LiveTarget("space", "botgroup", "g"), "running", "设计",
            "2 位成员协作中", "联调", startedAt = 10, spaceName = "工作", activeWorkers = 2)
        fun card(u: LiveUpdate) = Policy.card(u, 20, true)
        val c = card(group)
        assertEquals("协作群 · 工作", c.source)
        assertEquals("2人协作", c.short)
        assertEquals("2 位成员协作中 · 联调", c.body)
        assertEquals(10000L, c.startMillis)
        assertNull(c.action)
        assertNull(card(group.copy(progress = 65)).action)
        assertNull(card(task("session")).action)
        assertEquals("65%", card(group.copy(progress = 65)).short)
        assertEquals("去审批", card(group.copy(status = "waiting_approval")).action)
        assertEquals("立即拍板", card(group.copy(status = "waiting_decision")).action)
        val hidden = card(group.copy(hidden = true))
        assertEquals("协作群", hidden.source)
        assertEquals("进行中", hidden.body)
        assertEquals("rCodex 任务", hidden.title)
        val unsafe = card(group.copy(step = "token=secret", spaceName = "/tmp", startedAt = 21))
        assertEquals(c.prefix, unsafe.body)
        assertEquals("协作群", unsafe.source)
        assertNull(unsafe.startMillis)
    }

    @Test fun liveAccentMatchesTaskState() {
        for ((status, color) in mapOf(
            "running" to 0xFFD94E2A,
            "waiting_approval" to 0xFFD97706,
            "waiting_decision" to 0xFFD97706,
            "completed" to 0xFF1F7A4D,
            "failed" to 0xFFC23B32,
            "unknown" to 0xFFD94E2A,
        )) {
            assertEquals(status, color.toInt(), liveAccentColor(status))
            assertNotEquals(0, liveAccentColor(status))
        }
    }

    @Test fun onlyLiveChipsUseSystemColor() {
        for (status in listOf("running", "waiting_approval", "waiting_decision")) {
            val accent = liveAccentColor(status)
            for (sdk in listOf(36, 37)) {
                assertEquals(android.app.Notification.COLOR_DEFAULT, liveNotificationColor(sdk, false, accent))
            }
            assertEquals(accent, liveNotificationColor(35, false, accent))
        }
        for (status in listOf("completed", "failed")) {
            val accent = liveAccentColor(status)
            assertEquals(accent, liveNotificationColor(36, true, accent))
        }
    }

    @Test fun liveIconIsDrawnOnceAcrossAnHourOfProgressUpdates() {
        // JVM 不调用 Android 图形接口，使用同尺寸像素数组统计缓存工厂调用次数。
        val cache = LiveIconCache<IntArray>()
        var draws = 0
        fun frame() = cache.getOrCreate {
            draws++
            IntArray(96 * 96)
        }
        val first = frame()
        repeat(3599) { assertSame(first, frame()) }
        assertEquals(1, draws)
    }

    @Test fun capabilities() {
        assertEquals("vivo", Policy.vendor("iQOO", "unknown"))
        assertEquals("vivo", Policy.vendor("other", "VIVO"))
        assertEquals("android", Policy.vendor("google", "Google"))
        assertEquals("android_live_updates", Policy.backend(36))
        assertEquals("progress_notification", Policy.backend(35))
        assertEquals("progress_notification", Policy.backend(24))
    }

    @Test fun twoSlotsFavorDecisionsWithoutPollingChurn() {
        val a = task("a")
        val b = task("b")
        val c = task("c", "waiting_decision")
        val d = task("d", "waiting_approval")
        assertEquals(listOf(a,b), Policy.select(listOf(a,b), task("e")))
        assertEquals(listOf(c,a), Policy.select(listOf(a,b), c))
        assertEquals(listOf(c,d), Policy.select(listOf(c,a), d))
        assertEquals(listOf(c,d), Policy.select(listOf(c,d), a))
        assertEquals(listOf(d), Policy.select(listOf(c,d), task("c","completed")))
        assertTrue(task("a","failed").terminal)
        assertFalse(task("a","idle").terminal)
        assertFalse(LiveTarget("", "session", "s").valid)
        assertTrue(LiveTarget("n", "botgroup", "g").valid)
    }

    @Test fun chipAndElapsed() {
        for ((state, text) in mapOf("waiting_approval" to "待审批", "waiting_decision" to "待拍板",
            "completed" to "已完成", "failed" to "已中断", "running" to "进行中")) {
            assertEquals(text, Policy.shortText(state, null))
            assertTrue(Policy.shortText(state, 100).length <= 7)
        }
        assertEquals("42%", Policy.shortText("running",42))
        assertEquals("100%", Policy.shortText("running",101))
        assertEquals("0%", Policy.shortText("running",-1))
        assertEquals("", Policy.duration(null,100))
        assertEquals("", Policy.duration(101,100))
        assertEquals("19秒", Policy.duration(1,20))
        assertEquals("1分1秒", Policy.duration(1,62))
        assertEquals("1小时1分", Policy.duration(1,3661))
    }

    @Test fun boundedIdsAndSanitizing() {
        repeat(5000) {
            val key = task(it.toString()).target.key
            assertTrue(Policy.notificationId(key) in 46000..46999)
            assertEquals(Policy.notificationId(key), Policy.notificationId(task(it.toString()).target.key))
        }
        for (raw in listOf("https://example.org", "/home/user", "token=123", "sk-abc", "密码", "a".repeat(1025)))
            assertEquals("", Policy.clean(raw))
        assertEquals("正常 文本", Policy.clean(" 正常\n文本 "))
        assertEquals("甲😀…", Policy.clean("甲😀乙丙",3))
    }

    @Test fun foregroundAndThrottling() {
        val a = task("a")
        assertFalse(Policy.keepForeground(null, 1))
        assertTrue(Policy.keepForeground(100,20099))
        assertFalse(Policy.keepForeground(100,20100))
        assertEquals(900L, Policy.delayMillis(a,a.copy(progress=25),100))
        assertEquals(0L, Policy.delayMillis(a,a.copy(hidden=true),1))
        assertEquals(0L, Policy.delayMillis(a,a.copy(status="failed"),1))
        assertEquals(0L, Policy.delayMillis(a,a,1000))
    }

    @Test fun groupOnlyBotsAreSkippedOrReclaimedWithoutHidingIndependentWork() {
        val bot = LiveTarget("space", "taskbot", "a")
        val row = WidgetOverlaySessionSummary("a", "助手", "starting", "", null, "taskbot", " 群内协作中 ")
        val focus = WidgetPrimaryFocus("taskbot", "a", "助手", "running", "", "群内协作中")
        val snapshot = WidgetSummary("", "", "", WidgetCounts(0, 0, 0, 0, 0), null,
            listOf(row), WidgetTokenTrend(0, 0, 0, 0, 0, emptyList()), focus)
        fun changes(value: WidgetSummary, active: Boolean = false) =
            Policy.backgroundUpdates("space", value, false,
                if (active) mapOf(bot to LiveUpdate(bot, "running")) else emptyMap(), emptyMap(), 21000)
        for (source in listOf(snapshot.copy(primaryFocus = null), snapshot.copy(overlaySessions = emptyList()))) {
            assertTrue(changes(source).isEmpty())
            val recycled = changes(source, true).single()
            assertEquals(bot, recycled.target)
            assertEquals("idle", recycled.status)
        }
        for (detail in listOf("执行任务中", "主动巡检中")) {
            val mixed = snapshot.copy(overlaySessions = listOf(row.copy(summary = detail)))
            assertEquals("running", changes(mixed, true).single().status)
            assertEquals(detail, changes(mixed).single().step)
        }
        val approval = snapshot.copy(primaryFocus = focus.copy(status = "waiting_approval"))
        assertEquals("waiting_approval", changes(approval, true).single().status)
        val group = snapshot.copy(primaryFocus = focus.copy(kind = "botgroup"))
        assertEquals("botgroup", changes(group).single().target.kind)
    }

    @Test fun snapshotRespectsForegroundPrivacyAndTerminalState() {
        val old = task("a").copy(startedAt = 123)
        val summary = WidgetSummary(
            "", "", "", WidgetCounts(1, 1, 0, 0, 0), null,
            listOf(
                WidgetOverlaySessionSummary("a", "标题", "running", "", null),
                WidgetOverlaySessionSummary("b", "历史", "completed", "", null),
                WidgetOverlaySessionSummary("c", "任务", "pending_input", "", null, "botgroup"),
            ),
            WidgetTokenTrend(0, 0, 0, 0, 0, emptyList()),
            WidgetPrimaryFocus("session", "a", "标题", "waiting_approval", "", "细节"),
        )
        fun changes(snapshot: WidgetSummary, now: Long) =
            Policy.backgroundUpdates("space", snapshot, true, mapOf(old.target to old),
                mapOf(old.target to 100L), now)
        assertEquals("waiting_decision", changes(summary, 20099).single().status)
        val updates = changes(summary, 20100)
        assertEquals(2, updates.size)
        assertEquals("waiting_approval", updates.first().status)
        assertEquals(123L, updates.first().startedAt)
        assertTrue(updates.all { it.hidden && it.title.isEmpty() && it.step.isEmpty() })
        val empty = summary.copy(primaryFocus = null, overlaySessions = emptyList(),
            counts = WidgetCounts(0, 0, 0, 0, 0))
        assertEquals("idle", changes(empty, 20100).single().status)
        assertTrue(changes(empty, 20099).isEmpty())
    }

    @Test fun slashInLabelsIsSafeButPathsArePrivate() {
        for (label in listOf("2/5 · 编写单测", "vivo/iQOO 适配")) assertEquals(label, Policy.clean(label))
        for (path in listOf("/home/user", "C:\\a", "目录 ~/a", "打开 /tmp", "目录：/home/private", "../keys")) assertEquals("", Policy.clean(path))
    }

    @Test fun terminalRequiresActiveTarget() {
        val active = setOf(task("a").target)
        for (status in listOf("completed", "failed")) {
            assertFalse(Policy.acceptUpdate(active, task("b", status)))
            assertTrue(Policy.acceptUpdate(active, task("a", status)))
        }
        assertTrue(Policy.acceptUpdate(active, task("b")))
    }

    @Test fun snapshotReclaimsOnlyMissingTargetsAndPreservesSameStateProgress() {
        val a = task("a")
        val b = task("b").copy(progress = 42, step = "编译", spaceName = "本机")
        val row = WidgetOverlaySessionSummary("b", "标题", "running", "", null)
        val summary = WidgetSummary("", "", "", WidgetCounts(1, 1, 0, 0, 0), null,
            listOf(row), WidgetTokenTrend(0, 0, 0, 0, 0, emptyList()), null)
        fun changes(s: WidgetSummary) = Policy.backgroundUpdates("space", s, false,
            mapOf(a.target to a, b.target to b), emptyMap(), 21000).associateBy { it.target }
        val current = changes(summary)
        assertEquals("idle", current[a.target]?.status)
        assertEquals(42, current[b.target]?.progress)
        assertEquals("编译", current[b.target]?.step)
        assertEquals("本机", current[b.target]?.spaceName)
        val approval = changes(summary.copy(overlaySessions = listOf(row.copy(status = "waiting-approval"))))
        assertEquals("waiting_approval", approval[b.target]?.status)
        assertNull(approval[b.target]?.progress)
        val full = summary.copy(overlaySessions = List(8) { row.copy(id = "s$it") })
        assertFalse(a.target in changes(full))
        assertEquals("idle", changes(full.copy(counts = WidgetCounts(0, 0, 0, 0, 0),
            overlaySessions = full.overlaySessions.map { it.copy(kind = "botgroup") }))[a.target]?.status)
    }
}

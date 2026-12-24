package com.liuwei.remote_vibecoding_mobile.widget

import com.liuwei.remote_vibecoding_mobile.R

internal enum class WidgetStyle(
    val branch: Int, val dot: Int, val guide: Int,
    val pill: Int, val text: Int, val accent: Int,
) {
    WORKING(
        R.drawable.rcodex_widget_branch_working, R.drawable.rcodex_widget_dot_working,
        R.drawable.rcodex_widget_guide_working, R.drawable.rcodex_widget_status_pill,
        R.color.rcodex_widget_working_text, R.color.rcodex_widget_working,
    ),
    WAITING(
        R.drawable.rcodex_widget_branch_waiting, R.drawable.rcodex_widget_dot_waiting,
        R.drawable.rcodex_widget_guide_waiting, R.drawable.rcodex_widget_status_pill_warning,
        R.color.rcodex_widget_waiting_text, R.color.rcodex_widget_waiting,
    ),
    BLOCKED(
        R.drawable.rcodex_widget_branch_blocked, R.drawable.rcodex_widget_dot_blocked,
        R.drawable.rcodex_widget_guide_blocked, R.drawable.rcodex_widget_status_pill_danger,
        R.color.rcodex_widget_blocked_text, R.color.rcodex_widget_blocked,
    ),
    IDLE(
        R.drawable.rcodex_widget_branch_idle, R.drawable.rcodex_widget_dot_idle,
        R.drawable.rcodex_widget_guide_idle, R.drawable.rcodex_widget_status_pill_neutral,
        R.color.rcodex_widget_idle_text, R.color.rcodex_widget_idle,
    );

    companion object {
        fun forState(state: String) = when (state) {
            "working" -> WORKING
            "waiting" -> WAITING
            "blocked" -> BLOCKED
            else -> IDLE
        }
    }
}

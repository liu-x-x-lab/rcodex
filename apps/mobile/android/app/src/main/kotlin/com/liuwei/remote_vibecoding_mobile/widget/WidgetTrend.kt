package com.liuwei.remote_vibecoding_mobile.widget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader

internal object WidgetTrend {
    // 最多每个横向像素一个采样点，避免异常长序列放大桌面刷新开销。
    fun series(width: Int, points: List<WidgetTokenPoint>): List<Long> {
        if (width < 270) return emptyList()
        val values = points.takeLast(276).map { it.tokens.coerceAtLeast(0) }
        return if (values.count { it > 0 } >= 2) values else emptyList()
    }

    fun draw(values: List<Long>, color: Int, night: Boolean): Bitmap {
        val bitmap = Bitmap.createBitmap(276, 90, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val peak = values.maxOrNull()!!.toFloat()
        val dx = 252f / values.lastIndex
        fun y(index: Int) = 78f - 66f * values[index] / peak
        val curve = Path().apply {
            moveTo(12f, y(0))
            for (i in 1..values.lastIndex) {
                val x = 12f + i * dx
                val mid = x - dx / 2
                cubicTo(mid, y(i - 1), mid, y(i), x, y(i))
            }
        }
        val fill = Path(curve).apply {
            lineTo(264f, 90f)
            lineTo(12f, 90f)
            close()
        }
        val rgb = color and 0x00FFFFFF
        val tint = rgb or ((if (night) 71 else 61) shl 24)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.shader = LinearGradient(0f, 0f, 0f, 90f, tint, rgb, Shader.TileMode.CLAMP)
        canvas.drawPath(fill, paint)
        paint.shader = null
        paint.color = color
        paint.strokeWidth = 6f
        paint.strokeCap = Paint.Cap.ROUND
        paint.style = Paint.Style.STROKE
        canvas.drawPath(curve, paint)
        paint.style = Paint.Style.FILL
        paint.color = tint
        canvas.drawCircle(264f, y(values.lastIndex), 12f, paint)
        paint.color = color
        canvas.drawCircle(264f, y(values.lastIndex), 7f, paint)
        return bitmap
    }
}

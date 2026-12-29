package com.tvspritz.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.view.View
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.tvspritz.reader.Chunker
import com.tvspritz.reader.Fit
import com.tvspritz.reader.ReaderEngine
import com.tvspritz.reader.Settings

/** Full-screen RSVP renderer. Pivot (ORP) letter stays at a fixed x position. */
class SpritzView(context: Context) : View(context), ReaderEngine.Listener {
    private var engine: ReaderEngine? = null
    var controlUrl: String? = null
        set(v) { if (v != field) { field = v; qr = null }; invalidate() }

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG)
    private var qr: Bitmap? = null

    override fun onChanged(engine: ReaderEngine) {
        this.engine = engine
        postInvalidateOnAnimation()
    }

    override fun onDraw(canvas: Canvas) {
        val e = engine
        val s = e?.settings ?: Settings()
        val bg = color(s.bgColor, Color.BLACK)
        val fg = color(s.textColor, Color.WHITE)
        val hi = color(s.highlightColor, Color.RED)
        canvas.drawColor(bg)
        val scale = height / 1080f
        val chunk = e?.chunk
        if (e == null || e.book == null || chunk == null) {
            drawIdle(canvas, fg, hi, scale)
            return
        }
        val b = e.book!!

        paint.typeface = typeface(s)
        val size = s.fontSize * scale
        paint.textSize = size
        val pivotX = width * s.pivotPos / 100f
        val centerY = height / 2f + height * s.verticalOffset / 100f
        val baseline = centerY + size * 0.35f

        // reticle
        if (s.showGuides) {
            line.color = fg; line.alpha = 70; line.strokeWidth = 3f * scale
            val top = baseline - size * 1.05f
            val bot = baseline + size * 0.45f
            val l = width * 0.08f; val r = width * 0.92f
            canvas.drawLine(l, top, r, top, line)
            canvas.drawLine(l, bot, r, bot, line)
            line.alpha = 140
            canvas.drawLine(pivotX, top, pivotX, top + size * 0.22f, line)
            canvas.drawLine(pivotX, bot, pivotX, bot - size * 0.22f, line)
        }

        // the chunk, aligned on its ORP letter
        val text = chunk.text
        val p = Chunker.orp(text)
        val left = text.substring(0, p)
        val mid = text.substring(p, p + 1)
        val right = text.substring(p + 1)
        // shrink chunks that would run off either edge; the pivot stays put
        val edge = width * 0.03f
        val half = paint.measureText(mid) / 2f
        val fit = Fit.scale(
            paint.measureText(left) + half, paint.measureText(right) + half,
            pivotX - edge, width - edge - pivotX,
        )
        paint.textSize = size * fit
        val textY = centerY + size * fit * 0.35f
        val lw = paint.measureText(left)
        val mw = paint.measureText(mid)
        val x0 = pivotX - lw - mw / 2f
        paint.color = fg; canvas.drawText(left, x0, textY, paint)
        paint.color = hi; canvas.drawText(mid, x0 + lw, textY, paint)
        paint.color = fg; canvas.drawText(right, x0 + lw + mw, textY, paint)

        // context: a few words either side, dimmed, below the reticle
        if (s.showContext) {
            val cs = size * 0.28f
            paint.textSize = cs
            paint.typeface = typeface(s, forceRegular = true)
            val before = (maxOf(0, chunk.start - 6) until chunk.start).joinToString(" ") { b.words[it] }
            val current = (chunk.start until chunk.end).joinToString(" ") { b.words[it] }
            val after = (chunk.end until minOf(b.size, chunk.end + 6)).joinToString(" ") { b.words[it] }
            val y = baseline + size * 0.45f + cs * 1.8f
            val cw = paint.measureText(current)
            val cx = pivotX - cw / 2f
            paint.color = fg; paint.alpha = 90
            canvas.drawText(before, cx - paint.measureText("$before "), y, paint)
            canvas.drawText(after, cx + cw + paint.measureText(" "), y, paint)
            paint.color = hi; paint.alpha = 160
            canvas.drawText(current, cx, y, paint)
            paint.alpha = 255
        }

        // footer: chapter + progress
        paint.typeface = Typeface.SANS_SERIF
        val small = 26f * scale
        paint.textSize = small
        val margin = 48f * scale
        if (s.showProgress) {
            val frac = if (b.size > 1) e.index / (b.size - 1f) else 0f
            val barY = height - margin
            line.color = fg; line.alpha = 50; line.strokeWidth = 6f * scale
            canvas.drawLine(margin, barY, width - margin, barY, line)
            line.color = hi; line.alpha = 200
            canvas.drawLine(margin, barY, margin + (width - 2 * margin) * frac, barY, line)
            paint.color = fg; paint.alpha = 120
            val ch = b.chapterTitles.getOrNull(b.chapterOf(e.index)).orEmpty()
            canvas.drawText(ch.take(80), margin, barY - small * 0.9f, paint)
            val pct = "${(frac * 100).toInt()}%  ·  ${s.wpm} wpm"
            canvas.drawText(pct, width - margin - paint.measureText(pct), barY - small * 0.9f, paint)
            paint.alpha = 255
        }
        if (!e.playing) {
            paint.color = fg; paint.alpha = 110
            val label = "❚❚  paused" + (controlUrl?.let { "   ·   $it" } ?: "")
            canvas.drawText(label, width - margin - paint.measureText(label), margin + small, paint)
            paint.alpha = 255
        }
    }

    private fun drawIdle(canvas: Canvas, fg: Int, hi: Int, scale: Float) {
        paint.typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        paint.textSize = 90f * scale
        val cx = width / 2f
        paint.color = fg
        val t1 = "tv"; val t2 = "S"; val t3 = "pritz"
        val w = paint.measureText(t1 + t2 + t3)
        var x = cx - w / 2f
        val y = height * 0.2f
        canvas.drawText(t1, x, y, paint); x += paint.measureText(t1)
        paint.color = hi; canvas.drawText(t2, x, y, paint); x += paint.measureText(t2)
        paint.color = fg; canvas.drawText(t3, x, y, paint)

        paint.typeface = Typeface.SANS_SERIF
        paint.textSize = 36f * scale
        val url = controlUrl
        val msg = if (url != null) "On your iPad, open  $url" else "Connect the stick to Wi-Fi to control it"
        canvas.drawText(msg, cx - paint.measureText(msg) / 2f, height * 0.3f, paint)
        if (url != null) {
            val side = (height * 0.5f).toInt()
            val bmp = qr ?: makeQr(url, side).also { qr = it }
            canvas.drawBitmap(bmp, cx - bmp.width / 2f, height * 0.36f, null)
        }
    }

    private fun makeQr(text: String, size: Int): Bitmap {
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.MARGIN to 2))
        val px = IntArray(m.width * m.height)
        for (y in 0 until m.height) for (x in 0 until m.width)
            px[y * m.width + x] = if (m[x, y]) Color.BLACK else Color.WHITE
        return Bitmap.createBitmap(px, m.width, m.height, Bitmap.Config.ARGB_8888)
    }

    private fun typeface(s: Settings, forceRegular: Boolean = false): Typeface {
        val family = when (s.font) {
            "serif" -> Typeface.SERIF
            "mono" -> Typeface.MONOSPACE
            else -> Typeface.SANS_SERIF
        }
        return Typeface.create(family, if (s.bold && !forceRegular) Typeface.BOLD else Typeface.NORMAL)
    }

    private fun color(c: String, fallback: Int) = runCatching { Color.parseColor(c) }.getOrDefault(fallback)
}

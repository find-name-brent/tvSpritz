package com.tvspritz.reader

object Timing {
    /** Delay in ms to show chunk [c]. [rampStep] counts chunks since play (0-based). */
    fun delayMs(book: TokenizedBook, c: Chunk, s: Settings, rampStep: Int): Long {
        val base = 60000.0 / s.wpm.coerceIn(30, 2000)
        var d: Double
        if (c.partCount > 1) {
            d = base * 0.9
        } else {
            d = 0.0
            for (i in c.start until c.end) {
                val len = book.words[i].length
                d += base * (1.0 + ((len - 8).coerceAtLeast(0) * 0.04).coerceAtMost(0.5))
            }
            // chunks of several words read a little faster than one-at-a-time
            if (c.wordCount > 1) d *= 0.9
        }
        val isLastPiece = c.part == c.partCount - 1
        if (isLastPiece) {
            val last = book.words[c.end - 1]
            when {
                Tokenizer.endsSentence(last) -> d += base * (s.sentencePause - 1.0)
                Tokenizer.endsClause(last) -> d += base * (s.commaPause - 1.0)
            }
            if (book.isParagraphEnd(c.end - 1)) d += base * s.paragraphPause
        }
        if (s.rampUp && rampStep < RAMP) d *= 1.0 + (RAMP - rampStep) * 0.25
        return d.toLong().coerceAtLeast(20)
    }

    const val RAMP = 4
}

package com.tvspritz.reader

/** One flash on screen: words [start, end), or one piece of a long word. */
data class Chunk(
    val start: Int,
    val end: Int,
    val text: String,
    val part: Int = 0,
    val partCount: Int = 1,
) {
    val wordCount get() = end - start
}

object Chunker {
    /**
     * Build the chunk at word [index] / piece [part].
     * Up to [wordsPerFlash] words, total length (with spaces) <= [maxChars],
     * never crossing a paragraph, and always breaking after a sentence end.
     * A single word longer than [maxChars] is split into hyphenated pieces.
     */
    fun chunkAt(book: TokenizedBook, index: Int, part: Int, wordsPerFlash: Int, maxChars: Int): Chunk? {
        if (index < 0 || index >= book.size) return null
        val max = maxChars.coerceAtLeast(4)
        val first = book.words[index]
        if (first.length > max) {
            val pieces = splitLong(first, max)
            val p = part.coerceIn(0, pieces.size - 1)
            return Chunk(index, index + 1, pieces[p], p, pieces.size)
        }
        val paraEnd = book.paragraphEnd(index)
        val sb = StringBuilder(first)
        var end = index + 1
        while (end < paraEnd && end - index < wordsPerFlash) {
            if (Tokenizer.endsSentence(book.words[end - 1])) break
            val w = book.words[end]
            if (sb.length + 1 + w.length > max) break
            sb.append(' ').append(w)
            end++
        }
        return Chunk(index, end, sb.toString())
    }

    fun splitLong(word: String, max: Int): List<String> {
        val pieces = ArrayList<String>()
        val step = max - 1
        var i = 0
        while (word.length - i > max) {
            pieces.add(word.substring(i, i + step) + "-")
            i += step
        }
        pieces.add(word.substring(i))
        return pieces
    }

    /** Position after [c] as (wordIndex, part). */
    fun next(c: Chunk): Pair<Int, Int> =
        if (c.part < c.partCount - 1) c.start to c.part + 1 else c.end to 0

    /**
     * Optimal recognition point: index of the char to highlight.
     * Single words use the classic Spritz table; multi-word chunks use ~35% of the width.
     */
    fun orp(text: String): Int {
        if (text.isEmpty()) return 0
        var lead = 0
        while (lead < text.length - 1 && !text[lead].isLetterOrDigit()) lead++
        var trail = text.length
        while (trail > lead + 1 && !text[trail - 1].isLetterOrDigit()) trail--
        val len = trail - lead
        val idx = if (text.indexOf(' ') < 0) {
            when {
                len <= 1 -> 0
                len <= 5 -> 1
                len <= 9 -> 2
                len <= 13 -> 3
                else -> 4
            }
        } else (len * 0.35).toInt()
        var p = (lead + idx).coerceIn(0, text.length - 1)
        if (text[p] == ' ' && p + 1 < text.length) p++
        return p
    }
}

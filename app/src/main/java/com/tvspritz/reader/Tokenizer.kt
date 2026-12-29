package com.tvspritz.reader

/**
 * Shared token rule (must match parsers.js `tokenize`):
 * a word is a maximal run of characters that are NOT JavaScript `\s` whitespace.
 * Paragraphs with zero words contribute nothing. Indices are global across the book.
 */
object Tokenizer {
    fun isJsWhitespace(c: Char): Boolean = when (c) {
        '\t', '\n', '\u000B', '\u000C', '\r', ' ', ' ', ' ',
        ' ', ' ', ' ', ' ', '　', '﻿' -> true
        else -> c in ' '..' '
    }

    fun words(paragraph: String): List<String> {
        val out = ArrayList<String>()
        var start = -1
        for (i in paragraph.indices) {
            if (isJsWhitespace(paragraph[i])) {
                if (start >= 0) { out.add(paragraph.substring(start, i)); start = -1 }
            } else if (start < 0) start = i
        }
        if (start >= 0) out.add(paragraph.substring(start))
        return out
    }

    fun tokenize(chapters: List<Chapter>): TokenizedBook {
        val words = ArrayList<String>()
        val paraStarts = ArrayList<Int>()
        val chapterStarts = IntArray(chapters.size)
        chapters.forEachIndexed { ci, ch ->
            chapterStarts[ci] = words.size
            for (p in ch.paragraphs) {
                val w = words(p)
                if (w.isEmpty()) continue
                paraStarts.add(words.size)
                words.addAll(w)
            }
        }
        val paraArr = paraStarts.toIntArray()
        val sentence = ArrayList<Int>()
        var pi = 0
        for (i in words.indices) {
            val isPara = pi < paraArr.size && paraArr[pi] == i
            if (isPara) pi++
            if (isPara || i == 0 || endsSentence(words[i - 1])) sentence.add(i)
        }
        return TokenizedBook(
            words.toTypedArray(), paraArr, chapterStarts,
            chapters.map { it.title }.toTypedArray(), sentence.toIntArray()
        )
    }

    private val closers = "\"'”’)]»*_"

    /** True if the word ends a sentence (.!?… possibly followed by quotes/brackets). */
    fun endsSentence(w: String): Boolean {
        var i = w.length - 1
        while (i >= 0 && closers.indexOf(w[i]) >= 0) i--
        if (i < 0) return false
        return w[i] == '.' || w[i] == '!' || w[i] == '?' || w[i] == '…'
    }

    fun endsClause(w: String): Boolean {
        var i = w.length - 1
        while (i >= 0 && closers.indexOf(w[i]) >= 0) i--
        if (i < 0) return false
        return w[i] == ',' || w[i] == ';' || w[i] == ':' || w[i] == '—' || w[i] == '–'
    }
}

data class Chapter(val title: String, val paragraphs: List<String>)

class TokenizedBook(
    val words: Array<String>,
    val paraStarts: IntArray,
    val chapterStarts: IntArray,
    val chapterTitles: Array<String>,
    val sentenceStarts: IntArray,
) {
    val size get() = words.size

    /** Index into [arr] of the last element <= i (arr sorted ascending), or -1. */
    fun floorIdx(arr: IntArray, i: Int): Int {
        var lo = 0; var hi = arr.size - 1; var ans = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (arr[mid] <= i) { ans = mid; lo = mid + 1 } else hi = mid - 1
        }
        return ans
    }

    fun chapterOf(i: Int) = floorIdx(chapterStarts, i).coerceAtLeast(0)

    /** Exclusive end of the paragraph containing word i. */
    fun paragraphEnd(i: Int): Int {
        val p = floorIdx(paraStarts, i)
        return if (p + 1 < paraStarts.size) paraStarts[p + 1] else words.size
    }

    fun isParagraphEnd(i: Int) = paragraphEnd(i) == i + 1

    fun boundaries(unit: String): IntArray = when (unit) {
        "sentence" -> sentenceStarts
        "paragraph" -> paraStarts
        "chapter" -> chapterStarts
        else -> IntArray(0)
    }

    /**
     * Move by [delta] units from word [i]. Going back from the middle of a unit
     * first returns to the unit's start (like a music player's "previous").
     */
    fun jump(i: Int, delta: Int, unit: String): Int {
        if (words.isEmpty()) return 0
        if (unit == "word") return (i + delta).coerceIn(0, words.size - 1)
        val b = boundaries(unit)
        if (b.isEmpty()) return i
        var k = floorIdx(b, i).coerceAtLeast(0)
        if (delta < 0) {
            var steps = -delta
            if (i - b[k] > 1) steps-- // mid-unit: first step goes to its start
            k = (k - steps).coerceAtLeast(0)
        } else {
            k = (k + delta).coerceAtMost(b.size - 1)
        }
        return b[k].coerceIn(0, words.size - 1)
    }
}

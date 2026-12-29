package com.tvspritz.reader

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ReaderTest {
    private fun book(vararg paras: String) = Tokenizer.tokenize(listOf(Chapter("c", paras.toList())))

    @Test fun parityWithBrowserTokenizer() {
        val f = listOf(File("../tools/parity-expected.json"), File("tools/parity-expected.json")).first { it.exists() }
        val j = JSONObject(f.readText())
        val samples = j.getJSONArray("samples")
        for (i in 0 until samples.length()) {
            val s = samples.getJSONObject(i)
            val expected = s.getJSONArray("tokens").let { a -> (0 until a.length()).map { a.getString(it) } }
            assertEquals("raw sample $i", expected, Tokenizer.words(s.getString("raw")))
            assertEquals("normalized sample $i", expected, Tokenizer.words(s.getString("normalized")))
        }
        val chs = j.getJSONObject("book").getJSONArray("chapters")
        val chapters = (0 until chs.length()).map { k ->
            val c = chs.getJSONObject(k); val ps = c.getJSONArray("paragraphs")
            Chapter(c.getString("title"), (0 until ps.length()).map { ps.getString(it) })
        }
        assertEquals(j.getJSONObject("book").getInt("total"), Tokenizer.tokenize(chapters).size)
    }

    /** The tablet's own engine (engine.js) must flash the same text for the same time as the TV. */
    @Test fun parityWithTabletEngine() {
        val f = listOf(File("../tools/parity-expected.json"), File("tools/parity-expected.json")).first { it.exists() }
        val j = JSONObject(f.readText())
        val chs = j.getJSONObject("book").getJSONArray("chapters")
        val b = Tokenizer.tokenize((0 until chs.length()).map { k ->
            val c = chs.getJSONObject(k); val ps = c.getJSONArray("paragraphs")
            Chapter(c.getString("title"), (0 until ps.length()).map { ps.getString(it) })
        })
        val runs = j.getJSONArray("flashes")
        for (r in 0 until runs.length()) {
            val run = runs.getJSONObject(r)
            val s = Settings().also { it.merge(run.getJSONObject("settings")) }
            val list = run.getJSONArray("list")
            var pos = 0 to 0
            for (n in 0 until list.length()) {
                val c = Chunker.chunkAt(b, pos.first, pos.second, s.wordsPerFlash, s.maxChars)!!
                val e = list.getJSONArray(n)
                assertEquals("run $r flash $n",
                    listOf(e.getInt(0), e.getInt(1), e.getString(2), e.getInt(3), e.getLong(4)),
                    listOf(c.start, c.end, c.text, Chunker.orp(c.text), Timing.delayMs(b, c, s, n)))
                pos = Chunker.next(c)
            }
            assertEquals(b.size, pos.first)
        }
    }

    @Test fun boundaries() {
        val b = Tokenizer.tokenize(listOf(
            Chapter("one", listOf("A b. C d!", "", "E f")),
            Chapter("two", listOf("G \"h.\" I")),
        ))
        assertEquals(9, b.size)
        assertEquals(listOf(0, 4, 6), b.paraStarts.toList())
        assertEquals(listOf(0, 6), b.chapterStarts.toList())
        assertEquals(listOf(0, 2, 4, 6, 8), b.sentenceStarts.toList())
        assertEquals(1, b.chapterOf(7))
        assertEquals(4, b.paragraphEnd(1))
    }

    @Test fun jumps() {
        val b = book("One two three. Four five six. Seven eight.", "Nine ten.")
        // forward
        assertEquals(3, b.jump(0, 1, "sentence"))
        assertEquals(8, b.jump(0, 1, "paragraph"))
        // back from mid-sentence goes to sentence start first
        assertEquals(3, b.jump(5, -1, "sentence"))
        // back from (near) sentence start goes to previous sentence
        assertEquals(0, b.jump(3, -1, "sentence"))
        assertEquals(0, b.jump(0, -1, "sentence"))
        assertEquals(7, b.jump(2, 5, "word"))
    }

    @Test fun chunkingRespectsLimits() {
        val b = book("aa bb cc dd ee. ff gg", "hh")
        var c = Chunker.chunkAt(b, 0, 0, 3, 20)!!
        assertEquals("aa bb cc", c.text)
        c = Chunker.chunkAt(b, 0, 0, 5, 7)!!
        assertEquals("aa bb", c.text) // 8 chars would exceed 7
        // stops after sentence end
        c = Chunker.chunkAt(b, 3, 0, 5, 40)!!
        assertEquals("dd ee.", c.text)
        // never crosses a paragraph
        c = Chunker.chunkAt(b, 5, 0, 5, 40)!!
        assertEquals("ff gg", c.text)
        assertEquals(7, c.end)
    }

    @Test fun longWordsSplit() {
        val b = book("x supercalifragilistic y")
        val c0 = Chunker.chunkAt(b, 1, 0, 1, 8)!!
        assertEquals(3, c0.partCount)
        assertEquals("superca-", c0.text)
        assertTrue(c0.text.length <= 8)
        val (i1, p1) = Chunker.next(c0)
        assertEquals(1 to 1, i1 to p1)
        val c2 = Chunker.chunkAt(b, 1, 2, 1, 8)!!
        assertEquals("listic", c2.text)
        assertEquals(2 to 0, Chunker.next(c2))
        val joined = (0 until 3).joinToString("") { Chunker.chunkAt(b, 1, it, 1, 8)!!.text.removeSuffix("-") }
        assertEquals("supercalifragilistic", joined)
    }

    @Test fun orp() {
        assertEquals(0, Chunker.orp("a"))
        assertEquals(1, Chunker.orp("word"))
        assertEquals(2, Chunker.orp("reading"))
        assertEquals(3, Chunker.orp("\"reading")) // leading quote skipped
        assertEquals(4, Chunker.orp("extraordinarily"))
        val multi = "the quick fox"
        val p = Chunker.orp(multi)
        assertTrue(multi[p] != ' ')
    }

    @Test fun fitShrinksOnlyWhenTooWide() {
        assertEquals(1f, Fit.scale(100f, 200f, 100f, 200f), 0f)
        assertEquals(0.5f, Fit.scale(100f, 400f, 100f, 200f), 0f) // right side overflows
        assertEquals(0.25f, Fit.scale(400f, 400f, 100f, 200f), 0f) // tighter side wins
    }

    @Test fun timing() {
        val b = book("Hello, world. Again", "Para")
        val s = Settings(wpm = 600, rampUp = false) // 100 ms per word
        val d = { i: Int -> Timing.delayMs(b, Chunker.chunkAt(b, i, 0, 1, 20)!!, s, 10) }
        assertEquals(150L, d(0))                    // comma
        assertEquals(220L, d(1))                    // sentence end
        assertEquals(100L + 200L, d(2))             // paragraph end, +2.0
        val ramped = Timing.delayMs(b, Chunker.chunkAt(b, 2, 0, 1, 20)!!, s.copy(rampUp = true), 0)
        assertTrue(ramped > d(2))
    }
}

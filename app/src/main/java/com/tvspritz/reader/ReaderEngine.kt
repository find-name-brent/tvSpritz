package com.tvspritz.reader

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.tvspritz.book.BookStore
import org.json.JSONObject

/** Holds the open book, position and play state. All methods must run on the main thread. */
class ReaderEngine(private val store: BookStore) {
    fun interface Listener { fun onChanged(engine: ReaderEngine) }

    private val handler = Handler(Looper.getMainLooper())
    private val listeners = LinkedHashSet<Listener>()

    val settings: Settings = store.loadSettings()
    var bookId: String? = null; private set
    var title: String = ""; private set
    var author: String = ""; private set
    var book: TokenizedBook? = null; private set
    var index = 0; private set
    var part = 0; private set
    var playing = false; private set
    var chunk: Chunk? = null; private set

    private var rampStep = 0
    private var lastSave = 0L

    fun addListener(l: Listener) { listeners.add(l); l.onChanged(this) }
    fun removeListener(l: Listener) { listeners.remove(l) }
    private fun notifyChanged() = listeners.toList().forEach { it.onChanged(this) }

    fun restoreLast() { store.lastBook()?.let { open(it) } }

    fun open(id: String): Boolean {
        val loaded = store.load(id) ?: return false
        pause()
        bookId = id
        title = loaded.first
        author = loaded.second
        book = Tokenizer.tokenize(loaded.third)
        store.setLastBook(id)
        index = store.position(id).coerceIn(0, (book!!.size - 1).coerceAtLeast(0))
        part = 0
        rebuild()
        notifyChanged()
        return true
    }

    fun close(id: String) {
        if (bookId != id) return
        pause(); bookId = null; book = null; chunk = null; index = 0; title = ""
        notifyChanged()
    }

    fun play() {
        val b = book ?: return
        if (playing) return
        if (index >= b.size - 1 && chunk?.end == b.size) { index = 0; part = 0; rebuild() }
        playing = true
        rampStep = 0
        schedule()
        notifyChanged()
    }

    fun pause() {
        if (!playing) return
        playing = false
        handler.removeCallbacks(step)
        persist(force = true)
        notifyChanged()
    }

    fun toggle() = if (playing) pause() else play()

    fun seek(i: Int) {
        val b = book ?: return
        index = i.coerceIn(0, b.size - 1); part = 0
        rebuild()
        restartTimer()
        persist(force = true)
        notifyChanged()
    }

    fun jump(delta: Int, unit: String) {
        val b = book ?: return
        seek(b.jump(index, delta, unit))
    }

    fun updateSettings(j: JSONObject) {
        settings.merge(j)
        store.saveSettings(settings)
        if (chunk?.partCount ?: 1 > 1) part = 0
        rebuild()
        notifyChanged()
    }

    private fun rebuild() {
        val b = book ?: run { chunk = null; return }
        chunk = Chunker.chunkAt(b, index, part, settings.wordsPerFlash, settings.maxChars)
    }

    private fun restartTimer() {
        if (!playing) return
        handler.removeCallbacks(step)
        rampStep = 0
        schedule()
    }

    private fun schedule() {
        val b = book ?: return
        val c = chunk ?: return
        handler.postDelayed(step, Timing.delayMs(b, c, settings, rampStep))
    }

    private val step = object : Runnable {
        override fun run() {
            val b = book ?: return
            val c = chunk ?: return
            if (!playing) return
            val (ni, np) = Chunker.next(c)
            if (ni >= b.size) {
                playing = false
                persist(force = true)
                notifyChanged()
                return
            }
            index = ni; part = np
            rampStep++
            rebuild()
            persist(force = false)
            schedule()
            notifyChanged()
        }
    }

    private fun persist(force: Boolean) {
        val id = bookId ?: return
        val now = SystemClock.elapsedRealtime()
        if (force || now - lastSave > 5000) {
            lastSave = now
            store.savePosition(id, index)
        }
    }

    fun stateJson(): JSONObject {
        val b = book
        val j = JSONObject()
            .put("type", "state")
            .put("bookId", bookId ?: JSONObject.NULL)
            .put("title", title)
            .put("index", index)
            .put("chunkEnd", chunk?.end ?: index)
            .put("chunkText", chunk?.text ?: "")
            .put("playing", playing)
            .put("total", b?.size ?: 0)
            .put("chapter", if (b != null) b.chapterOf(index) else 0)
            .put("settings", settings.toJson())
        return j
    }
}

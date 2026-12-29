package com.tvspritz

import android.app.Application
import com.tvspritz.book.BookStore
import com.tvspritz.reader.ReaderEngine

class SpritzApp : Application() {
    lateinit var store: BookStore; private set
    lateinit var engine: ReaderEngine; private set
    @Volatile var activityVisible = false

    override fun onCreate() {
        super.onCreate()
        store = BookStore(this)
        engine = ReaderEngine(store)
        engine.restoreLast()
    }

    /** Port the control server is listening on, or 0 while it isn't. Main thread only. */
    var port = 0
        set(v) { field = v; onPortChanged?.invoke() }
    var onPortChanged: (() -> Unit)? = null

    companion object {
        /** Tried in order; other apps on the stick may already be using some of them. */
        val PORTS = listOf(8080, 8090, 8765, 18080)
    }
}

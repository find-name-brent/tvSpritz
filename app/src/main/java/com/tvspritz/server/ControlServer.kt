package com.tvspritz.server

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.tvspritz.book.BookStore
import com.tvspritz.reader.ReaderEngine
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoWSD
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.FileInputStream
import java.io.IOException
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Serves the iPad controller (assets/web), a small JSON API, and a WebSocket at /ws.
 * Engine access is always marshalled onto the main thread.
 */
class ControlServer(
    private val context: Context,
    port: Int,
    private val store: BookStore,
    private val engine: ReaderEngine,
    private val onRemoteCommand: (String) -> Unit,
) : NanoWSD(port) {

    private val main = Handler(Looper.getMainLooper())
    private val sockets = CopyOnWriteArraySet<Socket>()
    private val sender = Executors.newSingleThreadExecutor()
    @Volatile private var lastState: String = "{}"
    private var lastBroadcast = 0L
    private var pendingBroadcast = false

    private val engineListener = ReaderEngine.Listener { e ->
        lastState = e.stateJson().toString()
        scheduleBroadcast()
    }

    fun startServer() {
        start(0, false) // no socket read timeout, so idle WebSockets stay open
        main.post { engine.addListener(engineListener) } // only once the port is ours
        Log.i(TAG, "listening on $listeningPort")
    }

    fun stopServer() {
        main.post { engine.removeListener(engineListener) }
        sockets.forEach { runCatching { it.close(WebSocketFrame.CloseCode.GoingAway, "bye", false) } }
        stop()
        sender.shutdown()
    }

    // ---- broadcast, throttled to ~10 Hz on the main thread ----
    private fun scheduleBroadcast() {
        if (pendingBroadcast) return
        val wait = (100 - (System.currentTimeMillis() - lastBroadcast)).coerceAtLeast(0)
        pendingBroadcast = true
        main.postDelayed({
            pendingBroadcast = false
            if (sender.isShutdown) return@postDelayed
            lastBroadcast = System.currentTimeMillis()
            val msg = lastState
            sender.execute { sockets.forEach { s -> runCatching { s.send(msg) }.onFailure { sockets.remove(s) } } }
        }, wait)
    }

    private fun <T> onMain(block: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        var result: Result<T>? = null
        val latch = CountDownLatch(1)
        main.post { result = runCatching(block); latch.countDown() }
        latch.await(5, TimeUnit.SECONDS)
        return (result ?: Result.failure(IllegalStateException("timeout"))).getOrThrow()
    }

    // ---- WebSocket ----
    override fun openWebSocket(handshake: IHTTPSession): WebSocket = Socket(handshake)

    inner class Socket(h: IHTTPSession) : WebSocket(h) {
        override fun onOpen() {
            sockets.add(this)
            val msg = onMain { engine.stateJson().toString() }
            sender.execute { runCatching { send(msg) } }
        }

        override fun onClose(code: WebSocketFrame.CloseCode?, reason: String?, remote: Boolean) {
            sockets.remove(this)
        }

        override fun onMessage(frame: WebSocketFrame) {
            val j = runCatching { JSONObject(frame.textPayload) }.getOrNull() ?: return
            val cmd = j.optString("cmd")
            main.post { handle(cmd, j) }
        }

        override fun onPong(frame: WebSocketFrame?) {}
        override fun onException(e: IOException?) { sockets.remove(this) }
    }

    private fun handle(cmd: String, j: JSONObject) {
        when (cmd) {
            "play" -> engine.play()
            "pause" -> engine.pause()
            "toggle" -> engine.toggle()
            "seek" -> engine.seek(j.optInt("index"))
            "jump" -> engine.jump(j.optInt("delta", 1), j.optString("unit", "sentence"))
            "open" -> engine.open(j.optString("bookId"))
            "settings" -> j.optJSONObject("settings")?.let { engine.updateSettings(it) }
            "ping" -> {}
            else -> return
        }
        // quiet: the iPad is reading on its own, so don't bring the TV app to the front
        if (!j.optBoolean("quiet")) onRemoteCommand(cmd)
    }

    // ---- HTTP ----
    override fun serveHttp(session: IHTTPSession): Response = try {
        route(session)
    } catch (e: Exception) {
        Log.e(TAG, "request failed", e)
        json(Response.Status.INTERNAL_ERROR, JSONObject().put("error", e.message ?: "error").toString())
    }

    private fun route(s: IHTTPSession): Response {
        val uri = s.uri
        val m = s.method
        if (uri.startsWith("/api/")) {
            return when {
                uri == "/api/books" && m == Method.GET ->
                    json(Response.Status.OK, store.list().toString())
                uri == "/api/books" && m == Method.POST -> {
                    val body = readBody(s)
                    val meta = store.add(JSONObject(body))
                    json(Response.Status.OK, meta.toString())
                }
                uri.startsWith("/api/books/") && m == Method.GET -> {
                    val f = store.file(uri.removePrefix("/api/books/"))
                        ?: return json(Response.Status.NOT_FOUND, "{\"error\":\"not found\"}")
                    newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8",
                        FileInputStream(f), f.length())
                }
                uri.startsWith("/api/books/") && m == Method.DELETE -> {
                    val id = uri.removePrefix("/api/books/")
                    onMain { engine.close(id) }
                    store.delete(id)
                    json(Response.Status.OK, "{\"ok\":true}")
                }
                uri == "/api/state" -> json(Response.Status.OK, onMain { engine.stateJson().toString() })
                else -> json(Response.Status.NOT_FOUND, "{\"error\":\"no route\"}")
            }
        }
        return serveAsset(uri)
    }

    private fun readBody(s: IHTTPSession): String {
        val len = s.headers["content-length"]?.toLongOrNull()
            ?: throw IllegalArgumentException("content-length required")
        require(len <= 64L * 1024 * 1024) { "body too large" }
        val out = ByteArrayOutputStream(len.toInt())
        val buf = ByteArray(64 * 1024)
        var left = len
        val input = s.inputStream
        while (left > 0) {
            val n = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
            if (n < 0) break
            out.write(buf, 0, n); left -= n
        }
        return out.toString("UTF-8")
    }

    private fun serveAsset(uri: String): Response {
        var path = uri.trimStart('/').ifEmpty { "index.html" }
        if (path.contains("..")) return json(Response.Status.FORBIDDEN, "{}")
        if (path.endsWith("/")) path += "index.html"
        return try {
            val am = context.assets
            val bytes = am.open("web/$path").use { it.readBytes() }
            val r = newFixedLengthResponse(Response.Status.OK, mime(path), bytes.inputStream(), bytes.size.toLong())
            r.addHeader("Cache-Control", if (path.startsWith("vendor/") || path.startsWith("fonts/")) "max-age=86400" else "no-cache")
            r
        } catch (e: IOException) {
            newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Not found: $path")
        }
    }

    private fun mime(p: String) = when (p.substringAfterLast('.').lowercase()) {
        "html" -> "text/html; charset=utf-8"
        "js", "mjs" -> "application/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "json" -> "application/json; charset=utf-8"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "woff2" -> "font/woff2"
        else -> "application/octet-stream"
    }

    private fun json(status: Response.Status, body: String): Response =
        newFixedLengthResponse(status, "application/json; charset=utf-8", body)

    companion object { const val TAG = "tvSpritz" }
}

private typealias Response = NanoHTTPD.Response
private typealias Method = NanoHTTPD.Method
private typealias IHTTPSession = NanoHTTPD.IHTTPSession

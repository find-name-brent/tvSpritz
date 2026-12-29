package com.tvspritz.book

import android.content.Context
import com.tvspritz.reader.Chapter
import com.tvspritz.reader.Settings
import com.tvspritz.reader.Tokenizer
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Books are JSON files in filesDir/books; metadata, positions and settings live in prefs. */
class BookStore(context: Context) {
    private val dir = File(context.filesDir, "books").apply { mkdirs() }
    private val prefs = context.getSharedPreferences("tvspritz", Context.MODE_PRIVATE)

    @Synchronized
    fun list(): JSONArray {
        val arr = JSONArray(prefs.getString("books", "[]"))
        for (i in 0 until arr.length()) {
            val b = arr.getJSONObject(i)
            b.put("position", position(b.getString("id")))
        }
        return arr
    }

    /** Validate + store an uploaded book. Returns its metadata. */
    @Synchronized
    fun add(raw: JSONObject): JSONObject {
        val chaptersJson = raw.getJSONArray("chapters")
        val chapters = parseChapters(chaptersJson)
        val words = chapters.sumOf { c -> c.paragraphs.sumOf { Tokenizer.words(it).size } }
        require(words > 0) { "Book has no text" }
        val id = "b" + System.currentTimeMillis().toString(36)
        val title = raw.optString("title").ifBlank { "Untitled" }
        val author = raw.optString("author")
        val book = JSONObject().put("id", id).put("title", title).put("author", author)
            .put("chapters", chaptersJson)
        File(dir, "$id.json").writeText(book.toString(), Charsets.UTF_8)
        val meta = JSONObject().put("id", id).put("title", title).put("author", author)
            .put("words", words).put("chapters", chapters.size)
            .put("format", raw.optString("format")).put("added", System.currentTimeMillis())
        val arr = JSONArray(prefs.getString("books", "[]")).put(meta)
        prefs.edit().putString("books", arr.toString()).apply()
        return meta
    }

    @Synchronized
    fun delete(id: String): Boolean {
        val arr = JSONArray(prefs.getString("books", "[]"))
        val out = JSONArray()
        var found = false
        for (i in 0 until arr.length()) {
            val b = arr.getJSONObject(i)
            if (b.getString("id") == id) found = true else out.put(b)
        }
        File(dir, "$id.json").delete()
        prefs.edit().putString("books", out.toString()).remove("pos_$id").apply()
        if (lastBook() == id) prefs.edit().remove("last").apply()
        return found
    }

    fun file(id: String): File? {
        if (!id.matches(Regex("[a-z0-9]+"))) return null
        return File(dir, "$id.json").takeIf { it.exists() }
    }

    fun load(id: String): Triple<String, String, List<Chapter>>? {
        val f = file(id) ?: return null
        val j = JSONObject(f.readText(Charsets.UTF_8))
        return Triple(j.optString("title"), j.optString("author"), parseChapters(j.getJSONArray("chapters")))
    }

    fun position(id: String) = prefs.getInt("pos_$id", 0)
    fun savePosition(id: String, index: Int) = prefs.edit().putInt("pos_$id", index).apply()
    fun port(): Int? = prefs.getInt("port", 0).takeIf { it > 0 }
    fun savePort(port: Int) = prefs.edit().putInt("port", port).apply()
    fun lastBook(): String? = prefs.getString("last", null)
    fun setLastBook(id: String) = prefs.edit().putString("last", id).apply()

    fun loadSettings(): Settings = Settings().also { s ->
        prefs.getString("settings", null)?.let { runCatching { s.merge(JSONObject(it)) } }
    }

    fun saveSettings(s: Settings) = prefs.edit().putString("settings", s.toJson().toString()).apply()

    private fun parseChapters(arr: JSONArray): List<Chapter> = (0 until arr.length()).map { i ->
        val c = arr.getJSONObject(i)
        val ps = c.getJSONArray("paragraphs")
        Chapter(c.optString("title", "Chapter ${i + 1}"), (0 until ps.length()).map { ps.getString(it) })
    }
}

package com.tvspritz.reader

import org.json.JSONObject

data class Settings(
    var wpm: Int = 300,
    var fontSize: Int = 300,
    var wordsPerFlash: Int = 1,
    var maxChars: Int = 16,
    var sentencePause: Double = 2.2,
    var commaPause: Double = 1.5,
    var paragraphPause: Double = 2.0,
    var rampUp: Boolean = true,
    var highlightColor: String = "#FF3B30",
    var textColor: String = "#F2F2F2",
    var bgColor: String = "#000000",
    var font: String = "sans",
    var bold: Boolean = false,
    var verticalOffset: Int = 0,
    var pivotPos: Int = 45,
    var showGuides: Boolean = true,
    var showContext: Boolean = false,
    var showProgress: Boolean = true,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("wpm", wpm).put("fontSize", fontSize)
        .put("wordsPerFlash", wordsPerFlash).put("maxChars", maxChars)
        .put("sentencePause", sentencePause).put("commaPause", commaPause)
        .put("paragraphPause", paragraphPause).put("rampUp", rampUp)
        .put("highlightColor", highlightColor).put("textColor", textColor)
        .put("bgColor", bgColor).put("font", font).put("bold", bold)
        .put("verticalOffset", verticalOffset).put("pivotPos", pivotPos)
        .put("showGuides", showGuides).put("showContext", showContext)
        .put("showProgress", showProgress)

    /** Merge any keys present in [j], clamping to sane ranges. */
    fun merge(j: JSONObject) {
        if (j.has("wpm")) wpm = j.getInt("wpm").coerceIn(50, 1500)
        if (j.has("fontSize")) fontSize = j.getInt("fontSize").coerceIn(20, 400)
        if (j.has("wordsPerFlash")) wordsPerFlash = j.getInt("wordsPerFlash").coerceIn(1, 8)
        if (j.has("maxChars")) maxChars = j.getInt("maxChars").coerceIn(5, 60)
        if (j.has("sentencePause")) sentencePause = j.getDouble("sentencePause").coerceIn(1.0, 5.0)
        if (j.has("commaPause")) commaPause = j.getDouble("commaPause").coerceIn(1.0, 4.0)
        if (j.has("paragraphPause")) paragraphPause = j.getDouble("paragraphPause").coerceIn(0.0, 6.0)
        if (j.has("rampUp")) rampUp = j.getBoolean("rampUp")
        if (j.has("highlightColor")) highlightColor = j.getString("highlightColor")
        if (j.has("textColor")) textColor = j.getString("textColor")
        if (j.has("bgColor")) bgColor = j.getString("bgColor")
        if (j.has("font")) font = j.getString("font")
        if (j.has("bold")) bold = j.getBoolean("bold")
        if (j.has("verticalOffset")) verticalOffset = j.getInt("verticalOffset").coerceIn(-45, 45)
        if (j.has("pivotPos")) pivotPos = j.getInt("pivotPos").coerceIn(15, 85)
        if (j.has("showGuides")) showGuides = j.getBoolean("showGuides")
        if (j.has("showContext")) showContext = j.getBoolean("showContext")
        if (j.has("showProgress")) showProgress = j.getBoolean("showProgress")
    }
}

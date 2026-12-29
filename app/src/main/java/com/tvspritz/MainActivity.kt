package com.tvspritz

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import com.tvspritz.ui.SpritzView

class MainActivity : Activity() {
    private lateinit var view: SpritzView
    private val app get() = application as SpritzApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        view = SpritzView(this)
        setContentView(view)
        startForegroundService(Intent(this, ServerService::class.java))
    }

    override fun onResume() {
        super.onResume()
        app.activityVisible = true
        hideSystemUi()
        view.controlUrl = Net.controlUrl(app.port)
        app.onPortChanged = { view.controlUrl = Net.controlUrl(app.port) }
        app.engine.addListener(view)
    }

    override fun onPause() {
        app.engine.removeListener(view)
        app.onPortChanged = null
        app.activityVisible = false
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    @Suppress("DEPRECATION")
    private fun hideSystemUi() {
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
    }
}

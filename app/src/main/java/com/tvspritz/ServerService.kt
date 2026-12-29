package com.tvspritz

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.IBinder
import android.util.Log
import com.tvspritz.server.ControlServer

/** Foreground service that keeps the control server alive. */
class ServerService : Service() {
    private var server: ControlServer? = null

    override fun onCreate() {
        super.onCreate()
        val app = application as SpritzApp
        startForeground(1, notification())
        // the port that worked last time goes first, so the address on the iPad stays the same
        for (port in (listOfNotNull(app.store.port()) + SpritzApp.PORTS).distinct()) if (tryStart(app, port)) break
        if (server == null) Log.e(ControlServer.TAG, "no free port")
        getSystemService(NotificationManager::class.java).notify(1, notification())
    }

    private fun tryStart(app: SpritzApp, port: Int): Boolean {
        val s = ControlServer(this, port, app.store, app.engine) { cmd ->
            // bring the reader to the front when the iPad starts reading
            if ((cmd == "play" || cmd == "toggle" || cmd == "open") && !app.activityVisible) {
                startActivity(Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            }
        }
        try {
            s.startServer(); server = s
            app.store.savePort(port); app.port = port
            return true
        } catch (e: Exception) {
            Log.w(ControlServer.TAG, "port $port unavailable: ${e.message}")
            s.stopServer()
            return false
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    override fun onDestroy() {
        server?.stopServer()
        server = null
        (application as SpritzApp).port = 0
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun notification(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("server", "Control server", NotificationManager.IMPORTANCE_LOW))
        val pi = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, "server")
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("tvSpritz")
            .setContentText(Net.controlUrl((application as SpritzApp).port) ?: "Control server running")
            .setContentIntent(pi)
            .setOngoing(true)
            .build()
    }
}

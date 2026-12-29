package com.tvspritz

import java.net.Inet4Address
import java.net.NetworkInterface

object Net {
    /** Best-guess LAN IPv4 address (wlan/eth), or null. */
    fun lanAddress(): String? = runCatching {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback }
            .sortedBy { if (it.name.startsWith("wlan") || it.name.startsWith("eth")) 0 else 1 }
            .flatMap { it.inetAddresses.toList() }
            .filterIsInstance<Inet4Address>()
            .firstOrNull { !it.isLoopbackAddress && it.isSiteLocalAddress }
            ?.hostAddress
    }.getOrNull()

    fun controlUrl(port: Int): String? = if (port == 0) null else lanAddress()?.let { "http://$it:$port" }
}

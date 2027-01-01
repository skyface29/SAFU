package ru.student.safuhub.feature.mail

import java.util.Locale

internal data class MailEndpoint private constructor(val host: String, val port: Int) {
    val credentialKey: String get() = "mail/$host:$port"
    val supportsXimss: Boolean get() = host == DEFAULT_HOST && port == DEFAULT_PORT

    companion object {
        const val DEFAULT_HOST = "edu.narfu.ru"
        const val DEFAULT_PORT = 993
        private val label = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")

        fun parse(hostInput: String, port: Int): MailEndpoint? {
            val host = hostInput.trim().lowercase(Locale.ROOT)
            if (port !in 1..65535 || host.length !in 1..253 ||
                (!host.endsWith(".narfu.ru") && host != "narfu.ru") ||
                !host.split('.').all(label::matches)) return null
            return MailEndpoint(host, port)
        }
    }
}

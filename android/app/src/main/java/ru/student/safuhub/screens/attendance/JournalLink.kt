package ru.student.safuhub.screens.attendance

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import ru.student.safuhub.feature.attendance.JournalCrypto
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Group codes grant write access: keep them out of links, local reports, logs and backups. */
internal object JournalLink {
    private const val alias = "arktika.attendance.link.v1"
    private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "attendance-link"))

    fun hasLink(context: Context) = file(context).baseFile.isFile

    @Synchronized private fun key(create: Boolean): SecretKey? {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = store.getKey(alias, null) as? SecretKey
        if (existing != null || !create) return existing
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
            generateKey()
        }
    }

    fun store(context: Context, code: String, role: String) {
        try {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, key(true) ?: return)
            val raw = c.iv + c.doFinal("$code\n$role".toByteArray())
            val file = file(context)
            val sink = file.startWrite()
            try { sink.write(raw); file.finishWrite(sink) }
            catch (_: Exception) { file.failWrite(sink) }
        } catch (_: Exception) { /* Devices without a usable keystore keep the group in this screen only. */ }
    }

    fun load(context: Context): Pair<String, String>? = try {
        val file = file(context)
        if (file.baseFile.length() !in 28L..256L) null else {
            val raw = file.readFully()
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, key(false) ?: error("key absent"), GCMParameterSpec(128, raw, 0, 12))
            val fields = c.doFinal(raw, 12, raw.size - 12).decodeToString().split('\n')
            if (fields.size != 2 || JournalCrypto.normalize(fields[0]).length != 15 ||
                fields[1] !in listOf("Староста", "Зам старосты", "Куратор")) null else fields[0] to fields[1]
        }
    } catch (_: Exception) { null }

    fun clear(context: Context) = file(context).delete()
}

package ru.student.safuhub.feature.attendance

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.Locale
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.abs
import kotlin.math.max

internal enum class JournalMark(val wire: String, val symbol: String, val title: String) {
    PRESENT("p", "+", "Был"), ABSENT("a", "−", "Не был"), EXCUSED("e", "У", "Уважительная"),
    LATE("l", "О", "Опоздал"), CREDIT("r", "П", "Перезачёт");

    companion object {
        fun of(value: String) = entries.firstOrNull { it.wire == value }
    }
}

internal object JournalSwipe {
    private fun direction(x: Float, y: Float): JournalMark? {
        val ax = abs(x)
        val ay = abs(y)
        if (max(ax, ay) < 24f) return null
        if (ax >= ay * 1.16f) return if (x > 0) JournalMark.PRESENT else JournalMark.ABSENT
        if (ay >= ax * 1.16f) return if (y < 0) JournalMark.EXCUSED else JournalMark.LATE
        return null
    }

    /** All values are density-independent; a diagonal or very short gesture is ignored. */
    fun decide(x: Float, y: Float, predictedX: Float = x, predictedY: Float = y): JournalMark? {
        val d = direction(x, y) ?: return null
        val distance = max(abs(x), abs(y))
        return d.takeIf {
            distance >= 105f || (distance >= 38f &&
                direction(predictedX, predictedY) == d && max(abs(predictedX), abs(predictedY)) >= 205f)
        }
    }
}

internal object JournalCrypto {
    private const val CODE = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    private const val ID = "abcdefghjklmnpqrstuvwxyz23456789"
    private const val SALT = "arktika-otmetki-v1"
    private val random = SecureRandom()

    fun normalize(code: String) = code.take(160).uppercase(Locale.ROOT)
        .replace('0', 'O').replace('1', 'I').filter { it in CODE }

    private fun hmac(key: ByteArray, input: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }.doFinal(input)

    private fun hkdf(secret: String, info: String, size: Int): ByteArray {
        // Outputs never exceed one HKDF SHA-256 block.
        require(size in 1..32)
        val prk = hmac(SALT.toByteArray(), secret.toByteArray())
        return hmac(prk, info.toByteArray() + byteArrayOf(1)).copyOf(size)
    }

    private fun id(bytes: ByteArray, length: Int): String = buildString {
        var bits = 0
        var value = 0
        for (b in bytes) {
            value = (value shl 8) or (b.toInt() and 255)
            bits += 8
            while (bits >= 5) {
                append(ID[(value ushr (bits - 5)) and 31])
                bits -= 5
            }
            value = value and ((1 shl bits) - 1)
        }
    }.take(length)

    private fun encode(data: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(data)

    class Group(val gid: String, val write: String, val key: ByteArray)
    class Student(val tag: String, val key: ByteArray)

    fun group(code: String): Group {
        val c = normalize(code)
        require(c.length == 15)
        return Group(id(hkdf(c, "gid", 10), 16), encode(hkdf(c, "write", 24)), hkdf(c, "key", 32))
    }

    fun student(gid: String, token: String): Student {
        val seed = "$gid:$token"
        return Student(id(hkdf(seed, "tag", 10), 16), hkdf(seed, "skey", 32))
    }

    fun lessonKey(day: String, t: String, subject: String, kind: String, sub: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest("$subject|$kind|$sub".toByteArray())
        return "l/${day}T${t.replace(":", "")}-${id(bytes, 8)}"
    }

    fun seal(key: ByteArray, plain: JsonObject): String {
        val iv = ByteArray(12).also(random::nextBytes)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        return encode(iv + c.doFinal(plain.toString().toByteArray()))
    }

    fun open(key: ByteArray, ciphertext: String): JsonObject {
        require(ciphertext.length in 38..300_000)
        val raw = Base64.getUrlDecoder().decode(ciphertext)
        require(raw.size >= 28)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, raw.copyOf(12)))
        return Json.parseToJsonElement(c.doFinal(raw, 12, raw.size - 12).decodeToString()).jsonObject
    }
}

internal fun JsonElement?.field() = (this as? JsonPrimitive)?.contentOrNull.orEmpty()
internal fun JsonElement?.obj() = this as? JsonObject ?: JsonObject(emptyMap())
internal fun JsonElement?.array() = this as? JsonArray ?: JsonArray(emptyList())

internal class JournalError(message: String) : IOException(message)
internal class JournalHttp(val status: Int) : IOException()
internal class JournalConflict : IOException("Журнал изменился на сайте. Обнови данные и проверь отметки.")
internal class JournalUnconfirmed : IOException("Сервер не подтвердил сохранение. Сначала обнови журнал.")

internal interface JournalTransport {
    suspend fun api(operation: String, query: Map<String, String> = emptyMap(), body: JsonObject? = null): JsonObject
    suspend fun mirror(file: String): JsonObject
}

internal class JournalHttpTransport : JournalTransport {
    private val origins = listOf("https://functions.yandexcloud.net/d4e8m5ak49b1ggo0cbkh",
        "https://otmetki-api.zarubin-kirillcka.workers.dev/")
    @Volatile private var current = 0
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(12, TimeUnit.SECONDS).build()

    private fun read(req: Request, limit: Long): JsonObject = client.newCall(req).execute().use { response ->
        if (!response.isSuccessful) throw JournalHttp(response.code)
        val body = response.body ?: throw IOException()
        val source = body.source()
        if (body.contentLength() > limit || source.request(limit + 1)) throw IOException()
        Json.parseToJsonElement(source.readUtf8()).jsonObject
    }

    override suspend fun api(operation: String, query: Map<String, String>, body: JsonObject?): JsonObject = withContext(Dispatchers.IO) {
        require(if (body == null) operation in listOf("get", "month") else operation == "put")
        val offset = current
        for (n in 0 until (if (body == null) origins.size else 1)) {
            val i = (offset + n) % origins.size
            val url = origins[i].toHttpUrl().newBuilder().addQueryParameter("op", operation).apply {
                query.forEach { (k, v) -> addQueryParameter(k, v) }
            }.build()
            val req = Request.Builder().url(url).header("Cache-Control", "no-store").apply {
                if (body != null) {
                    val bytes = body.toString().toByteArray()
                    post(object : RequestBody() {
                        override fun contentType() = "text/plain; charset=utf-8".toMediaType()
                        override fun contentLength() = bytes.size.toLong()
                        override fun isOneShot() = true
                        override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
                    })
                }
            }.build()
            try {
                val result = read(req, 8L * 1024 * 1024)
                if (body != null && result["ok"].field() != "1") throw JournalUnconfirmed()
                current = i
                return@withContext result
            } catch (e: CancellationException) {
                throw e
            } catch (e: JournalHttp) {
                if (e.status < 500) throw e
                if (body != null) throw JournalUnconfirmed()
            } catch (_: Exception) {
                if (body != null) throw JournalUnconfirmed()
            }
        }
        throw JournalError("Не удалось подключиться к сайту «Отметки».")
    }

    override suspend fun mirror(file: String): JsonObject = withContext(Dispatchers.IO) {
        require(file == "m.json" || file.matches(Regex("""[A-Za-z0-9_.-]{1,80}\.json""")) && ".." !in file)
        val url = "https://arktika-app.ru/raspisanie/data/web/".toHttpUrl().newBuilder().addPathSegment(file).build()
        read(Request.Builder().url(url).build(), 16L * 1024 * 1024)
    }
}

internal data class JournalPerson(val id: String, val name: String, val token: String)
internal data class JournalLesson(
    val key: String, val day: String, val t: String, val end: String, val subject: String,
    val kind: String, val teacher: String, val room: String, val sub: String, val saved: JsonObject? = null,
) {
    val marks get() = saved?.get("marks").obj().mapNotNull { (id, v) -> JournalMark.of(v.field())?.let { id to it } }.toMap()
}

internal data class JournalSnapshot(val group: JournalCrypto.Group, val meta: JsonObject, val items: List<JournalLesson>) {
    val name get() = meta["name"].field().ifBlank { "Группа" }
    val roster get() = meta["roster"].array().mapNotNull {
        val r = it.obj()
        val id = r["id"].field(); val n = r["n"].field(); val token = r["t"].field()
        JournalPerson(id,n,token).takeIf { id.isNotBlank() && n.isNotBlank() && token.length == 15 }
    }.distinctBy { it.id }
    fun subgroup(lesson: JournalLesson) = (meta["subs"].obj()[lesson.sub] as? JsonArray)?.map { it.field() }?.toSet()
    fun draft(lesson: JournalLesson): Map<String, JournalMark> {
        val marks = lesson.marks.toMutableMap()
        val sub = subgroup(lesson)
        val credits = meta["credits"].obj()
        roster.forEach {
            if ((sub == null || it.id in sub) && credits[it.id].array().any { f -> f.field() == lesson.subject }) {
                marks.putIfAbsent(it.id, JournalMark.CREDIT)
            }
        }
        return marks
    }
}

internal class JournalRepository(
    private val transport: JournalTransport = JournalHttpTransport(),
    private val now: () -> Instant = Instant::now,
) {
    companion object {
        const val SITE = "https://arktika-app.ru/otmetki/"
        private val MSK = ZoneId.of("Europe/Moscow")
        private val CLOCK = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT).withZone(MSK)
    }

    private val schools = mutableMapOf<String, JsonObject>()
    private var index: JsonObject? = null

    private suspend fun getMeta(g: JournalCrypto.Group): JsonObject {
        val result = try { transport.api("get", mapOf("g" to g.gid, "k" to "meta")) }
        catch (e: JournalHttp) {
            if (e.status == 404) throw JournalError("Группа не найдена. Проверь код у старосты.")
            throw e
        }
        return JournalCrypto.open(g.key, result["d"].field())
    }

    private suspend fun month(g: JournalCrypto.Group, month: String): Map<String, JsonObject> {
        val result = transport.api("month", mapOf("g" to g.gid, "m" to month))
        val entries = result["items"] as? JsonObject ?: throw JournalError("Сайт вернул неполный журнал.")
        return entries.mapValues { (_, v) ->
            JournalCrypto.open(g.key, Json.parseToJsonElement(v.field()).obj()["g"].field())
        }
    }

    suspend fun load(code: String, preferred: Instant? = null): JournalSnapshot = withContext(Dispatchers.Default) {
        val g = JournalCrypto.group(code)
        val meta = getMeta(g)
        val instant = now()
        val today = instant.atZone(MSK).toLocalDate()
        val target = preferred?.atZone(MSK)?.toLocalDate()?.takeIf { abs(it.toEpochDay() - today.toEpochDay()) <= 399 }
        val days = ((0..7).map { today.minusDays(it.toLong()) } + listOfNotNull(target)).distinct()
        val dates = days.map(LocalDate::toString).toSet()
        val recorded = linkedMapOf<String, JsonObject>()
        days.map { it.toString().take(7) }.distinct().forEach { recorded.putAll(month(g, it)) }
        val items = mirrorLessons(meta, dates).associateBy { it.key }.toMutableMap()
        recorded.forEach { (key, v) ->
            val day = v["d"].field()
            if (day in dates) items[key] = JournalLesson(key, day, v["t"].field(), v["e"].field(), v["subj"].field(),
                v["kind"].field(), v["teacher"].field(), v["room"].field(), v["sub"].field(), v)
        }
        val next = instant.plusSeconds(3600)
        val cutoff = if (next.atZone(MSK).toLocalDate() != today) "23:59" else CLOCK.format(next)
        JournalSnapshot(g, meta, items.values.filter {
            it.saved != null || it.day == target?.toString() || it.day < today.toString() || it.t <= cutoff
        }.sortedWith(compareByDescending<JournalLesson> { it.day }.thenByDescending { it.t }.thenBy { it.subject }))
    }

    private suspend fun mirrorLessons(meta: JsonObject, dates: Set<String>): List<JournalLesson> {
        val ruz = meta["ruz"].obj()
        val number = ruz["num"].field()
        val school = ruz["inst"].field()
        if (number.isEmpty() || school.toIntOrNull() == null) return emptyList()
        return try {
            val m = index ?: transport.mirror("m.json").also { index = it }
            val file = m["s"].obj()[school].field()
            if (file.isEmpty()) return emptyList()
            val data = schools[file] ?: transport.mirror(file).also {
                schools.clear()
                schools[file] = it
            }
            val gIndex = data["G"].array().indexOfFirst { it.array().firstOrNull().field() == number }
            if (gIndex < 0) return emptyList()
            val base = data["base"].field().toLongOrNull()?.takeIf { it in 0..100_000_000 } ?: return emptyList()
            val strings = data["S"].array()
            data["L"].array().mapNotNull { item ->
                val row = item.array()
                if (row.size <= 9 || (9 until row.size).none { row[it].field().toIntOrNull() == gIndex }) return@mapNotNull null
                val offset = row[0].field().toIntOrNull()?.takeIf { it in -1_000_000..1_000_000 } ?: return@mapNotNull null
                val duration = row[1].field().toIntOrNull()?.takeIf { it in 1..1440 } ?: return@mapNotNull null
                val start = Instant.ofEpochSecond((base + offset) * 60L)
                val day = start.atZone(MSK).toLocalDate().toString()
                if (day !in dates) return@mapNotNull null
                fun s(i: Int) = strings.getOrNull(row[i].field().toIntOrNull() ?: -1).field()
                val t = CLOCK.format(start)
                JournalLesson(JournalCrypto.lessonKey(day, t, s(2), s(3), s(8)), day, t, CLOCK.format(start.plusSeconds(duration * 60L)),
                    s(2), s(3), s(4), s(5), s(8))
            }.distinctBy { it.key }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Saved encrypted lessons still work if the timetable is unavailable.
            emptyList()
        }
    }

    suspend fun save(snapshot: JournalSnapshot, lesson: JournalLesson, draft: Map<String, JournalMark>, role: String): JournalSnapshot =
        withContext(Dispatchers.Default) {
            val g = snapshot.group
            require(role in listOf("Староста", "Зам старосты", "Куратор"))
            require(snapshot.items.any { it == lesson })
            val known = snapshot.roster
            val valid = known.map { it.id }.toSet()
            val marks = draft.filterKeys { it in valid }
            // Read current server state before the one write. The shared API has no atomic compare-and-set.
            if (getMeta(g) != snapshot.meta || month(g, lesson.day.take(7))[lesson.key] != lesson.saved) throw JournalConflict()
            if (marks.isEmpty() && lesson.saved == null) throw JournalError("Сначала отметь хотя бы одного студента.")
            val tick = now().toEpochMilli()
            val amended = buildJsonObject {
                lesson.saved?.forEach { (k, v) -> if (k !in setOf("_k", "marks", "at", "by")) put(k, v) }
                if (lesson.saved == null) {
                    put("d", lesson.day); put("t", lesson.t); put("e", lesson.end); put("subj", lesson.subject)
                    put("kind", lesson.kind); put("teacher", lesson.teacher); put("room", lesson.room); put("sub", lesson.sub)
                }
                put("marks", buildJsonObject { marks.forEach { (id, m) -> put(id, m.wire) } })
                put("at", tick)
                put("by", role)
            }
            val studentParts = buildJsonObject {
                known.forEach { person ->
                    val m = marks[person.id] ?: return@forEach
                    val k = JournalCrypto.student(g.gid, person.token)
                    val card = buildJsonObject {
                        put("d", lesson.day); put("t", lesson.t); put("subj", lesson.subject)
                        put("kind", lesson.kind); put("m", m.wire)
                    }
                    put(k.tag, JournalCrypto.seal(k.key, card))
                }
            }
            val encrypted = buildJsonObject { put("g", JournalCrypto.seal(g.key, amended)); put("s", studentParts) }.toString()
            if (encrypted.length > 60_000) throw JournalError("Слишком много отметок для одной пары.")
            val existingSub = snapshot.subgroup(lesson).orEmpty()
            val ids = marks.filter { (id, status) -> status != JournalMark.CREDIT || id in existingSub }.keys
            var nextMeta = snapshot.meta
            val body = buildJsonObject {
                put("g", g.gid); put("w", g.write)
                put("items", buildJsonArray {
                    add(buildJsonObject { put("k", lesson.key); put("d", encrypted) })
                    if (lesson.sub.isNotEmpty() && ids.isNotEmpty() && ids.size < known.size && ids != existingSub) {
                        val updated = buildJsonObject {
                            snapshot.meta.forEach { (k, v) -> if (k != "subs" && k != "updated") put(k, v) }
                            put("subs", buildJsonObject {
                                snapshot.meta["subs"].obj().forEach { (k, v) -> if (k != lesson.sub) put(k, v) }
                                put(lesson.sub, buildJsonArray { ids.sorted().forEach { add(it) } })
                            })
                            put("updated", tick)
                        }
                        nextMeta = updated
                        val meta = JournalCrypto.seal(g.key, updated)
                        if (meta.length > 300_000) throw JournalError("Список группы слишком большой для сохранения.")
                        add(buildJsonObject { put("k", "meta"); put("d", meta) })
                    }
                })
            }
            if (transport.api("put", body = body)["ok"].field() != "1") throw JournalUnconfirmed()
            snapshot.copy(meta = nextMeta, items = snapshot.items.map { if (it.key == lesson.key) lesson.copy(saved = amended) else it })
        }
}

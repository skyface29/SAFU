package ru.student.safuhub.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import ru.student.safuhub.core.Defaults
import ru.student.safuhub.core.decode
import ru.student.safuhub.core.encode
import java.io.IOException
import java.time.Instant
import java.util.concurrent.TimeUnit

/** The same timetable mirror as on iPhone. A local RUZ group ID is not a mirror group number. */
internal object ScheduleMirror {
    private val base = "https://arktika-app.ru/raspisanie/data/web/".toHttpUrl()
    private val client = OkHttpClient.Builder()
        .callTimeout(10, TimeUnit.SECONDS).followRedirects(false).build()
    private const val indexKey = "mirror.index.v1"
    private const val responseLimit = 2L * 1024 * 1024

    @Serializable
    internal data class School(val id: Int, val short: String, val full: String, val about: String, val kind: String) {
        fun display() = HigherSchool.by(id) ?: HigherSchool(id, short, full, about, "graduationcap.fill")
    }

    @Serializable
    internal data class Group(val number: String, val schools: List<Int>, val course: Int?, val title: String)

    @Serializable
    internal data class Index(val schools: List<School>, val groups: List<Group>)

    @Serializable
    private data class Cache(val at: Long, val file: String, val index: Index)

    fun mirrorOnly(institution: Int) = institution == 23 || institution >= 1000

    private suspend fun get(vararg path: String): String? = withContext(Dispatchers.IO) {
        val url = base.newBuilder().apply { path.forEach { addPathSegment(it) } }.build()
        client.newCall(Request.Builder().url(url).build()).execute().use { r ->
            if (r.code == 404) return@withContext null
            if (r.code != 200) throw IOException("Ошибка расписания: HTTP ${r.code}")
            val body = r.body ?: throw IOException("Пустой ответ расписания")
            val source = body.source()
            if (body.contentLength() > responseLimit || source.request(responseLimit + 1)) {
                throw IOException("Слишком большой ответ расписания")
            }
            source.readUtf8()
        }
    }

    fun cachedIndex(): Index? = Defaults.decode<Cache>(indexKey)?.index

    suspend fun index(force: Boolean = false): Index {
        val cached = Defaults.decode<Cache>(indexKey)
        val now = Instant.now().epochSecond
        if (!force && cached != null && now - cached.at < 86_400) return cached.index
        return try {
            val file = get("m.json")?.let { Json.parseToJsonElement(it).jsonObject["i"].asText() } ?: ""
            if (!file.matches(Regex("""i\.[a-f0-9]+\.json"""))) throw IOException("Неверный индекс расписания")
            val index = if (cached?.file == file) cached.index else withContext(Dispatchers.Default) {
                val body = get(file) ?: throw IOException("Не найден список групп")
                decodeIndex(body)
            }
            if (index.groups.isEmpty()) throw IOException("Нет списка групп")
            Defaults.encode(indexKey, Cache(now, file, index))
            index
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            cached?.index ?: throw e
        }
    }

    fun groupName(number: String): String? {
        val n = number.trim().replace(' ', '_')
        return n.takeIf { it.length in 1..64 && it.matches(Regex("""[\p{L}\p{N}_-]+""")) }
    }

    suspend fun group(number: String, institution: Int): RuzResult? =
        preferred(number, institution) { n ->
            get("g", "$n.json")?.let { body -> withContext(Dispatchers.Default) { decodeGroup(body) } }
        }

    /** Testable policy: only students with a real RUZ fallback may use it if the mirror is unavailable. */
    internal suspend fun preferred(
        number: String,
        institution: Int,
        fetch: suspend (String) -> List<RuzEvent>?,
    ): RuzResult? {
        val n = groupName(number)
        val only = mirrorOnly(institution)
        if (n == null) return if (only) RuzResult(emptyList(), "зеркало", "Укажи номер группы колледжа") else null
        return try {
            val events = fetch(n)
            when {
                events == null && only -> RuzResult(emptyList(), "зеркало", "Группы $number пока нет в расписании колледжа")
                events.isNullOrEmpty() && !only -> null
                events.isNullOrEmpty() -> RuzResult(emptyList(), "зеркало", "В расписании колледжа пока нет пар группы")
                else -> RuzResult(events, "зеркало", null)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (only) throw e
            null
        }
    }

    internal fun decodeGroup(body: String): List<RuzEvent> {
        val data = Json.parseToJsonElement(body).jsonObject
        val base = (data["base"] as? JsonPrimitive)?.longOrNull ?: throw IOException("Нет даты расписания")
        if (base !in 0L..100_000_000L) throw IOException("Неверная дата расписания")
        val strings = (data["S"] as? JsonArray) ?: throw IOException("Нет справочника расписания")
        val rows = (data["L"] as? JsonArray) ?: throw IOException("Нет строк расписания")
        val events = rows.mapNotNull { item ->
            val row = item as? JsonArray ?: return@mapNotNull null
            if (row.size < 9) return@mapNotNull null
            fun n(i: Int) = (row[i] as? JsonPrimitive)?.intOrNull
            fun s(i: Int) = n(i)?.let { strings.getOrNull(it).asText() }.orEmpty()
            val offset = n(0)?.takeIf { it in -1_000_000..1_000_000 } ?: return@mapNotNull null
            val minutes = n(1)?.takeIf { it in 1..1440 } ?: return@mapNotNull null
            val subject = s(2).takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val start = Instant.ofEpochSecond((base + offset) * 60L)
            val note = listOfNotNull(s(7).takeIf(String::isNotBlank)?.let { "Поток \"$it\"" },
                s(8).takeIf(String::isNotBlank)?.let { "Подгруппа $it" }).joinToString(" ")
            RuzEvent(start, start.plusSeconds(minutes * 60L), subject, s(3).ifBlank { "Занятие" },
                s(4), s(5), s(6), note)
        }
        // A partial response must not erase lessons from days present in the incoming snapshot.
        if (events.size != rows.size) throw IOException("В расписании есть неполные строки")
        return events
    }

    internal fun decodeIndex(body: String): Index {
        val raw = Json.parseToJsonElement(body).jsonObject
        val schools = (raw["schools"] as? JsonArray).orEmpty().mapNotNull { item ->
            val row = item as? JsonArray ?: return@mapNotNull null
            val id = row.getOrNull(0).asText().toIntOrNull() ?: return@mapNotNull null
            val short = row.getOrNull(1).asText().takeIf(String::isNotBlank) ?: return@mapNotNull null
            School(id, short, row.getOrNull(2).asText().ifBlank { short }, row.getOrNull(3).asText(), row.getOrNull(5).asText())
        }.distinctBy { it.id }
        val groups = (raw["G"] as? JsonArray).orEmpty().mapNotNull { item ->
            val row = item as? JsonArray ?: return@mapNotNull null
            val number = row.getOrNull(0).asText().takeIf { groupName(it) != null } ?: return@mapNotNull null
            val inst = (row.getOrNull(1) as? JsonArray).orEmpty().mapNotNull { it.asText().toIntOrNull() }
            if (inst.isEmpty()) return@mapNotNull null
            Group(number, inst, row.getOrNull(2).asText().toIntOrNull()?.takeIf { it in 1..6 }, row.getOrNull(3).asText())
        }
        return Index(schools, groups)
    }

    private fun JsonElement?.asText() = (this as? JsonPrimitive)?.contentOrNull.orEmpty()
}

package ru.student.safuhub

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import ru.student.safuhub.feature.attendance.*
import java.time.Instant
import java.util.Base64

class SharedAttendanceTest {
    private val code = "ABCDE23456FGHJK"
    private val token = "NPRST23456UVWXY"
    private val syntheticKey = JournalCrypto.group(code)
    private val date = "2026-12-09"
    private val start = "10:10"
    private val key = JournalCrypto.lessonKey(date, start, "Синтетика", "Лекция", "A")

    @Test fun encryptAndIdentifyLikeTheWebsite() {
        assertEquals("egpttm4jkzqvwhqm", syntheticKey.gid)
        assertEquals("rkrNkbCAz3Q3iVr-PWMycNkgrKcjRmuD", syntheticKey.write)
        assertEquals("SrY_bSRSkbEUvWDtwugEHuFyMiTicDbJhyCQmhPYib0",
            Base64.getUrlEncoder().withoutPadding().encodeToString(syntheticKey.key))
        assertEquals("ul4746ajfulp2fub", JournalCrypto.student(syntheticKey.gid, token).tag)
        assertEquals("l/2026-12-09T1010-t3n6g2vf", key)
        assertEquals("Тест", JournalCrypto.open(syntheticKey.key, "AAECAwQFBgcICQoLo55-Ng0KvBi6kD4pp7OgEJU4dQSBo3Doh4igU_wmHL0")["n"].field())
    }

    @Test fun dismissWeakAndDiagonalGestures() {
        assertEquals(JournalMark.PRESENT, JournalSwipe.decide(110f, 24f))
        assertEquals(JournalMark.ABSENT, JournalSwipe.decide(-110f, 24f))
        assertEquals(JournalMark.EXCUSED, JournalSwipe.decide(20f, -110f))
        assertEquals(JournalMark.LATE, JournalSwipe.decide(-11f, 110f))
        assertEquals(JournalMark.PRESENT, JournalSwipe.decide(40f, 3f, 225f, 25f))
        assertNull(JournalSwipe.decide(12f, 2f, 245f, 0f))
        assertNull(JournalSwipe.decide(115f, 107f))
        assertNull(JournalSwipe.decide(-45f, 10f, 220f, 0f))
        assertNull(JournalSwipe.decide(46f, 2f, 170f, 0f))
    }

    @Test fun loadAndSaveUseOneEncryptedWriteAndRejectConflicts() = runBlocking {
        val transport = Fixture()
        val repository = JournalRepository(transport, { Instant.parse("2026-12-09T18:00:00Z") })
        val snapshot = repository.load(code)
        val lesson = snapshot.items.single()
        assertEquals(key, lesson.key)
        assertEquals("Тестовая группа", snapshot.name)
        assertEquals(JournalMark.CREDIT, snapshot.draft(lesson)["test2"])
        val draft = snapshot.draft(lesson) + ("test1" to JournalMark.LATE)
        assertTrue(transport.writes.isEmpty())
        val saved = repository.save(snapshot, lesson, draft, "Куратор")
        assertEquals(JournalMark.LATE, saved.items.single().marks["test1"])
        val body = transport.writes.single()
        assertEquals(syntheticKey.gid, body["g"].field())
        assertEquals(syntheticKey.write, body["w"].field())
        assertFalse(body.toString().contains(code))
        assertFalse(body.toString().contains("Тестовая группа"))
        assertFalse(body.toString().contains(token))
        val wrapped = Json.parseToJsonElement(body["items"].array().first().obj()["d"].field()).obj()
        val parsed = JournalCrypto.open(syntheticKey.key, wrapped["g"].field())
        assertEquals("l", parsed["marks"].obj()["test1"].field())
        val student = JournalCrypto.student(syntheticKey.gid, token)
        assertEquals("l", JournalCrypto.open(student.key, wrapped["s"].obj()[student.tag].field())["m"].field())
        transport.record = parsed
        try {
            repository.save(snapshot, lesson, draft, "Куратор")
            fail("Concurrent edit was not rejected")
        } catch (_: JournalConflict) {}
        assertEquals(1, transport.writes.size)
    }

    private inner class Fixture : JournalTransport {
        var record: JsonObject? = null
        val writes = mutableListOf<JsonObject>()
        private val meta = Json.parseToJsonElement("""
            {"name":"Тестовая группа","roster":[{"id":"test1","n":"Пример А","t":"$token"},
            {"id":"test2","n":"Пример Б","t":"NPRST23456UVWXZ"}],
            "credits":{"test2":["Синтетика"]},"subs":{"A":["test1","test2"]},
            "ruz":{"num":"TEST-1","inst":3}}
        """).jsonObject
        override suspend fun mirror(file: String): JsonObject = when(file) {
            "m.json" -> Json.parseToJsonElement("""{"s":{"3":"synthetic.json"}}""").jsonObject
            "synthetic.json" -> {
                val st = Instant.parse("2026-12-09T07:10:00Z").epochSecond / 60L
                Json.parseToJsonElement("""{"base":$st,"G":[["TEST-1"]],"S":["Синтетика","Лекция","Преподаватель","Аудитория","A",""],"L":[[0,95,0,1,2,3,5,5,4,0]]}""").jsonObject
            }
            else -> error(file)
        }

        override suspend fun api(operation: String, query: Map<String, String>, body: JsonObject?): JsonObject {
            return when(operation) {
                "get" -> buildJsonObject { put("d", JournalCrypto.seal(syntheticKey.key, meta)) }
                "month" -> buildJsonObject { put("items", buildJsonObject {
                    record?.let { v -> put(key, buildJsonObject { put("g", JournalCrypto.seal(syntheticKey.key, v)) }.toString()) }
                }) }
                "put" -> {
                    writes += requireNotNull(body)
                    buildJsonObject { put("ok", 1) }
                }
                else -> error(operation)
            }
        }
    }
}

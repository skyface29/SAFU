package ru.student.safuhub

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import ru.student.safuhub.data.ScheduleData
import ru.student.safuhub.data.ScheduleMirror
import java.io.IOException
import java.time.Instant

class ScheduleMirrorTest {
    private val fixture = """
        {"base":29842880,"S":["Физика","Лекция","Иванов И. И.","205","Главный корпус","151621","2"],
        "L":[[60,90,0,1,2,3,4,5,6],[150,95,0,-1,-1,-1,-1,-1,-1]]}
    """.trimIndent()

    @Test fun decodesDatesAndPreservesGroupNotes() {
        val events = ScheduleMirror.decodeGroup(fixture)
        assertEquals(2, events.size)
        val first = events.first()
        assertEquals(Instant.ofEpochSecond((29842880L + 60) * 60), first.start)
        assertEquals(first.start.plusSeconds(5400), first.end)
        assertEquals("Физика", first.subject)
        assertEquals("205", first.room)
        assertEquals("Поток \"151621\" Подгруппа 2", first.note)
        assertEquals("Занятие", events.last().kind)
        assertEquals("", events.last().note)
    }

    @Test fun invalidRowsNeverProduceAReplacementSnapshot() {
        val incomplete = fixture.replace("[60,90", "[60,0")
        assertThrows(IOException::class.java) { ScheduleMirror.decodeGroup(incomplete) }
        assertThrows(IOException::class.java) { ScheduleMirror.decodeGroup("""{"base":0,"S":[]}""") }
    }

    @Test fun learnsCollegeAndAlphanumericGroupFromIndex() {
        val i = ScheduleMirror.decodeIndex("""
           {"schools":[[3,"ВШИТАС","Высшая школа","","arh","vuz"],
                       [1036,"Колледж","Колледж","","arh","spo"]],
            "G":[[151621,[3],1,"ИБ"],["Р-11 26",[1036],2,"Механика"]]}
        """)
        assertEquals(listOf(3, 1036), i.schools.map { it.id })
        assertEquals("151621", i.groups.first().number)
        assertEquals(listOf(1036), i.groups.last().schools)
        assertEquals("Р-11_26", ScheduleMirror.groupName(i.groups.last().number))
        assertNull(ScheduleMirror.groupName("../g"))
    }

    @Test fun universityFallsBackOnMissingEmptyOrFailedMirror() = runBlocking {
        assertNull(ScheduleMirror.preferred("151621", 3) { null })
        assertNull(ScheduleMirror.preferred("151621", 3) { emptyList() })
        assertNull(ScheduleMirror.preferred("151621", 3) { throw IOException() })
        val result = ScheduleMirror.preferred("151621", 3) { ScheduleMirror.decodeGroup(fixture) }
        assertEquals("зеркало", result?.method)
        assertEquals(2, result?.events?.size)
    }

    @Test fun collegeRetainsCacheAndDoesNotFallBackToRuz() = runBlocking {
        for (institution in listOf(23, 1000, 1036)) {
            val empty = ScheduleMirror.preferred("Р-11 26", institution) { null }!!
            assertNotNull(empty.notice)
            val snapshot = ScheduleData(ruzEvents = ScheduleMirror.decodeGroup(fixture))
            assertEquals(snapshot, snapshot.mergeRuz(empty.events))
            val failure = runCatching { ScheduleMirror.preferred("Р-11 26", institution) { throw IOException() } }
            assertTrue(failure.exceptionOrNull() is IOException)
        }
    }

    @Test fun cancelIsNeverTreatedAsNetworkFailure() = runBlocking {
        val result = runCatching { ScheduleMirror.preferred("151621", 3) { throw CancellationException() } }
        assertTrue(result.exceptionOrNull() is CancellationException)
    }
}

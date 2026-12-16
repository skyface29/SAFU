package ru.student.safuhub

import java.io.IOException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import ru.student.safuhub.feature.iceberg.boundedIcebergJob

class IcebergDeadlineTest {
    @Test fun ownTimeoutShowsRecoverableError() {
        val error = runCatching { runBlocking { boundedIcebergJob(25) { awaitCancellation() } } }.exceptionOrNull()
        assertTrue(error is IOException)
        assertTrue(error?.message.orEmpty().contains("не ответил вовремя"))
    }

    @Test fun parentCancellationIsNotConvertedToAnError() {
        val error = runCatching {
            runBlocking { withTimeout(25) { boundedIcebergJob(30_000) { awaitCancellation() } } }
        }.exceptionOrNull()
        assertTrue(error is TimeoutCancellationException)
    }

    @Test fun nullScriptResultIsNotAMissedDeadline() {
        runBlocking { assertNull(boundedIcebergJob(1_000) { null }) }
    }
}

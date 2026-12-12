package ru.student.safuhub.feature.iceberg

import java.io.IOException
import kotlinx.coroutines.withTimeoutOrNull

private data class IcebergOutcome<T>(val value: T)

/** Report our own deadline as a recoverable failure; propagate caller cancellation. */
internal suspend fun <T> boundedIcebergJob(deadlineMillis: Long, operation: suspend () -> T): T {
    val result = withTimeoutOrNull(deadlineMillis) { IcebergOutcome(operation()) }
        ?: throw IOException("Айсберг не ответил вовремя. Попробуй ещё раз.")
    return result.value
}

package ru.student.safuhub

import org.junit.Assert.*
import org.junit.Test
import ru.student.safuhub.feature.mail.MailEndpoint

class MailEndpointTest {
    @Test fun canonicalUniversityEndpointKeepsWebFallback() {
        val endpoint = MailEndpoint.parse(" EDU.NARFU.RU ", 993)
        assertEquals("edu.narfu.ru", endpoint?.host)
        assertTrue(endpoint?.supportsXimss == true)
    }

    @Test fun noCredentialReuseAfterChangingHostOrPort() {
        val keys = listOf("edu.narfu.ru" to 993, "mail.narfu.ru" to 993, "edu.narfu.ru" to 1993)
            .map { (host, port) -> MailEndpoint.parse(host, port)!!.credentialKey }
        assertEquals(3, keys.toSet().size)
        assertFalse(MailEndpoint.parse("mail.narfu.ru", 993)!!.supportsXimss)
    }

    @Test fun malformedOrNonUniversityEndpointsAreRejected() {
        listOf("https://edu.narfu.ru", "edu.narfu.ru/path", "example.org", "edunarfu.ru")
            .forEach { assertNull(MailEndpoint.parse(it, 993)) }
        assertNull(MailEndpoint.parse("edu.narfu.ru", 65_536))
    }
}

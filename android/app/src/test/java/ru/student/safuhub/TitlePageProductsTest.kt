package ru.student.safuhub

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.URI
import java.util.zip.ZipInputStream
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import ru.student.safuhub.feature.titlepage.TitleDraft
import ru.student.safuhub.feature.titlepage.TitleKind
import ru.student.safuhub.feature.titlepage.TitlePageDocx
import ru.student.safuhub.feature.titlepage.TitlePageLayout
import ru.student.safuhub.feature.titlepage.TitlePageScreen
import ru.student.safuhub.screens.products.ProductsScreen
import ru.student.safuhub.screens.products.arktikaProducts
import ru.student.safuhub.ui.theme.SafuTheme

class TitlePageModelTest {
    @Test fun templatesDoNotReuseWrongFields() {
        val lab = TitleDraft(number = "№ 7", topic = "  Сети   и протоколы ", feminine = true, year = "2026")
        assertEquals("ЛАБОРАТОРНАЯ РАБОТА № 7", lab.heading)
        assertEquals("Архангельск 2026", lab.footer)
        assertTrue(lab.lines.any { it.text == "На тему «Сети и протоколы»" })
        assertTrue(lab.lines.any { it.text == "Выполнила обучающаяся:" })
        val practice = lab.copy(kind = TitleKind.PRACTICE, practicePlace = "Учебный центр")
        assertEquals("ОТЧЁТ", practice.heading)
        assertTrue(practice.lines.any { it.text == "Место прохождения практики: Учебный центр" })
        assertFalse(practice.lines.any { it.text.startsWith("На тему") })
        assertTrue(lab.copy(kind = TitleKind.COURSE_PROJECT).lines.any { it.text.startsWith("Отметка о защите:") })
        assertNotNull(lab.copy(year = "22").problem)
        assertNotNull(lab.copy(student = "а".repeat(186)).problem)
        assertFalse(lab.copy(discipline = "../bad\\name").filename.contains('/'))
    }

    @Test fun wordExportHasRealFooterAndEscapedText() {
        val bytes = ByteArrayOutputStream()
        TitlePageDocx.write(TitleDraft(topic = "A < B & C", year = "2026"), bytes)
        val parts = mutableMapOf<String, ByteArray>()
        ZipInputStream(ByteArrayInputStream(bytes.toByteArray())).use { zip ->
            while (true) { val entry = zip.nextEntry ?: break; parts[entry.name] = zip.readBytes(); zip.closeEntry() }
        }
        assertEquals(5, parts.size)
        val xml = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }.newDocumentBuilder()
        parts.values.forEach { xml.parse(ByteArrayInputStream(it)) }
        val document = parts.getValue("word/document.xml").decodeToString()
        assertTrue(document.contains("A &lt; B &amp; C"))
        assertTrue(document.contains("Times New Roman"))
        assertFalse(document.contains("Архангельск 2026"))
        assertTrue(parts.getValue("word/footer1.xml").decodeToString().contains("Архангельск 2026"))
        assertTrue(parts.getValue("word/_rels/document.xml.rels").decodeToString().contains("Target=\"footer1.xml\""))
        assertTrue(arktikaProducts.map { URI(it.url) }.all { it.scheme == "https" && it.host == "arktika-app.ru" && it.userInfo == null })
    }
}

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-xxhdpi")
class TitlePageProductsScreenTest {
    @get:Rule val compose = createComposeRule()

    @Test fun catalogRoutesAreSeparated() {
        val calls = mutableListOf<String>()
        compose.setContent { SafuTheme { ProductsScreen({ calls += "iceberg" }, { calls += "title" }) } }
        compose.onNodeWithTag("product-iceberg").assertIsDisplayed().performClick()
        compose.onNodeWithTag("product-title-page").assertIsDisplayed().performClick()
        compose.runOnIdle { assertEquals(listOf("iceberg", "title"), calls) }
        compose.onRoot().captureRoboImage("build/shots/products-catalog.png")
    }

    @Test fun toolOpensA4PreviewAndPdfUsesSameLayout() {
        compose.setContent { SafuTheme { TitlePageScreen() } }
        compose.onNodeWithText("Предпросмотр A4").assertIsDisplayed().performClick()
        compose.onNodeWithTag("title-page-a4").assertIsDisplayed()
        compose.onRoot().captureRoboImage("build/shots/title-page-a4.png")
        val bytes = ByteArrayOutputStream()
        TitlePageLayout(TitleDraft(student = "Тестовый студент", year = "2026")).pdf(bytes)
        assertTrue(bytes.size() > 100)
        assertEquals("%PDF", bytes.toByteArray().take(4).toByteArray().decodeToString())
    }
}

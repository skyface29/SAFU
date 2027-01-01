package ru.student.safuhub.screens.products

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ru.student.safuhub.ui.kit.Screen
import ru.student.safuhub.ui.kit.SfIcon
import ru.student.safuhub.ui.kit.Share
import ru.student.safuhub.ui.theme.Brand
import ru.student.safuhub.ui.theme.Ios
import ru.student.safuhub.ui.theme.LocalDark
import ru.student.safuhub.ui.theme.Ts
import ru.student.safuhub.ui.theme.ft

internal data class ArktikaProduct(val name: String, val detail: String, val icon: String, val tint: Color, val path: String) {
    val url get() = "https://arktika-app.ru$path"
}

internal val arktikaProducts = listOf(
    ArktikaProduct("Расписание", "Пары и группы", "calendar", Color(0xFF80ACFF), "/raspisanie/"),
    ArktikaProduct("Отметки", "Журнал группы", "checklist", Color(0xFF69D7BD), "/otmetki/"),
    ArktikaProduct("Проверка совпадений", "Айсберг", "magnifyingglass", Color(0xFF78CBEA), "/antiplagiat/#check"),
    ArktikaProduct("Защита", "Слайды и речь", "rectangle.on.rectangle", Color(0xFFCB99F5), "/antiplagiat/#zashita"),
    ArktikaProduct("Справочник", "Правила САФУ", "book.closed", Color(0xFFEAC57D), "/spravka/"),
    ArktikaProduct("Арктика", "Версии и загрузки", "snowflake", Color(0xFF91C2FF), "/"),
    ArktikaProduct("СТО в браузере", "Расширенные настройки", "doc.text", Color(0xFFAF9CF3), "/antiplagiat/#sto")
)

@Composable
fun ProductsScreen(onIceberg: () -> Unit, onTitlePage: (() -> Unit)?) {
    val ctx = LocalContext.current
    Screen("Мои продукты", large = true) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag("arktika-products"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CatalogCaption("В приложении")
            ProductCard("Оформление по СТО", "Айсберг · проверить оформление документа", "doc.text.magnifyingglass",
                Brand.color, Modifier.fillMaxWidth(), "product-iceberg", onIceberg)
            onTitlePage?.let { action ->
                ProductCard("Титульный лист", "С нуля · Word и PDF", "doc.text", Brand.color,
                    Modifier.fillMaxWidth(), "product-title-page", action)
            }
            CatalogCaption("Сервисы на сайте")
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val columns = if (maxWidth >= 340.dp && LocalDensity.current.fontScale <= 1.25f) 2 else 1
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    arktikaProducts.chunked(columns).forEach { group ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            group.forEach { item ->
                                ProductCard(item.name, item.detail, item.icon, item.tint, Modifier.weight(1f),
                                    "product-web-${item.path}", onClick = { Share.url(ctx, item.url) })
                            }
                            if (group.size < columns) Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CatalogCaption(text: String) {
    Text(text.uppercase(), color = Ios.secondaryLabel, style = ft(Ts.caption, FontWeight.SemiBold),
        modifier = Modifier.padding(horizontal = 4.dp, vertical = 3.dp))
}

@Composable
private fun ProductCard(
    title: String, subtitle: String, icon: String, tint: Color, modifier: Modifier,
    tag: String, onClick: () -> Unit
) {
    val shape = RoundedCornerShape(16.dp)
    val dark = LocalDark.current
    Row(modifier.defaultMinSize(minHeight = 65.dp).clip(shape).background(Ios.tertiaryBackground)
        .clickable(role = Role.Button, onClick = onClick).padding(11.dp).testTag(tag),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        Box(Modifier.size(30.dp).clip(RoundedCornerShape(9.dp)).background(tint.copy(alpha = if (dark) .24f else .23f)),
            contentAlignment = Alignment.Center) {
            SfIcon(icon, size = 16.dp, tint = if (dark) tint else Ios.label)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = ft(Ts.subheadline, FontWeight.SemiBold), color = Ios.label)
            Text(subtitle, style = ft(Ts.caption), color = Ios.secondaryLabel)
        }
    }
}

package tr.arcteknik.depo.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.IconButton
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.RowScope
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.delay
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.arcteknik.depo.data.Repo

/*
 * Okutma "sepet" mantığının ortak parçaları (Rafa Kaldır, Raftan Al, Raf Transferi): ürün okutulunca adet sorulmaz, ürün
 * listeye girer; aynı ürün tekrar okutulunca adet 1 artar, arada başka ürün okutulabilir. Beklenen miktar aşılırsa okutma
 * engellenmez (sesli ve görüntülü uyarı verilir, işlem sonunda ayrıca uyarılır).
 */

/** Sepetteki bir satır: [productId] ürününün [shelf] rafındaki adedi. */
data class CartLine(val productId: String, val shelf: String, val qty: Double)

/** ([productId], [shelf]) satırını 1 artırır ve listenin sonuna (en yeni) taşır; yeni adedi döner. */
fun MutableList<CartLine>.bump(productId: String, shelf: String): Double {
    val n = cartQty(productId, shelf) + 1
    removeAll { it.productId == productId && it.shelf == shelf }
    add(CartLine(productId, shelf, n))
    return n
}

/** Satırın adedini 1 azaltır (0 olunca satır silinir). */
fun MutableList<CartLine>.undo(productId: String, shelf: String) {
    val i = indexOfFirst { it.productId == productId && it.shelf == shelf }
    if (i < 0) return
    val q = this[i].qty - 1
    if (q <= 1e-9) removeAt(i) else this[i] = this[i].copy(qty = q)
}

/** [productId]'nin sepetteki adedi; [shelf] verilirse yalnız o rafınki. */
fun List<CartLine>.cartQty(productId: String, shelf: String? = null): Double =
    filter { it.productId == productId && (shelf == null || it.shelf == shelf) }.sumOf { it.qty }

/** Listede gösterilecek satır. [count] adet metni, [highlight] son okutulan satırın zemini. */
class BasketRow(
    val key: String,
    val name: String,
    val detail: String,
    val count: String,
    val countColor: Color,
    val highlight: Color = Color.Transparent,
    val onUndo: (() -> Unit)? = null,
    val onTap: (() -> Unit)? = null,
    /** Satıra elle bir adet ekler (v3 tasarımı: satırda − adet +). */
    val onPlus: (() -> Unit)? = null,
)

/** Sepet başlığındaki küçük bağlantı ("Sıfırla" gibi). */
@Composable
fun BasketLink(text: String, color: Color = C.Info, onClick: () -> Unit) {
    Text(
        text, color = color, fontWeight = FontWeight.SemiBold, fontSize = 13.sp,
        modifier = Modifier.focusProperties { canFocus = false }.clickable(onClick = onClick).padding(10.dp),
    )
}

/** Satırdaki son okutmayı geri alır (adet girmek yerine tek adım geri). */
@Composable
fun UndoButton(onClick: () -> Unit) {
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier.size(40.dp).clip(shape).border(1.5.dp, C.Bar, shape).focusProperties { canFocus = false }.clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(Ic.Minus, contentDescription = "Bir adet geri al", tint = C.Ink, modifier = Modifier.size(20.dp)) }
}

/** Satıra elle bir adet ekler (okutulmayan mal için: ör. dükkâna girmeden müşteriye verilen). */
@Composable
fun PlusButton(onClick: () -> Unit) {
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier.size(40.dp).clip(shape).border(1.5.dp, C.Bar, shape).focusProperties { canFocus = false }.clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(Ic.Plus, contentDescription = "Bir adet ekle", tint = C.Ink, modifier = Modifier.size(20.dp)) }
}

/**
 * Üstte sabit [header], altında kendi kaydırmasında satırlar. Anahtarlı liste başa eklenen satırda eski konumunu
 * korur; [scrollKey] değişince (her okutma, sekme değişimi) en başa dönülür ki son okutulan görünsün. Ekran `scroll = false`
 * olmalı; [modifier] `weight(1f)` içermelidir.
 */
@Composable
fun BasketBox(
    rows: List<BasketRow>,
    scrollKey: Any,
    emptyHint: String,
    modifier: Modifier = Modifier,
    tail: (@Composable () -> Unit)? = null,
    header: @Composable ColumnScope.() -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    Column(modifier.fillMaxWidth().clip(shape).background(C.Surface).border(1.dp, C.Line, shape)) {
        Column(Modifier.padding(start = 14.dp, end = 8.dp, top = 6.dp), content = header)
        if (rows.isEmpty()) Hint(emptyHint, Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp, top = 4.dp))
        val listState = rememberLazyListState()
        LaunchedEffect(scrollKey) { listState.scrollToItem(0) }
        LazyColumn(Modifier.weight(1f).padding(start = 14.dp, end = 8.dp), state = listState) {
            items(rows, key = { it.key }) { r ->
                Divider()
                Row(
                    Modifier.fillMaxWidth().background(r.highlight).let { m -> if (r.onTap != null) m.clickable(onClick = r.onTap) else m }.padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(r.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 2)
                        if (r.detail.isNotBlank()) Text(r.detail, fontSize = 12.sp, color = C.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (r.onUndo != null) StepButton(Ic.Minus, "Bir adet geri al", 40.dp, filled = false, enabled = true, onClick = r.onUndo)
                    MonoText(r.count, size = 18, color = r.countColor, modifier = Modifier.widthIn(min = 30.dp), align = TextAlign.Center)
                    if (r.onPlus != null) StepButton(Ic.Plus, "Bir adet ekle", 40.dp, filled = true, enabled = true, onClick = r.onPlus)
                }
            }
            if (tail != null) item { tail() }
        }
    }
}

// ---- v3 iş ekranı parçaları (tasarım t2/t3) --------------------------------------------------

/**
 * Seçili raf kartı: mercan çerçeve, solda raf simgesi, ortada [label] ve mono raf kodu, sağda × ([onClear] verilirse).
 * × odak almaz: okuyucunun Enter'ı rafı temizlemesin.
 */
@Composable
fun ShelfCard(label: String, code: String, onClear: (() -> Unit)?, modifier: Modifier = Modifier, compact: Boolean = false) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier.fillMaxWidth().heightIn(min = 60.dp).clip(shape).background(C.Surface).border(2.dp, C.Coral, shape).padding(start = if (compact) 12.dp else 14.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Dar yerde (yan yana iki kart) simge kalkar, raf kodu sığsın.
        if (!compact) Icon(Ic.Pin, null, tint = C.Text2, modifier = Modifier.size(22.dp))
        Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
            Text(label, fontSize = 12.sp, color = C.Muted)
            MonoText(code, size = 19)
        }
        if (onClear != null) {
            IconButton(onClick = onClear, modifier = Modifier.size(44.dp).focusProperties { canFocus = false }) {
                Icon(Ic.Close, contentDescription = "Rafı temizle", tint = C.Muted, modifier = Modifier.size(20.dp))
            }
        }
    }
}

/**
 * Hızlı raf düğmeleri tek satırda: yönetici tanımlı özel raflar ([special], SIPARIS SATIS gibi; mercan çerçeve) ve bu oturumda
 * okutulan son raflar ([recent], kolaylık B1; "son" etiketli). [active] olan dolu görünür. Dokunmak rafı okutmakla aynıdır.
 * Düğmeler odak almaz: okuyucunun Enter'ı düğmeye basmasın. [label] verilirse satırın başında küçük yazı olarak durur.
 */
@Composable
fun ShelfChips(special: List<String>, recent: List<String>, active: String?, onPick: (String) -> Unit, label: String? = null) {
    val rec = recent.filter { it !in special }
    if (special.isEmpty() && rec.isEmpty()) return
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        if (label != null) Text(label, fontSize = 12.sp, color = C.Muted)
        special.forEach { code ->
            val on = active == code
            Chip(code, null, on, if (on) C.Coral else C.Surface, C.Coral, if (on) Color.White else C.Coral) { if (!on) onPick(code) }
        }
        rec.forEach { code ->
            val on = active == code
            Chip(code, "son", on, if (on) C.Accent else C.Surface, if (on) C.Accent else C.Edge, if (on) Color.White else C.Ink) { if (!on) onPick(code) }
        }
    }
}

@Composable
private fun Chip(text: String, tag: String?, on: Boolean, bg: Color, border: Color, fg: Color, onClick: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    Row(
        Modifier.height(36.dp).clip(shape).background(bg).border(1.5.dp, border, shape)
            .focusProperties { canFocus = false }.clickable(onClick = onClick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Text(text, color = fg, fontFamily = if (tag != null) Mono else Sans, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, maxLines = 1)
        if (tag != null) Text(tag, color = if (on) C.Sea else C.Muted, fontSize = 11.sp)
    }
}

/** Son okutma (kolaylık B2): [seq] her okutmada artar; çubuk 5 saniye görünür. */
data class LastScan(val seq: Int, val name: String, val productId: String, val shelf: String)

/** Alttaki koyu çubuk: "Ürün adı  +1 · Geri al". Dokununca son okutma geri alınır ve çubuk kapanır. */
@Composable
fun LastScanBar(scan: LastScan?, onUndo: (LastScan) -> Unit) {
    if (scan == null) return
    var shown by remember(scan.seq) { mutableStateOf(true) }
    LaunchedEffect(scan.seq) { delay(5000); shown = false }
    if (!shown) return
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 46.dp).clip(shape).background(C.Bar)
            .focusProperties { canFocus = false }.clickable { shown = false; onUndo(scan) }.padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(scan.name, color = Color.White, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text("+1 · Geri al", color = C.Sea, fontSize = 14.sp, fontWeight = FontWeight.Bold)
    }
}

/** Alt çubukta yan yana iki düğme (kolaylık B14): solda ikincil (Vazgeç, Yarım bırak), sağda ana eylem. */
@Composable
fun ActionRow(
    secondText: String, onSecond: () -> Unit,
    primaryText: String, onPrimary: () -> Unit,
    primaryEnabled: Boolean = true, primaryIcon: ImageVector? = Ic.Check, coral: Boolean = false, secondEnabled: Boolean = true,
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        SecondaryButton(secondText, onSecond, Modifier.weight(1f).heightIn(min = 56.dp), enabled = secondEnabled)
        PrimaryButton(primaryText, onPrimary, Modifier.weight(1f), enabled = primaryEnabled, coral = coral, icon = primaryIcon)
    }
}

/**
 * Adım göstergesi (Raf Transferi "1 · Nereden / 2 · Nereye"): dokunulmaz, yalnız hangi adımda olunduğunu söyler.
 * [onSelect] verilirse sekme olur (Sipariş Hazırla "Bekleyen / Benim"); sekmeler odak almaz, okuyucunun Enter'ı basmasın.
 */
@Composable
fun StepTabs(labels: List<String>, current: Int, onSelect: ((Int) -> Unit)? = null) {
    val shape = RoundedCornerShape(12.dp)
    Row(Modifier.fillMaxWidth().clip(shape).background(C.LineSoft).padding(4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        labels.forEachIndexed { i, t ->
            val on = i == current
            Box(
                Modifier.weight(1f).height(38.dp).clip(RoundedCornerShape(9.dp)).background(if (on) C.Surface else Color.Transparent)
                    .then(if (onSelect != null) Modifier.focusProperties { canFocus = false }.clickable { onSelect(i) } else Modifier),
                contentAlignment = Alignment.Center,
            ) { Text(t, color = if (on) C.Accent else C.Muted, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, fontSize = 14.sp) }
        }
    }
}

/** B7 satırı: raf, adet, başka depodaysa depo adı (gri, gidilemez). */
data class OtherShelf(val shelf: String, val qty: Double, val depotName: String? = null)

/**
 * B7 "Başka raflarda": ürün okutulan rafta yok ya da raf bitti; ürünün öbür raflarındaki stok adetle listelenir.
 * Bu depodaki raf "Git" ile seçilir; başka depodaki raf yalnız bilgi olarak gri görünür. Kapsam dışı raflar listeye girmez.
 */
@Composable
fun OtherShelves(name: String, items: List<OtherShelf>, onGo: (String) -> Unit, onClose: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Surface).border(1.dp, C.Line, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Caption("BAŞKA RAFLARDA · ${name.uppercase(java.util.Locale("tr"))}", Modifier.weight(1f))
            Text("Kapat", color = C.Muted, fontSize = 14.sp, modifier = Modifier.clickable(onClick = onClose).padding(4.dp))
        }
        if (items.isEmpty()) Text("Bu ürün başka bir rafta da görünmüyor. Mal fiziken varsa rafı sayımla düzeltin.", fontSize = 14.sp, color = C.Muted)
        items.take(5).forEach { o ->
            val here = o.depotName == null
            Row(verticalAlignment = Alignment.CenterVertically) {
                MonoText(o.shelf, 16, color = if (here) C.Accent else C.Muted, modifier = Modifier.weight(1f))
                if (!here) Text(o.depotName!!, fontSize = 13.sp, color = C.Muted, modifier = Modifier.padding(end = 10.dp))
                MonoText(Repo.fmt(o.qty), 16, color = if (here) C.Ink else C.Muted, modifier = Modifier.padding(end = 12.dp))
                if (here) Box(
                    Modifier.clip(RoundedCornerShape(10.dp)).background(C.Accent).focusProperties { canFocus = false }
                        .clickable { onGo(o.shelf) }.padding(horizontal = 16.dp, vertical = 7.dp),
                ) { Text("Git", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp) }
            }
        }
    }
}

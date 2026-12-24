package tr.arcteknik.depo.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.arcteknik.depo.data.Perm
import tr.arcteknik.depo.data.Product
import tr.arcteknik.depo.data.Repo.Companion.fmt
import tr.arcteknik.depo.ui.AppVm
import tr.arcteknik.depo.ui.C
import tr.arcteknik.depo.ui.Caption
import tr.arcteknik.depo.ui.Card
import tr.arcteknik.depo.ui.Divider
import tr.arcteknik.depo.ui.Hint
import tr.arcteknik.depo.ui.MessageBar
import tr.arcteknik.depo.ui.MonoText
import tr.arcteknik.depo.ui.Route
import tr.arcteknik.depo.ui.Ic
import tr.arcteknik.depo.ui.LabelDialog
import tr.arcteknik.depo.ui.LimitedList
import tr.arcteknik.depo.ui.ProductScanField
import tr.arcteknik.depo.ui.passiveError
import tr.arcteknik.depo.ui.ScanField
import tr.arcteknik.depo.ui.Screen
import tr.arcteknik.depo.ui.Notice
import tr.arcteknik.depo.ui.SecondaryButton
import tr.arcteknik.depo.ui.Tone
import java.text.SimpleDateFormat
import java.util.Locale

private val CardPad = PaddingValues(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 2.dp)

@Composable
fun ProductQueryScreen(vm: AppVm, online: Boolean, version: Int, initial: String?) {
    val db = vm.repo.db
    var productId by remember { mutableStateOf(initial?.let { db.findProduct(it)?.id }) }
    val product = remember(version, productId) { productId?.let { db.productById(it) } }
    val locs = remember(version, productId) { productId?.let { db.locationsOf(it) }.orEmpty() }
    val moves = remember(version, productId) { productId?.let { db.movements(it) }.orEmpty() }
    val homes = remember(version, productId) { productId?.let { db.homeShelves(it) }.orEmpty() }
    // Yönetici "tek rafa düşür" listesine aldıysa ürün sorguda da uyarılır (kaydırmadan görünsün diye kartın üstünde).
    val single = remember(version, productId) { productId?.let { db.singleShelfRows(it) } }

    var label by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }
    // Okutma alanı sabit, ürün bilgisi altta kendi kaydırmasında.
    // Sorgu sonucundan doğrudan eylem (B4): yeniden okutmak gerekmez; izni olmayan düğme görünmez. Raflı eylemler ürünün ilk rafıyla açılır.
    val actions = product?.let { p ->
        val first = locs.firstOrNull()?.shelf
        buildList<Triple<String, androidx.compose.ui.graphics.vector.ImageVector, () -> Unit>> {
            if (vm.can(Perm.PICK) && first != null) add(Triple("Raftan al", Ic.Outbox) { vm.go(Route.Pick(p.id, first)) })
            if (vm.can(Perm.TRANSFER) && first != null) add(Triple("Taşı", Ic.Transfer) { vm.go(Route.Transfer(p.id, first)) })
            if (vm.can(Perm.LABEL)) add(Triple("Etiket bas", Ic.Barcode) { label = true })
            if (vm.can(Perm.SHELF_ARRANGE) && vm.canDepot(db.depot)) add(Triple("Rafı düzenle", Ic.Layers) { vm.go(Route.Count(vm.repo.startArrange().id)) })
        }
    }.orEmpty()
    Screen("Ürün Sorgu", sub = db.depotName(db.depot).ifBlank { null }, online = online, onBack = { vm.back() }, scroll = false, footer = if (actions.isEmpty()) null else ({ ActionGrid(actions) })) {
        if (label && product != null) {
            LabelDialog("Ürün etiketi", product.name, { n -> label = false; vm.printLabel("PRODUCT", product.id, n) }, { label = false })
        }
        ProductScanField(
            vm, "Ürün okutun", product?.let { "Son okunan: ${it.code}" } ?: "Barkod ya da ürün kodu",
            onProduct = { productId = it.id; vm.feedback.ok() },
            onOther = { code -> db.shelfExists(code).also { if (it) vm.replace(Route.ShelfQuery(code.uppercase())) } },
            askPassive = false,
        )
        MessageBar(vm.message?.first, vm.message?.second == true)
        if (product == null) {
            Hint("Ürünün barkodunu okutun ya da isimle arayın. Hangi rafta kaç adet olduğu ve son hareketleri görünür.")
            return@Screen
        }
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (product.passive) Notice("Üstündeki barkod eski karta ait. Barkodu yeni kartınkiyle değiştirin.", Tone.Err, title = "Ürün Vega'da pasif", icon = Ic.Warning)
            if (single != null) {
                Notice(
                    "Bu ürünün ${single.size} rafı var. Tek rafta toplayın; hangi rafın kalacağına siz karar verin.\n" +
                        single.joinToString("\n") { "${it.shelf} · ${fmt(it.qty)} ${product.unit.lowercase()}${if (it.address) "" else " · adresi yok"}" },
                    Tone.Warn, title = "Tek rafa düşürülecek", icon = Ic.Warning,
                )
                if (vm.can(Perm.PUTAWAY)) SecondaryButton("Rafa Kaldır'da aç", { vm.go(Route.PutAwayProduct(product.id)) }, Modifier.fillMaxWidth())
            }
            ProductCard(product, locs.sumOf { it.qty }, remember(version, productId) { db.pendingPutAway(product.id) }, limited = db.shelfScope.isNotEmpty())
            if (homes.isNotEmpty()) {
                // Ürünün raf adresleri (zimmet): yanlış adres buradan hemen silinir; rafın kendisi ve raftaki miktar değişmez.
                Card(padding = CardPad) {
                    Caption("Raf adresleri")
                    homes.forEach { h ->
                        Divider()
                        Row(Modifier.fillMaxWidth().padding(start = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            val here = locs.firstOrNull { it.shelf == h }?.qty ?: 0.0
                            Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
                                MonoText(h)
                                Hint(if (here > 0) "rafta ${fmt(here)}" else "rafta stok yok")
                            }
                            if (vm.can(Perm.HOME_REMOVE)) Text(
                                "Sil", color = C.Err, fontWeight = FontWeight.SemiBold, fontSize = 15.sp,
                                modifier = Modifier.focusProperties { canFocus = false }.clickable { removing = h }.padding(horizontal = 14.dp, vertical = 12.dp),
                            )
                        }
                    }
                }
            }
            Card(padding = CardPad) {
                Caption("Raf dağılımı")
                if (locs.isEmpty()) Hint("Bu ürün hiçbir rafta görünmüyor.", Modifier.padding(bottom = 10.dp))
                val max = locs.maxOfOrNull { it.qty } ?: 1.0
                locs.forEach { l ->
                    Divider()
                    Row(Modifier.fillMaxWidth().clickable { vm.go(Route.ShelfQuery(l.shelf)) }.padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                        MonoText(l.shelf, modifier = Modifier.width(92.dp))
                        Box(Modifier.weight(1f).padding(end = 10.dp)) {
                            Box(Modifier.fillMaxWidth((l.qty / max).toFloat().coerceIn(0.04f, 1f)).height(6.dp).clip(RoundedCornerShape(3.dp)).background(C.Bar))
                        }
                        MonoText(fmt(l.qty), modifier = Modifier.width(48.dp))
                    }
                }
            }
            if (moves.isNotEmpty()) {
                Card(padding = CardPad) {
                    Caption("Son hareketler (bu cihaz)")
                    val f = SimpleDateFormat("dd.MM HH:mm", Locale("tr"))
                    moves.forEach { m ->
                        Divider()
                        Row(Modifier.padding(vertical = 7.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            MonoText(f.format(m.ts), size = 13, weight = FontWeight.Medium, color = C.Muted)
                            Text(m.text, Modifier.weight(1f), fontSize = 13.sp)
                            MonoText((if (m.qty > 0) "+" else "") + fmt(m.qty), size = 13, color = if (m.qty >= 0) C.Ok else C.Warn)
                        }
                    }
                }
            }
        }
    }
    removing?.let { h ->
        val p = product
        if (p != null) {
            AlertDialog(
                onDismissRequest = { removing = null },
                title = { Text("Raf adresi silinsin mi?") },
                text = { Text("${p.name} ürününün $h raf adresi silinir. Raf ve raftaki miktar değişmez; yönetici programında ve Vega kartında da kalkar.") },
                confirmButton = {
                    TextButton({
                        vm.repo.removeHome(p, h, vm.userName)
                        removing = null
                        vm.saved("${p.code}: $h adresi silindi")
                    }, Modifier.focusProperties { canFocus = false }) { Text("Sil", color = C.Err, fontWeight = FontWeight.Bold) }
                },
                dismissButton = { TextButton({ removing = null }, Modifier.focusProperties { canFocus = false }) { Text("Vazgeç") } },
            )
        }
    }
}

@Composable
fun ProductCard(p: Product, onShelves: Double, pending: Double, limited: Boolean = false) {
    Card {
        Column {
            Text(p.name, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            MonoText(listOfNotNull(p.code, p.unit).joinToString(" · "), size = 13, weight = FontWeight.Medium, color = C.Muted)
        }
        // Raf sınırı olan kullanıcı raflardaki toplamın yalnız bir kısmını görür; Vega ile karşılaştırma yanıltır, gösterilmez.
        if (limited) {
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(C.LineSoft).padding(horizontal = 10.dp, vertical = 8.dp)) {
                Text("Vega stoku ${fmt(p.vegaStock)} · yetkili raflarınızda ${fmt(onShelves)}", fontSize = 13.sp, color = C.Text2)
            }
            return@Card
        }
        // Vega stoku kabul edilip henüz rafa kaldırılmamış malı da içerir; o kısım fark sayılmaz.
        val diff = onShelves + pending - p.vegaStock
        val equal = Math.abs(diff) < 0.0001
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(if (equal) C.OkBg else C.WarnBg).padding(horizontal = 10.dp, vertical = 8.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Vega stoku ${fmt(p.vegaStock)} · raflarda ${fmt(onShelves)}", fontSize = 13.sp, color = if (equal) C.OkText else C.WarnText)
                Text(if (equal) "Eşit ✓" else "Fark ${if (diff > 0) "+" else ""}${fmt(diff)}", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = if (equal) C.OkText else C.WarnText)
            }
            if (pending > 0) Text("Rafa kaldırılmayı bekleyen ${fmt(pending)}", fontSize = 12.sp, color = if (equal) C.OkText else C.WarnText)
        }
    }
}

@Composable
fun ShelfQueryScreen(vm: AppVm, online: Boolean, version: Int, initial: String?) {
    val db = vm.repo.db
    var shelf by remember { mutableStateOf(initial) }
    var shelfLabel by remember { mutableStateOf(false) }
    val items = remember(version, shelf) { shelf?.let { db.shelfContents(it) }.orEmpty() }

    Screen(
        "Raf Sorgu", sub = listOfNotNull(shelf, db.depotName(db.depot).ifBlank { null }).joinToString(" · ").ifBlank { null }, online = online, onBack = { vm.back() }, scrollKey = shelf,
        // Düğmeler altta sabit: uzun raf listesi bunları ekran dışına itmesin.
        footer = if (shelf != null) ({
            ActionGrid(buildList {
                if (vm.can(Perm.TRANSFER)) add(Triple("Taşı", Ic.Transfer) { vm.go(Route.Transfer(from = shelf)) })
                if (vm.can(Perm.LABEL)) add(Triple("Etiket bas", Ic.Barcode) { shelfLabel = true })
            })
        }) else null,
    ) {
        ScanField("Raf okutun", shelf?.let { "Son okunan: $it" } ?: "Raf etiketindeki barkod", true, vm.repo.prefs.cameraButton, { code ->
            val s = code.uppercase()
            when {
                db.shelfExists(s) -> { shelf = s; vm.feedback.ok() }
                db.findProduct(code) != null -> vm.replace(Route.ProductQuery(code))
                passiveError(vm, code) -> Unit
                else -> vm.error("\"$s\" tanımlı bir raf değil")
            }
        })
        MessageBar(vm.message?.first, vm.message?.second == true)
        if (shelf == null) return@Screen
        Card(padding = CardPad) {
            val waiting = items.count { it.qty <= 0 }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Caption("$shelf rafında ${items.size - waiting} ürün" + if (waiting > 0) " · $waiting sayılmadı" else "")
                Caption("Miktar")
            }
            if (items.isEmpty()) Hint("Raf boş.", Modifier.padding(bottom = 10.dp))
            LimitedList(items, { it.product.id }, limit = 80) { l ->
                Divider()
                Row(
                    Modifier.fillMaxWidth().clickable { vm.go(Route.ProductQuery(l.product.code)) }.padding(vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(l.product.name, fontWeight = FontWeight.SemiBold)
                        MonoText(l.product.code + if (l.assigned) " · zimmetli" else "", size = 12, weight = FontWeight.Medium, color = C.Muted)
                    }
                    // Zimmetli olup rafta hiç sayılmamış ürün.
                    if (l.qty > 0) MonoText(fmt(l.qty), size = 17, modifier = Modifier.width(56.dp))
                    else Text("sayılmadı", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = C.WarnText, modifier = Modifier.width(72.dp), textAlign = TextAlign.End)
                }
            }
        }
        if (shelfLabel) {
            LabelDialog("Raf etiketi", shelf!!, { n -> shelfLabel = false; vm.printLabel("SHELF", shelf!!, n) }, { shelfLabel = false })
        }
    }
}

/** Sorgu sonucundaki eylem düğmeleri, ikişerli ızgara (B4). Düğmeler odak almaz (SecondaryButton). */
@Composable
private fun ActionGrid(items: List<Triple<String, androidx.compose.ui.graphics.vector.ImageVector, () -> Unit>>) {
    items.chunked(2).forEach { row ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            row.forEach { (t, ic, go) -> SecondaryButton(t, go, Modifier.weight(1f), icon = ic) }
            if (row.size == 1) Spacer(Modifier.weight(1f))
        }
    }
}

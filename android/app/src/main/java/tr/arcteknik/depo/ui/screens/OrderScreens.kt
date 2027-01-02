package tr.arcteknik.depo.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.launch
import tr.arcteknik.depo.data.DraftKind
import tr.arcteknik.depo.data.Order
import tr.arcteknik.depo.data.OrderLine
import tr.arcteknik.depo.data.OrderPick
import tr.arcteknik.depo.data.Product
import tr.arcteknik.depo.data.Repo.Companion.fmt
import tr.arcteknik.depo.data.TransferLine
import tr.arcteknik.depo.ui.AppVm
import tr.arcteknik.depo.ui.C
import tr.arcteknik.depo.ui.Caption
import tr.arcteknik.depo.ui.Card
import tr.arcteknik.depo.ui.DocLockEffect
import tr.arcteknik.depo.ui.DocTakenScreen
import tr.arcteknik.depo.ui.DraftSaver
import tr.arcteknik.depo.ui.Hint
import tr.arcteknik.depo.ui.Ic
import tr.arcteknik.depo.ui.LastScan
import tr.arcteknik.depo.ui.LastScanBar
import tr.arcteknik.depo.ui.LeaveDocDialog
import tr.arcteknik.depo.ui.LockState
import tr.arcteknik.depo.ui.LockTag
import tr.arcteknik.depo.ui.LocksPoller
import tr.arcteknik.depo.ui.MessageBar
import tr.arcteknik.depo.ui.MonoText
import tr.arcteknik.depo.ui.Notice
import tr.arcteknik.depo.ui.OtherShelf
import tr.arcteknik.depo.ui.OtherShelves
import tr.arcteknik.depo.ui.PrimaryButton
import tr.arcteknik.depo.ui.ProductScanField
import tr.arcteknik.depo.ui.Route
import tr.arcteknik.depo.ui.Screen
import tr.arcteknik.depo.ui.SecondaryButton
import tr.arcteknik.depo.ui.StepTabs
import tr.arcteknik.depo.ui.Tone
import tr.arcteknik.depo.ui.draftLine

// ---- Sipariş listesi ----------------------------------------------------------------------

/** Siparişin yaşı: "bugün", "dün", "3 gün". */
internal fun orderAge(date: Long): String {
    if (date <= 0) return ""
    val gun = ((System.currentTimeMillis() - date) / 86_400_000L).toInt()
    return when {
        gun <= 0 -> "bugün"
        gun == 1 -> "dün"
        else -> "$gun gün"
    }
}

@Composable
private fun AgePill(date: Long) {
    val t = orderAge(date)
    if (t.isEmpty()) return
    val eski = t != "bugün"
    Box(Modifier.clip(RoundedCornerShape(8.dp)).background(if (eski) C.WarnBg else C.AccentBg).padding(horizontal = 8.dp, vertical = 2.dp)) {
        Text(t, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = if (eski) C.WarnText else C.AccentDark)
    }
}

/**
 * Sipariş Hazırla listesi: çalışılan depodaki açık siparişler, en eskisi üstte. "Bekleyen" sekmesi herkesin işi, "Benim" bu
 * kullanıcının başladığı (ya da cihazda yarım bıraktığı) siparişler. Kart başka terminalde açıksa kilit satırı görünür.
 */
@Composable
fun OrderListScreen(vm: AppVm, online: Boolean, version: Int) {
    val db = vm.repo.db
    val info = remember(version) { vm.repo.orderInfo() }
    val d = db.depot
    val half = remember(version) { vm.repo.draftInfos(DraftKind.ORDER) }
    val all = info.orders.filter { it.depot == d && vm.canDepot(it.depot) }.sortedBy { it.date }
    val others = info.orders.filter { it.depot != d && vm.canDepot(it.depot) }
    var tab by remember { mutableStateOf(0) }
    val mine = all.filter { it.picker == vm.userName || half.containsKey(it.id.toString()) }
    val shown = if (tab == 0) all else mine
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LocksPoller(vm)
    Screen(
        "Sipariş Hazırla", sub = if (all.isEmpty()) "Bekleyen sipariş yok" else "${all.size} sipariş bekliyor", online = online, onBack = { vm.back() }, scroll = false,
        footer = {
            MessageBar(vm.message?.first, vm.message?.second == true)
            tr.arcteknik.depo.ui.ActionRow(
                "Geri", { vm.back() },
                if (busy) "Yenileniyor…" else "Yenile", {
                    busy = true
                    scope.launch {
                        val err = vm.sync.run()
                        busy = false
                        if (err == null) vm.ok("Liste yenilendi") else vm.error("Yenilenemedi: $err")
                    }
                },
                primaryEnabled = !busy, primaryIcon = Ic.Refresh,
            )
        },
    ) {
        StepTabs(listOf("Bekleyen", "Benim" + if (mine.isNotEmpty()) " (${mine.size})" else ""), tab) { tab = it }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (!info.on) Notice("Sipariş hazırlama bu sunucuda açık değil. Yönetici programında Ayarlar › Sipariş hazırlama.", Tone.Info, icon = Ic.Info)
            else if (shown.isEmpty()) Notice(
                if (tab == 1) "Başladığınız sipariş yok." else "Bu depoda hazırlanacak sipariş yok. Vega'da yeni sipariş girilince liste birkaç dakika içinde yenilenir.",
                Tone.Info, icon = Ic.Inbox,
            )
            shown.forEach { o ->
                Card(onClick = { vm.go(Route.OrderPick(o.id)) }) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        MonoText(o.no, size = 16, modifier = Modifier.weight(1f, fill = false))
                        AgePill(o.date)
                    }
                    Text(o.customer, fontSize = 15.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    LockTag(vm, "SIP-${o.id}")
                    val kalem = o.lines.count { it.open > 1e-9 && it.decision != "kapat" }
                    Hint(listOfNotNull("$kalem kalem", o.picker.takeIf { it.isNotBlank() }?.let { "başlayan $it" }, if (o.status == "hazirlaniyor" && o.lines.any { it.decision == "beklet" }) "bekletildi" else null).joinToString(" · "))
                    half[o.id.toString()]?.let { Text(draftLine(it), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = C.Warn) }
                }
            }
            if (others.isNotEmpty()) Hint("Başka depolarda ${others.size} sipariş daha var (${others.map { db.depotName(it.depot).ifBlank { it.depot.toString() } }.distinct().joinToString(", ")}); o depoyu çalışılan depo seçerek hazırlayın.")
        }
    }
}

// ---- Toplama -------------------------------------------------------------------------------

private fun SnapshotStateList<TransferLine>.qtyOf(pid: String, shelf: String? = null): Double =
    filter { it.productId == pid && (shelf == null || it.shelf == shelf) }.sumOf { it.qty }

/** Ürünü [shelf] rafından [delta] kadar artırır/azaltır; azaltmada en son eklenen raftan düşer. */
private fun SnapshotStateList<TransferLine>.change(pid: String, shelf: String?, delta: Double) {
    if (delta > 0 && shelf != null) {
        val i = indexOfFirst { it.productId == pid && it.shelf == shelf }
        val n = (if (i >= 0) this[i].qty else 0.0) + delta
        if (i >= 0) removeAt(i)
        add(TransferLine(pid, n, shelf))
        return
    }
    var kalan = -delta
    for (i in indices.reversed()) {
        if (kalan <= 1e-9) break
        val l = this[i]
        if (l.productId != pid) continue
        val al = minOf(l.qty, kalan)
        kalan -= al
        if (l.qty - al <= 1e-9) removeAt(i) else this[i] = l.copy(qty = l.qty - al)
    }
}

/** Okutulanları (ürün, raf, adet) sipariş satırlarına dağıtır: aynı ürün birden çok satırdaysa satır sırasıyla doldurulur. */
internal fun allocate(order: Order, draft: List<TransferLine>): List<OrderPick> {
    val out = ArrayList<OrderPick>()
    val acik = HashMap<Int, Double>()
    order.lines.forEach { acik[it.line] = it.open }
    for (t in draft) {
        var kalan = t.qty
        for (l in order.lines.filter { it.productId == t.productId }) {
            if (kalan <= 1e-9) break
            val al = minOf(kalan, acik[l.line] ?: 0.0)
            if (al <= 1e-9) continue
            acik[l.line] = (acik[l.line] ?: 0.0) - al
            kalan -= al
            out += OrderPick(l.line, t.productId, t.shelf, al)
        }
    }
    return out
}

/** Satır başına bu ekranda toplanan (henüz gönderilmemiş) miktar. */
private fun pickedNow(order: Order, draft: List<TransferLine>): Map<Int, Double> =
    allocate(order, draft).groupBy { it.line }.mapValues { e -> e.value.sumOf { it.qty } }

/**
 * Sipariş toplama (tasarım t1-3/4, B7 B8 B9). Satırlar raf sırasına göre gelir: önerilen raf, ürünün bu depoda stoklu
 * raflarından kod sırasıyla ilki (stok yoksa ürünün adresi). Ekranda yalnız şimdiki satır büyük ("Şimdi bu rafa gidin"),
 * sonrakiler küçük. Ürün okutunca önerilen raftan (ya da okutulan raftan) +1 toplanır; adet kartta +/- ile de değişir.
 * "Rafta bulamadım": Eksik say ya da Atla, sonra dön; ikisinde de raf yöneticiye sayım için bildirilir.
 * Bitir/Eksik/Beklet tek işlem gönderir (Repo.submitOrder); okutulanlar o zamana kadar cihazda saklanır (yarım bırakılabilir).
 */
@Composable
fun OrderPickScreen(vm: AppVm, online: Boolean, version: Int, orderId: Long) {
    val db = vm.repo.db
    val info = remember(version) { vm.repo.orderInfo() }
    val order: Order? = info.orders.firstOrNull { it.id == orderId }
    val draft = vm.orderDraft(orderId)
    DraftSaver({ draft.toList() }) { vm.saveOrderDraft(orderId) }
    DocLockEffect(vm, "SIP-$orderId", "SIPARIS", order?.no ?: orderId.toString())
    LaunchedEffect(vm.docLock.state) {
        if (vm.docLock.state == LockState.LOST) {
            // Okutulanlar cihazda kalır (yarım); sipariş yeniden açılınca devam edilir.
            vm.error(vm.docLock.message.ifBlank { "Sipariş başka terminale geçti" } + if (draft.isNotEmpty()) "; okutulanlar bu cihazda saklı" else "")
            vm.back()
        }
    }
    if (vm.docLock.state == LockState.TAKEN) {
        DocTakenScreen(vm, online, order?.no ?: "Sipariş")
        return
    }
    if (order == null) {
        Screen("Sipariş Hazırla", online = online, onBack = { vm.back() }) {
            Notice("Bu sipariş artık açık görünmüyor (hazırlanmış, Vega'da işlenmiş ya da iptal edilmiş olabilir).", Tone.Warn, icon = Ic.Warning)
            if (draft.isNotEmpty()) {
                Hint("Bu sipariş için yarım bırakılmış ${fmt(draft.sumOf { it.qty })} adet toplama saklı. Mal raftan alındıysa rafına geri koyun.")
                SecondaryButton("Yarım toplamayı sil", { vm.dropOrderDraft(orderId) })
            }
            SecondaryButton("Geri", { vm.back() })
        }
        return
    }

    val dep = order.depot
    var shelf by remember { mutableStateOf<String?>(null) }
    val skipped = remember { mutableStateListOf<Int>() }
    val notFound = remember { mutableStateListOf<OrderPick>() }
    val decisions = remember { mutableStateMapOf<Int, String>() }
    var elsewhere by remember { mutableStateOf<Pair<String, String?>?>(null) }
    var tick by remember { mutableStateOf(0) }
    var last by remember { mutableStateOf<LastScan?>(null) }
    var missAsk by remember { mutableStateOf<OrderLine?>(null) }
    var finishAsk by remember { mutableStateOf(false) }
    var shortAsk by remember { mutableStateOf(false) }
    var leaveAsk by remember { mutableStateOf(false) }

    val now = pickedNow(order, draft)
    fun left(l: OrderLine) = (l.open - (now[l.line] ?: 0.0)).coerceAtLeast(0.0)

    /** Önerilen raf: bu depoda stoklu (ekrandaki toplama düşülmüş) raflardan kod sırasıyla ilki; yoksa ürünün adresi. */
    fun suggest(pid: String): String {
        // Raf yetkisi (TK* gibi) varsa yalnız yetkili raflar önerilir; sunucu yetkisiz raftan toplamayı reddeder.
        val stok = db.locationsOf(pid, dep).filter { it.qty - draft.qtyOf(pid, it.shelf) > 1e-9 && db.shelfAllowed(it.shelf) }.sortedBy { it.shelf }
        return stok.firstOrNull()?.shelf ?: db.homeShelves(pid, dep).firstOrNull { db.shelfAllowed(it) } ?: ""
    }

    // B9: açık satırlar önerilen rafa göre sıralı; atlananlar ("sonra dön") sona, rafı bilinmeyenler en sona.
    val todo = order.lines
        .filter { left(it) > 1e-9 && it.decision != "kapat" && decisions[it.line] != "kapat" }
        .map { it to suggest(it.productId) }
        .sortedWith(compareBy<Pair<OrderLine, String>> { it.first.line in skipped }.thenBy { it.second.isEmpty() }.thenBy { it.second }.thenBy { it.first.line })
    val current = todo.firstOrNull()

    fun otherShelves(pid: String, except: String?): List<OtherShelf> =
        db.locationsOf(pid, dep).filter { it.shelf != except && it.qty - draft.qtyOf(pid, it.shelf) > 1e-9 }
            .sortedBy { it.shelf }.map { OtherShelf(it.shelf, it.qty - draft.qtyOf(pid, it.shelf)) }

    fun nameOf(l: OrderLine) = db.productById(l.productId, dep)?.name ?: l.name.ifBlank { l.productId }

    fun add(pid: String, at: String, n: Double = 1.0): Boolean {
        val lines = order.lines.filter { it.productId == pid }
        val bos = lines.sumOf { left(it) }
        val p = db.productById(pid, dep)
        if (bos <= 1e-9) { vm.error("${p?.name ?: pid}: siparişteki adedin hepsi toplandı"); return false }
        val miktar = minOf(n, bos)
        draft.change(pid, at, miktar)
        tick++
        last = LastScan(tick, p?.name ?: pid, pid, at)
        elsewhere = null
        vm.ok("${p?.name ?: pid} · $at · ${fmt(lines.sumOf { (now[it.line] ?: 0.0) + it.picked } + miktar)}/${fmt(lines.sumOf { it.qty })}")
        return true
    }

    fun onProduct(p: Product) {
        val lines = order.lines.filter { it.productId == p.id }
        if (lines.isEmpty()) return vm.error("${p.name} bu siparişte yok")
        if (lines.all { left(it) <= 1e-9 }) return vm.error("${p.name}: siparişteki adedin hepsi toplandı")
        val at = shelf ?: suggest(p.id)
        if (at.isEmpty()) { elsewhere = p.id to null; return vm.error("${p.name} bu depoda hiçbir rafta görünmüyor; aldığınız rafı okutun") }
        // Rafta kayıtlı stok yok: mal başka rafta görünüyorsa oraya yönlendirilir. Hiçbir rafta görünmüyorsa elde olan mal geçerlidir ve
        // toplanır (raf stoku sunucuda sıfırın altına inmez): Ortaş'ta açık siparişlerdeki ürünlerin yarısı böyle (2027-01-02).
        if (!db.isSpecialShelf(at) && db.qtyAt(p.id, at, dep) - draft.qtyOf(p.id, at) <= 1e-9 && otherShelves(p.id, at).isNotEmpty()) {
            elsewhere = p.id to at
            return vm.error("${p.name} $at rafında görünmüyor")
        }
        add(p.id, at)
    }

    fun onShelf(code: String): Boolean {
        val s = code.trim().uppercase()
        if (!db.isSpecialShelf(s) && db.shelfExists(s, dep) && !db.shelfAllowed(s)) {
            vm.error("$s rafı yetkinizin dışında (yetkili raflar: ${db.shelfScope.joinToString(", ")})")
            return true
        }
        if (db.isSpecialShelf(s) || db.shelfExists(s, dep)) {
            shelf = s
            vm.ok("Raf $s")
            return true
        }
        return false
    }

    fun submit(finalDecision: String?) {
        val picks = allocate(order, draft.toList())
        val dec = HashMap<Int, String>(decisions)
        if (finalDecision != null) order.lines.filter { left(it) > 1e-9 && dec[it.line] == null && it.decision != "kapat" }.forEach { dec[it.line] = finalDecision }
        vm.repo.submitOrder(order, picks, dec, notFound.toList(), vm.userName)
        vm.dropOrderDraft(orderId)
        val eksik = dec.count { it.value == "kapat" }
        vm.saved(
            when {
                dec.values.any { it == "beklet" } -> "${order.no} bekletildi · toplanan ${fmt(picks.sumOf { it.qty })}"
                eksik > 0 -> "${order.no} hazır · $eksik satır eksik"
                else -> "${order.no} hazır"
            },
        )
        vm.back()
    }

    val totalQty = order.lines.sumOf { it.qty }
    val totalDone = order.lines.sumOf { it.picked + (now[it.line] ?: 0.0) }
    val missingQty = todo.sumOf { left(it.first) }
    BackHandler(enabled = draft.isNotEmpty()) { leaveAsk = true }
    Screen(
        order.no, sub = order.customer, online = online, monoTitle = true,
        onBack = { if (draft.isNotEmpty()) leaveAsk = true else vm.back() }, scroll = false,
        footer = {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                SecondaryButton("Eksik", { shortAsk = true }, Modifier.weight(1f).heightIn(min = 56.dp), enabled = todo.isNotEmpty())
                SecondaryButton("Beklet", { submit("beklet") }, Modifier.weight(1f).heightIn(min = 56.dp))
                PrimaryButton("Bitir", { if (todo.isEmpty()) submit(null) else finishAsk = true }, Modifier.weight(1f), coral = true)
            }
        },
    ) {
        // Şimdiki satır ve okutma alanı sabit (okutma alanı odak alınca kart kaydırılıp gizlenmesin); yalnız alttaki liste kayar.
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (order.note.isNotBlank()) Notice(order.note, Tone.Info, icon = Ic.Info)
            if (current == null) {
                Notice("Bütün satırlar toplandı. Bitir ile siparişi hazır olarak kaydedin.", Tone.Ok, icon = Ic.Check)
            } else {
                val (l, raf) = current
                val gid = shelf ?: raf
                val done = l.picked + (now[l.line] ?: 0.0)
                Column(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(C.Surface).border(2.dp, C.Coral, RoundedCornerShape(16.dp)).padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(Ic.Pin, null, tint = C.Muted, modifier = Modifier.size(16.dp))
                        Text(if (gid.isBlank()) "Rafı bilinmiyor · rafı okutun" else "Şimdi bu rafa gidin", fontSize = 13.sp, color = C.Muted, modifier = Modifier.weight(1f))
                        // B8: rafta yoksa (sayılır ya da atlanır); küçük ekranda yer kaplamasın diye başlık satırında.
                        Text(
                            "Rafta bulamadım", color = C.Err, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                            modifier = Modifier.focusProperties { canFocus = false }.clickable { missAsk = l }.padding(vertical = 4.dp, horizontal = 2.dp),
                        )
                    }
                    if (gid.isNotBlank()) MonoText(gid, size = 32, weight = FontWeight.Bold, color = C.Accent)
                    Text(nameOf(l), fontSize = 17.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Hint(listOfNotNull(db.productById(l.productId, dep)?.code ?: l.code.ifBlank { null }, if (l.line in skipped) "atlandı, sonra dönüldü" else null).joinToString(" · "))
                    if (db.productById(l.productId, dep) == null) Notice("Bu ürün terminalde yok (kart pasif ya da ürün listesi dışında). Rafından alıp eksik sayın ya da yöneticiye bildirin.", Tone.Warn, icon = Ic.Warning)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("${fmt(done)} / ${fmt(l.qty)} toplandı", fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            l.unit.takeIf { it.isNotBlank() && !it.equals("ADET", true) }?.let { Hint(it.lowercase()) }
                        }
                        // Okutmadan da artırılır (barkodsuz ürün); azaltma bu ekranda toplananı geri alır.
                        tr.arcteknik.depo.ui.QtyStepper(
                            now[l.line] ?: 0.0,
                            { v ->
                                val d = v - (now[l.line] ?: 0.0)
                                if (d > 1e-9) { if (gid.isBlank()) vm.error("Önce rafı okutun") else add(l.productId, gid, d) }
                                else if (d < -1e-9) { draft.change(l.productId, null, d); tick++ }
                            },
                            max = l.open, small = true,
                        )
                    }
                    Box(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)).background(C.LineSoft)) {
                        Box(Modifier.fillMaxWidth(if (l.qty > 0) (done / l.qty).toFloat().coerceIn(0f, 1f) else 0f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(C.Accent))
                    }
                }
            }
            ProductScanField(
                vm, "Rafı ya da ürünü okutun",
                // Kart neyin okutulacağını zaten söylüyor; alt yazı yalnız başka raf okutulunca (küçük ekranda yer kalsın).
                if (shelf == null) "" else "Raf $shelf · ürünleri okutun",
                ::onProduct, onOther = ::onShelf, showSearchLink = false,
            )
            shelf?.let { s ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Hint("Okutulan raf: $s", Modifier.weight(1f))
                    Text("Önerilene dön", color = C.Info, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clickable { shelf = null }.padding(6.dp))
                }
            }
            MessageBar(vm.message?.takeIf { it.second }?.first, true)
            elsewhere?.let { (pid, from) ->
                OtherShelves(db.productById(pid, dep)?.name ?: pid, otherShelves(pid, from), { to -> shelf = to; elsewhere = null; vm.ok("Raf $to") }, { elsewhere = null })
            }
            // Sonraki satırlar küçük: raf · ürün · kalan.
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val sonra = todo.drop(1)
            if (sonra.isNotEmpty()) {
                Caption("SONRA · ${sonra.size} KALEM")
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(C.Surface).border(1.dp, C.Line, RoundedCornerShape(12.dp))) {
                    sonra.take(8).forEachIndexed { i, (l, raf) ->
                        if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(C.LineSoft))
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            MonoText(raf.ifBlank { "—" }, size = 13, color = C.Accent)
                            Text(nameOf(l), fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            Text(fmt(left(l)), fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        }
                    }
                    if (sonra.size > 8) Hint("+${sonra.size - 8} kalem daha", Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
                }
            }
            val bitenler = order.lines.filter { (left(it) <= 1e-9 || decisions[it.line] == "kapat") && (it.picked + (now[it.line] ?: 0.0) > 1e-9 || decisions[it.line] == "kapat") }
            if (bitenler.isNotEmpty()) {
                Caption("TOPLANAN · ${fmt(totalDone)} / ${fmt(totalQty)}")
                bitenler.forEach { l ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(if (decisions[l.line] == "kapat") Ic.Warning else Ic.Check, null, tint = if (decisions[l.line] == "kapat") C.Warn else C.Ok, modifier = Modifier.size(16.dp))
                        Text(nameOf(l), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f), color = C.Text2)
                        Text("${fmt(l.picked + (now[l.line] ?: 0.0))}/${fmt(l.qty)}", fontSize = 13.sp, color = C.Text2)
                    }
                }
            }
            }
        }
        LastScanBar(last) { draft.change(it.productId, null, -1.0); tick++ }
    }

    // B8: Rafta bulamadım. Eksik say (satır eksikle kapanır) ya da atla (sona gider). İkisinde de raf sayıma işaretlenir.
    missAsk?.let { l ->
        val raf = shelf ?: suggest(l.productId)
        OrderSheet(
            "Rafta bulamadım",
            "${nameOf(l)}" + (if (raf.isNotBlank()) " · $raf" else "") + ". Raf yöneticiye sayım için bildirilir.",
            listOfNotNull(
                Triple("Eksik say", true) { decisions[l.line] = "kapat"; if (raf.isNotBlank()) notFound += OrderPick(l.line, l.productId, raf, 0.0); missAsk = null; vm.ok("${nameOf(l)} eksik sayıldı") },
                Triple("Atla, sonra dön", false) { if (l.line !in skipped) skipped += l.line; if (raf.isNotBlank()) notFound += OrderPick(l.line, l.productId, raf, 0.0); shelf = null; missAsk = null },
                if (otherShelves(l.productId, raf).isNotEmpty()) Triple("Başka raflara bak", false) { elsewhere = l.productId to raf; missAsk = null } else null,
            ),
        ) { missAsk = null }
    }
    if (finishAsk || shortAsk) {
        OrderSheet(
            "${fmt(missingQty)} adet eksik kaldı",
            if (finishAsk) "${todo.size} satır tamamlanmadı. Sipariş kalanı ne olsun?" else "Toplanmayan ${todo.size} satır eksikle kapatılsın mı?",
            listOf(
                Triple("Eksikle kapat", true) { finishAsk = false; shortAsk = false; submit("kapat") },
                Triple("Beklet, sipariş açık kalsın", false) { finishAsk = false; shortAsk = false; submit("beklet") },
            ),
        ) { finishAsk = false; shortAsk = false }
    }
    if (leaveAsk) {
        LeaveDocDialog(
            "Toplananlar ne olsun?",
            "${fmt(draft.sumOf { it.qty })} adet toplandı, henüz kaydedilmedi.",
            onHalf = { leaveAsk = false; vm.back() },
            commitLabel = "Kaydet, sipariş açık kalsın", onCommit = { leaveAsk = false; submit("beklet") },
            discardLabel = "Toplananları at", onDiscard = { leaveAsk = false; vm.dropOrderDraft(orderId); vm.back() },
            onStay = { leaveAsk = false },
        )
    }
}

/** Alttan açılan karar penceresi (tasarım t1-4): başlık, açıklama, büyük seçenekler ve Vazgeç. Düğmeler odak almaz. */
@Composable
private fun OrderSheet(title: String, text: String, options: List<Triple<String, Boolean, () -> Unit>>, onDismiss: () -> Unit) {
    val noFocus = Modifier.fillMaxWidth().focusProperties { canFocus = false }
    Dialog(onDismissRequest = onDismiss) {
        Column(
            Modifier.clip(RoundedCornerShape(20.dp)).background(C.Surface).verticalScroll(rememberScrollState()).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(title, fontSize = 19.sp, fontWeight = FontWeight.Bold)
            Text(text, color = C.Text2, fontSize = 14.sp)
            options.forEach { (label, primary, action) ->
                if (primary) PrimaryButton(label, action, noFocus, coral = true, icon = null)
                else SecondaryButton(label, action, noFocus.heightIn(min = 56.dp))
            }
            Text(
                "Vazgeç", Modifier.fillMaxWidth().focusProperties { canFocus = false }.clickable(onClick = onDismiss).padding(12.dp),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center, fontWeight = FontWeight.SemiBold, color = C.Text2,
            )
        }
    }
}

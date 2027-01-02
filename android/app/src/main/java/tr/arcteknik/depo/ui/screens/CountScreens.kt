package tr.arcteknik.depo.ui.screens

import androidx.compose.ui.draw.alpha
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.arcteknik.depo.data.CountDiff
import tr.arcteknik.depo.data.CountLine
import tr.arcteknik.depo.data.Kapsam
import tr.arcteknik.depo.data.Repo.Companion.fmt
import tr.arcteknik.depo.data.Perm
import tr.arcteknik.depo.data.Product
import tr.arcteknik.depo.data.CountSession
import tr.arcteknik.depo.data.SHELFLESS
import tr.arcteknik.depo.data.isArrangeId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import tr.arcteknik.depo.sync.CountClaim
import tr.arcteknik.depo.sync.ShelfClaim
import tr.arcteknik.depo.ui.draftWhen
import tr.arcteknik.depo.ui.AppVm
import tr.arcteknik.depo.ui.ActionRow
import tr.arcteknik.depo.ui.ShelfCard
import tr.arcteknik.depo.ui.C
import tr.arcteknik.depo.ui.Caption
import tr.arcteknik.depo.ui.Card
import tr.arcteknik.depo.ui.Divider
import tr.arcteknik.depo.ui.Hint
import tr.arcteknik.depo.ui.LimitedList
import tr.arcteknik.depo.ui.MessageBar
import tr.arcteknik.depo.ui.MonoText
import tr.arcteknik.depo.ui.Notice
import tr.arcteknik.depo.ui.PrimaryButton
import tr.arcteknik.depo.ui.QtyStepper
import tr.arcteknik.depo.ui.Route
import tr.arcteknik.depo.ui.ProductScanField
import tr.arcteknik.depo.ui.ScanField
import tr.arcteknik.depo.ui.Screen
import tr.arcteknik.depo.ui.SecondaryButton
import tr.arcteknik.depo.ui.Toggle
import tr.arcteknik.depo.ui.Tone
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope

@Composable
fun CountListScreen(vm: AppVm, online: Boolean, version: Int) {
    val sessions = remember(version, vm.user) { vm.repo.db.countSessions().filter { vm.canSeeCount(it) } }
    val blind = vm.can(Perm.COUNT_BLIND)
    val free = vm.can(Perm.COUNT_FREE)
    Screen("Sayım", online = online, onBack = { vm.back() }, scroll = false, footer = if ((blind || free) && vm.canDepot(vm.repo.db.depot)) ({
        if (blind) SecondaryButton("Raf sayımı başlat (kör)", { vm.go(Route.Count(vm.repo.startFreeCount(blind = true).id)) })
        if (free) SecondaryButton("Serbest sayım başlat", { vm.go(Route.Count(vm.repo.startFreeCount().id)) })
    }) else null) {
        Hint(if (vm.can(Perm.COUNT)) "Yönetici programında açılan sayımlar burada görünür." else "Başlattığınız sayımlar burada görünür.")
        LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(sessions, key = { it.id }) { s ->
                val lines = remember(version) { vm.repo.db.countedShelves(s.id).size }
                val inScope = remember(version) { vm.repo.db.scopeShelves(s).size }
                Card(onClick = { vm.go(Route.Count(s.id)) }) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        MonoText(s.no)
                        Hint(if (s.blind) "Kör sayım" else "Açık sayım")
                    }
                    Text(s.title, fontWeight = FontWeight.SemiBold)
                    if (s.closedByAdmin) Text("Yönetici kapattı · saydıklarınız gönderilmedi, açıp gönderin", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = C.WarnText)
                    if (s.users != null) Text("Size verildi", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = C.Info)
                    if (s.scope.isNotEmpty()) MonoText("Raflar: " + s.scope.joinToString(", "), size = 13, weight = FontWeight.Medium, color = C.Text2)
                    if (s.shelfless) {
                        val counted = remember(version) { vm.repo.db.countLines(s.id).filter { it.qty > 0 } }
                        Hint("Rafsız sayım · " + (if (s.products.isNotEmpty()) "yalnız ${s.products.size} ürün · " else "") + (if (counted.isEmpty()) "henüz ürün okutulmadı" else "${counted.distinctBy { it.product.id }.size} ürün, ${fmt(counted.sumOf { it.qty })} adet okutuldu") + (s.sentAt?.let { " · son gönderim ${draftWhen(it)}" } ?: ""))
                    } else Hint(
                        (if (s.products.isNotEmpty()) "Yalnız ${s.products.size} ürün · " else "") + when {
                            s.scope.isNotEmpty() -> "Bu cihazda $lines / $inScope raf sayıldı"
                            lines == 0 -> "Henüz raf sayılmadı"
                            else -> "$lines raf sayıldı"
                        },
                    )
                }
            }
        }
        if (sessions.isEmpty()) Hint("Açık sayım yok.")
    }
}

/** Okutulanlar listesinde ilk çizilen satır (son okutulan üstte); binlerce satır birden çizilince ekran donuyordu, kalanı "Daha fazla göster"de. */
private const val LIST_FIRST = 100

/**
 * Raf okut → ürünleri okut (her okutma +1) → sonraki raf. Raf Düzenle (rafta duran malı rafa tanımlama) aynı ekranı
 * kullanır, yalnız metinler farklıdır: "sayım" sözcüğü orada geçmez.
 */
@Composable
fun CountScreen(vm: AppVm, online: Boolean, version: Int, sessionId: String) {
    val db = vm.repo.db
    val arrange = isArrangeId(sessionId)
    // Raf Düzenle: okutulmayan ürün rafta kalsın mı (cihaz tercihi, varsayılan evet).
    var keep by remember { mutableStateOf(vm.repo.prefs.arrangeKeepOthers) }
    val session = remember(version) { db.countSession(sessionId) }
    var shelf by remember { mutableStateOf<String?>(null) }
    // Raf Düzenle (Rafa Kaldır gibi): önce ürün, sonra raf okutulur; okutulan ürün o rafa yazılır.
    var pending by remember { mutableStateOf<Product?>(null) }
    var pendingQty by remember { mutableStateOf(1.0) }
    // Son okutulan en üstte (2.6.2): ekran açılırken satırların son okutulma anı alınır, ekranda okutulan anında üste çıkar;
    // +/- ve elle adet satırı yerinden oynatmaz.
    val baseTimes = remember(sessionId) { db.countLineTimes(sessionId) }
    val scanned = remember(sessionId) { mutableStateMapOf<String, Long>() }
    fun scanAt(l: CountLine): Long = scanned[l.shelf + "|" + l.product.id] ?: baseTimes[l.shelf + "|" + l.product.id] ?: 0L
    fun markScan(s: String, p: Product) { scanned[s.uppercase() + "|" + p.id] = System.currentTimeMillis() }
    val lines = remember(version, shelf, scanned.toMap()) { shelf?.let { db.countLines(sessionId, it) }.orEmpty().sortedByDescending { scanAt(it) } }
    val allLines = remember(version, scanned.toMap()) { if (arrange) db.countLines(sessionId).sortedByDescending { scanAt(it) } else emptyList() }
    // Rafta olması gereken (raf stoku ya da zimmet) ama bu sayımda henüz okutulmayan ürünler.
    val contents = remember(version, shelf, session?.depot) { shelf?.let { db.shelfContents(it, session?.depot ?: db.depot) }.orEmpty().filter { session?.covers(it.product.id) != false } }
    val waiting = remember(contents, lines) {
        val counted = lines.map { it.product.id }.toSet()
        contents.filter { it.product.id !in counted }
    }
    // Ürün bazlı sayım (yeniden sayım): açık rafta sayılacak ürünler. Önceki sayımda 0 çıkan ürünün rafta ne stoku ne adresi görünür; raf
    // içeriğinden bulunamaz, sunucunun verdiği raflardan gelir (İsmail, 2027-01-02: "rafa giriyor, ürünleri göremiyor"). null: hazırlanıyor.
    val work = session != null && !arrange && !session.shelfless && session.products.isNotEmpty()
    val given by produceState<Map<String, List<String>>?>(null, session?.productShelvesJson) {
        value = withContext(Dispatchers.IO) { if (work) session!!.productShelves() else emptyMap() }
    }
    val shelfWork by key(shelf) {
        produceState<List<WorkItem>?>(null, version, given) {
            val s = shelf
            val g = given
            if (work && s != null && g != null) value = withContext(Dispatchers.IO) { shelfWorkItems(vm, session!!, s, g) }
        }
    }
    // Bu rafta işi olan ürünlerin henüz bakılmamış öteki rafları. Ürün okutulunca "sayılacak" listesinden düşer; öteki rafı okutulan satırda da
    // yazılmazsa çalışan oraya gitmeyi unutur (İsmail, 2027-01-02: "okuttuktan sonra diğer rafı kayboluyor").
    val goOn = remember(shelfWork, shelf) {
        val s = shelf
        if (s == null) emptyMap() else shelfWork.orEmpty().associate { it.product.id to it.otherMissing(s) }.filterValues { it.isNotEmpty() }
    }
    // Canlı sayım: rafın açıldığı andaki içerik; sonradan konan ürün "beklenen" listesinde ayrıca belirtilir.
    val snap = remember(version, shelf) { if (arrange) null else shelf?.let { db.shelfSnapshot(sessionId, it) } }
    // Raf Düzenle: satırın altında rafta daha önce kaç adet olduğu yazar (okutulan, üstüne eklenir).
    val onShelf = remember(contents) { contents.filter { it.qty > 0 }.associate { it.product.id to it.qty } }
    val shelves = remember(version) { db.countedShelves(sessionId) }
    val scopeShelves = remember(version, session?.scope) { session?.let { db.scopeShelves(it) }.orEmpty() }
    val left = remember(scopeShelves, shelves) { scopeShelves.filter { it !in shelves.toSet() } }
    fun inScope(s: String) = session == null || Kapsam.icinde(s, session.scope)
    fun scopeError(s: String) = vm.error("$s bu sayımda değil; yalnız ${session!!.scope.joinToString(", ")} rafları sayılır")
    DisposableEffect(sessionId) { onDispose { vm.repo.discardEmptyLocal(sessionId) } }
    // Canlı sayım: rafın açıldığı an kaydedilir (sunucu sayarken rafa yapılan hareketi buna göre korur).
    LaunchedEffect(shelf) { if (!arrange) shelf?.let { vm.repo.openShelf(sessionId, it) } }
    // Bölümler karışınca aynı raf ikinci kez okutulursa sorulur (üzerine ekle / baştan say); başka terminal aynı rafı sayıyor ya da
    // saydıysa uyarılır (iki gönderimde en son sayan geçerli olur, sayılar toplanmaz).
    var recount by remember { mutableStateOf<String?>(null) }
    var others by remember { mutableStateOf<Pair<String, List<CountClaim>>?>(null) }
    LaunchedEffect(shelf) { if (!arrange) shelf?.let { s -> vm.countClaim(sessionId, s, null) { if (shelf == s) others = s to it } } }
    // Ürün başka rafta da sayıldıysa haber verilir ve raflardaki toplam gösterilir (İsmail, 2026-12-25: "80 var, 30 okuttuk, aşağıda 49
    // okuttum, 79 yaptı, demek ki 1 eksik"). Aynı ürünün iki rafta durması normaldir: okutmayı kesen pencere açılmaz; ses + ekranda kalan
    // not + satırda toplam. Adet değiştikçe sunucuya bildirilir; bağlantı yoksa bildirim sonraki değişiklikte ya da 15 sn'de bir yinelenir.
    val elsewhere = remember(sessionId) { mutableStateMapOf<String, List<ShelfClaim>>() }
    var elsewhereNote by remember(sessionId) { mutableStateOf<Pair<String, Product>?>(null) }
    val noted = remember(sessionId) { mutableSetOf<String>() }
    val mine = remember(version, scanned.toMap()) { if (arrange) emptyList() else db.countLines(sessionId) }
    val mineBy = remember(mine) { mine.groupBy { it.product.id } }
    val claimed = remember(sessionId) { vm.claimedQty.getOrPut(sessionId) { mutableMapOf() } }
    // Bu ekranda en az bir kez bildirilen satırlar: ekran açılınca öteki rafların güncel sayısı da gelsin.
    val fresh = remember(sessionId) { mutableSetOf<String>() }
    val boot = remember(sessionId) { longArrayOf(0L) }
    val claimScope = rememberCoroutineScope()
    val onlineNow by rememberUpdatedState(online)
    val mineNow by rememberUpdatedState(mine)
    /** Satırı bildirir; sunucuya ulaşılamazsa false döner ve satır bildirilmemiş kalır. [p] doluysa başka rafta sayıldığı haber verilir. */
    suspend fun claimProduct(s: String, productId: String, qty: Double, p: Product?): Boolean {
        val key = "$s|$productId"
        val before = claimed[key]
        claimed[key] = qty
        var done = false
        try {
            val r = vm.productClaim(sessionId, s, productId, qty, session?.depot ?: db.depot) ?: return false
            done = true
            fresh += key
            // Yönetici programı yeniden başladı: bildirilenler onun belleğinden gitti, hepsi yeniden bildirilir.
            if (boot[0] != 0L && r.boot != boot[0]) { claimed.keys.retainAll(setOf(key)) }
            boot[0] = r.boot
            if (qty <= 0) { claimed.remove(key); elsewhere.remove(key) } else {
                elsewhere[key] = r.list
                // Aynı raf için bir kez haber verilir; adet güncellemesi yeniden ses çıkarmaz.
                val own = mineNow.filter { it.product.id == productId }.map { it.shelf }.toSet()
                if (p != null && r.list.filter { it.shelf !in own }.map { noted.add("$key|${it.shelf}") }.any { it }) {
                    elsewhereNote = key to p
                    vm.feedback.warn()
                }
            }
            return true
        } finally {
            // Ulaşılamadı ya da ekrandan çıkıldı: bu arada yeni adet bildirilmediyse yeniden denenecek hale döner.
            if (!done && claimed[key] == qty) { if (before == null) claimed.remove(key) else claimed[key] = before }
        }
    }
    // Bağlantı geri geldi: bu arada ötekilerin saydığı değişmiş, yönetici programı yeniden başlamış olabilir; hepsi yeniden bildirilir.
    LaunchedEffect(online) { if (online) fresh.clear() }
    // Bildirimler sırayla gider; ilk hatada durulur ve 15 sn beklenir. Çevrimdışıyken istek atılmaz, sayım cihazda sürer.
    LaunchedEffect(sessionId) {
        if (arrange || session == null || session.shelfless) return@LaunchedEffect
        while (true) {
            delay(1200)
            if (!onlineNow) continue
            val now = mineNow.associateBy { "${it.shelf}|${it.product.id}" }
            var ok = true
            for ((k, l) in now) {
                // Ekran açılışındaki toplu bildirim ses çıkarmaz; bu ekranda okutulan ürün haber verir.
                if (ok && (claimed[k] != l.qty || k !in fresh)) ok = claimProduct(l.shelf, l.product.id, l.qty, l.product.takeIf { scanned.containsKey(k) })
            }
            for (k in claimed.keys.toList()) if (ok && k !in now) ok = claimProduct(k.substringBeforeLast('|'), k.substringAfterLast('|'), 0.0, null)
            if (!ok) delay(15000)
        }
    }
    /** Ürünün öteki raflarda sayılan adedi (raf → adet): bu cihazdakiler + başkalarının; aynı raf iki kez toplanmaz, en yenisi geçerlidir. */
    fun otherShelves(s: String, productId: String): Map<String, Double> {
        val out = linkedMapOf<String, Double>()
        for (l in mineBy[productId].orEmpty()) if (l.shelf != s) out[l.shelf] = l.qty
        for (c in elsewhere["$s|$productId"].orEmpty()) if (c.shelf != s && c.shelf !in out) out[c.shelf] = c.qty ?: 0.0
        return out.filterValues { it > 0 }
    }
    /** "Toplam 79 (KAT-3: 30 + burada 49) · Vega 80, 1 eksik". Kör sayımda Vega stoku yazılmaz. Başka rafta sayılmadıysa null. */
    fun totalText(s: String, p: Product, here: Double): String? {
        val o = otherShelves(s, p.id)
        if (o.isEmpty()) return null
        val total = o.values.sum() + here
        val parts = o.entries.take(3).joinToString(" + ") { "${it.key}: ${fmt(it.value)}" } + if (o.size > 3) " + ${o.size - 3} raf" else ""
        val diff = total - p.vegaStock
        return "Toplam ${fmt(total)} ($parts + burada ${fmt(here)})" + if (session?.blind != false) "" else
            " · Vega ${fmt(p.vegaStock)}, " + if (diff == 0.0) "tamam" else if (diff < 0) "${fmt(-diff)} eksik" else "${fmt(diff)} fazla"
    }
    fun countedHere(s: String) = !arrange && s != shelf && s in shelves
    var leave by remember { mutableStateOf(false) }

    if (session == null) {
        Screen(if (arrange) "Raf Düzenle" else "Sayım", online = online, onBack = { vm.back() }) { Hint(if (arrange) "Düzenleme bulunamadı." else "Sayım bulunamadı.") }
        return
    }
    if (session.shelfless) {
        ShelflessCount(vm, online, version, session)
        return
    }

    val finish = { vm.go(Route.CountDiff(sessionId)) }
    Screen(
        if (arrange) "Raf Düzenle" else "Sayım",
        sub = if (arrange) "Rafa mal tanımla · ${session.no}" else "${session.no} · ${session.title} · " + (if (session.blind) "kör sayım" else "açık sayım") + (if (session.products.isNotEmpty()) " · ${session.products.size} ürün" else ""),
        online = online, onBack = { vm.back() }, scrollKey = shelf, footer = {
            MessageBar(vm.message?.first, vm.message?.second == true)
            when {
                arrange -> ActionRow("Geri", { vm.back() }, "Bitir", finish, primaryEnabled = shelves.isNotEmpty())
                shelf == null -> {
                    if (session.users != null && shelves.isEmpty()) SecondaryButton("Saymadan bitir", { leave = true })
                    ActionRow("Geri", { vm.back() }, "Sayımı bitir", finish, primaryEnabled = shelves.isNotEmpty())
                }
                // Raf açıkken "Sonraki raf" düğmesi yok (İsmail, 2026-12-18): sonraki rafın etiketi okutulunca o rafa geçilir,
                // tanımsızsa "Raf eklensin mi?" sorulur; rafı elle bırakmak için kartta "Raf değiştir". Boş raf tek dokunuşla (B10).
                lines.isEmpty() && shelf !in shelves -> ActionRow(
                    "Rafı boş say", {
                        // Ürünün bakılmamış başka rafı varsa nereye gidileceği söylenir.
                        val next = shelfWork.orEmpty().filter { it.otherMissing(shelf!!).isNotEmpty() }
                        vm.repo.markShelfEmpty(sessionId, shelf!!)
                        vm.ok("$shelf boş sayıldı" + next.take(3).joinToString("") { "\n${it.product.code} → ${it.otherMissing(shelf!!).joinToString(", ")} rafına da bakın" } + if (next.size > 3) "\n+${next.size - 3} ürün daha" else "")
                        shelf = null
                    },
                    "Sayımı bitir", finish, primaryEnabled = shelves.isNotEmpty(),
                )
                else -> PrimaryButton("Sayımı bitir", finish)
            }
        },
    ) {
        if (!arrange) CountStatusNotice(session, online)
        // İlerleme (B10): yalnız "Raf 14 / 60" ve ince çubuk; kapsamsız sayımda sayılan raf sayısı.
        if (!arrange) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(if (session.scope.isEmpty()) "Sayılan raf ${shelves.size}" else "Raf ${scopeShelves.size - left.size} / ${scopeShelves.size}", fontSize = 13.sp, color = C.Text2)
                Text(vm.user?.name?.ifBlank { null } ?: vm.userName, fontSize = 13.sp, color = C.Text2)
            }
            if (scopeShelves.isNotEmpty()) {
                val oran = (scopeShelves.size - left.size).toFloat() / scopeShelves.size
                Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(C.LineSoft)) {
                    Box(Modifier.fillMaxWidth(oran.coerceIn(0f, 1f)).height(6.dp).clip(RoundedCornerShape(3.dp)).background(C.Accent))
                }
            }
        }
        if (arrange) {
            Toggle(
                "Okutulmayan ürünler yerinde kalsın",
                if (keep) "Okutulan adet rafta olana eklenir; okutulmayan ürün yerinde kalır" else "Raf okutulana eşitlenir; okutulmayan ürün raftan çıkar",
                keep,
            ) { keep = it; vm.repo.prefs.arrangeKeepOthers = it }
        }

        if (arrange) {
            fun assign(p: Product, s: String) {
                vm.repo.addCount(sessionId, s, p, pendingQty)
                markScan(s, p)
                vm.ok("${p.code} → $s" + if (pendingQty > 1) " · ${fmt(pendingQty)}" else "")
                pending = null
                pendingQty = 1.0
            }
            val p = pending
            if (p == null) {
                ProductScanField(
                    vm, "Önce ürün, sonra raf okutun", "Ürünü tekrar okutunca +1",
                    onProduct = { pending = it; pendingQty = 1.0; vm.feedback.ok() },
                )
            } else {
                Card {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text("Okutulan ürün", fontSize = 12.sp, color = C.Muted)
                            Text(p.name, fontSize = 17.sp, fontWeight = FontWeight.Bold, maxLines = 2)
                            MonoText(p.code, size = 12, weight = FontWeight.Medium, color = C.Muted)
                        }
                        QtyStepper(pendingQty, { pendingQty = it.coerceAtLeast(1.0) }, small = true)
                    }
                    // Ürünün bu depodaki rafı bilgi olarak: yeni raf okutulursa ne olacağı açık (B11).
                    val yer = remember(p.id, session.depot) { db.locationsOf(p.id, session.depot).firstOrNull()?.shelf ?: db.homeShelves(p.id, session.depot).firstOrNull() }
                    Notice(
                        if (yer == null) "Bu depoda kayıtlı rafı yok. Okuttuğunuz raf adresi olur."
                        else "Bu depodaki rafı $yer. Başka raf okutursanız ürün o rafa da yazılır.",
                        Tone.Info,
                    )
                    Text("Vazgeç", color = C.Info, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, modifier = Modifier.focusProperties { canFocus = false }.clickable { pending = null }.padding(vertical = 4.dp))
                }
                ProductScanField(
                    vm, "Raf okutun", "Ürünü tekrar okutunca +1",
                    onProduct = { n -> if (n.id == p.id) { pendingQty += 1.0; vm.feedback.ok() } else { pending = n; pendingQty = 1.0; vm.feedback.ok() } },
                    onOther = { code ->
                        val s = code.uppercase()
                        when {
                            // Elle yazılan ürün adı raf sanılmasın (kapsam hatası ya da "Raf eklensin mi?" çıkmasın): isimle arama açılır.
                            !db.shelfExists(s, session.depot) && vm.looksLikeProduct(code) -> false
                            !inScope(s) -> { scopeError(s); true }
                            !db.shelfExists(s, session.depot) -> { vm.unknownShelf(s, session.depot) { assign(p, it) }; true }
                            else -> { assign(p, s); true }
                        }
                    },
                    showSearchLink = false,
                )
            }
            Card(padding = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp)) {
                Caption("Düzenlenenler (${allLines.size})")
                if (allLines.isEmpty()) Hint("Henüz ürün okutulmadı.", Modifier.padding(bottom = 10.dp))
                LimitedList(allLines, { it.shelf + "|" + it.product.id }, limit = LIST_FIRST) { l ->
                    Divider()
                    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        MonoText(l.shelf, size = 13, color = C.Accent)
                        Column(Modifier.weight(1f)) {
                            Text(l.product.name, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            MonoText(l.product.code, size = 12, weight = FontWeight.Medium, color = C.Muted)
                        }
                        QtyStepper(l.qty, { vm.repo.setCount(sessionId, l.shelf, l.product, it) }, small = true)
                    }
                }
            }
        } else if (shelf == null) {
            ScanField("Raf okutun", if (arrange) "Düzenleyeceğiniz rafın etiketi" else "Sayacağınız rafın etiketi", true, vm.repo.prefs.cameraButton, { code ->
                val s = code.uppercase()
                when {
                    !inScope(s) -> scopeError(s)
                    !db.shelfExists(s, session.depot) -> vm.unknownShelf(s, session.depot) { shelf = it }
                    countedHere(s) -> { recount = s; vm.feedback.ok() }
                    else -> { shelf = s; vm.feedback.ok() }
                }
            })
            if (shelves.isNotEmpty()) Hint((if (arrange) "Düzenlenen raflar: " else "Sayılan raflar: ") + shelves.joinToString(", "))
            if (left.isNotEmpty()) Hint("Bu cihazda sayılmayan: " + left.take(40).joinToString(", ") + if (left.size > 40) " … (+${left.size - 40})" else "")
            // Ürün bazlı sayım (yeniden sayım): sayılacak ürünler iş emri gibi listelenir; ürünün bir satırı varsa sayılmış işaretlenir.
            val workDone = remember(version) { db.countLines(sessionId).map { it.product.id }.toSet() }
            WorkProducts(vm, session, workDone, remember(version) { db.countedShelves(sessionId).toSet() })
        } else {
            ShelfCard(if (arrange) "Düzenlenen raf" else "Sayılan raf", shelf!!, { shelf = null })
            ProductScanField(
                vm, "Ürünleri peş peşe okutun",
                (if (arrange && keep) "Her okutma rafta olana 1 adet ekler; toplam aşağıdan da düzeltilir" else "Her okutma 1 adet ekler; miktar aşağıdan da yazılır") +
                    " · sonraki rafı okutunca o rafa geçilir",
                onProduct = { p ->
                    // Ürün bazlı sayım: listedeki ürünler dışında okutulan mal sayıma girmez, rafta olduğu gibi kalır.
                    if (session?.covers(p.id) == false) vm.error("${p.code} bu sayımda değil; yalnız ${session.products.size} ürün sayılır")
                    else {
                        // İlk okutmada öteki rafı söylenir; adet artarken mesaj yinelenmez.
                        val next = goOn[p.id]?.takeIf { lines.none { l -> l.product.id == p.id } }
                        vm.repo.addCount(sessionId, shelf!!, p, 1.0); markScan(shelf!!, p)
                        if (next != null) vm.ok("${p.code} → ${next.joinToString(", ")} rafına da bakın") else vm.feedback.ok()
                        val at = shelf!!
                        if (!arrange && online && "$at|${p.id}" !in claimed) claimScope.launch { claimProduct(at, p.id, 1.0, p) }
                    }
                },
                onOther = { code ->
                    val s = code.trim().uppercase()
                    when {
                        db.shelfExists(s, session.depot) -> {
                            if (!inScope(s)) scopeError(s) else if (countedHere(s)) { recount = s; vm.feedback.ok() } else { shelf = s; vm.ok("Raf $s") }
                            true
                        }
                        // Tanımsız raf etiketi (yeni raf): boş ekrandaki gibi "Raf eklensin mi?"; eklenince o rafa geçilir.
                        vm.looksLikeShelf(code) -> {
                            if (!inScope(s)) scopeError(s) else vm.unknownShelf(s, session.depot) { shelf = it }
                            true
                        }
                        else -> false
                    }
                },
                hideStock = session.localBlind,
            )
            elsewhereNote?.takeIf { it.first == "$shelf|${it.second.id}" }?.let { (key, p) ->
                val l = elsewhere[key].orEmpty()
                val here = lines.firstOrNull { it.product.id == p.id }?.qty ?: 0.0
                Notice(
                    l.take(4).joinToString("\n") { elsewhereText(it) } + (if (l.size > 4) "\n+${l.size - 4} kayıt daha" else "") +
                        (totalText(shelf!!, p, here)?.let { "\n$it" } ?: "") + "\nBuradaki mal sayıma eklenir. Aynı malı iki kez saymayın.",
                    Tone.Warn, title = "${p.code} başka rafta da " + if (l.any { it.sent }) "sayıldı" else "sayılıyor",
                )
                Text("Tamam, gördüm", color = C.Info, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, modifier = Modifier.focusProperties { canFocus = false }.clickable { elsewhereNote = null }.padding(vertical = 4.dp))
            }
            if (work) ShelfWork(shelf!!, shelfWork, lines.mapTo(HashSet()) { it.product.id })
            // Boş raf da sayılır (alttaki "Rafı boş say"): rafta sistemde görünen ürün varsa gönderilince 0'a çekilir.
            Card(padding = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp)) {
                Caption(if (arrange) "Bu rafta" else "Bu rafta sayılan")
                if (lines.isEmpty()) Hint("Henüz ürün okutulmadı.", Modifier.padding(bottom = 10.dp))
                // Okutulan satırların hepsi görünür: ada göre sıralı, yeni okutulan sınırın dışında kalmasın.
                LimitedList(lines, { it.product.id }, limit = Int.MAX_VALUE) { l ->
                    Divider()
                    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text(l.product.name, fontWeight = FontWeight.SemiBold, maxLines = 1)
                            MonoText(l.product.code, size = 12, weight = FontWeight.Medium, color = C.Muted)
                            goOn[l.product.id]?.let { Text("Öteki rafı: ${it.joinToString(", ")} · ona da bakın", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = C.WarnText) }
                            if (!arrange) totalText(shelf!!, l.product, l.qty)?.let { Text(it, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = C.WarnText) }
                            if (arrange) onShelf[l.product.id]?.let { Text("Rafta vardı ${fmt(it)}", fontSize = 12.sp, color = C.Muted) }
                        }
                        QtyStepper(l.qty, { vm.repo.setCount(sessionId, shelf!!, l.product, it) }, small = true)
                    }
                }
                // Ürün bazlı sayımda beklenen ürünler yukarıdaki "Bu rafta sayılacak" kartındadır.
                if (waiting.isNotEmpty() && !work) {
                    Divider()
                    Caption(
                        if (arrange) "Sistemde bu rafta görünüyor, okutulmadı (${waiting.size}) · " + if (keep) "yerinde kalır" else "gönderince raftan çıkar"
                        else "Bu rafta beklenen, okutulmadı (${waiting.size})",
                        Modifier.padding(top = 10.dp),
                    )
                    LimitedList(waiting, { "w" + it.product.id }) { w ->
                        Row(Modifier.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Column(Modifier.weight(1f)) {
                                Text(w.product.name, color = C.Text2, maxLines = 1)
                                MonoText(w.product.code + if (w.qty <= 0) " · zimmetli" else "", size = 12, weight = FontWeight.Medium, color = C.Muted)
                                val sonra = snap?.let { w.qty - (it[w.product.id] ?: 0.0) } ?: 0.0
                                if (sonra > 0) Text("Sayım başladıktan sonra kondu (+${fmt(sonra)}); okutmasanız da yerinde kalır", fontSize = 12.sp, color = C.Info)
                            }
                            // Kör sayımda sistem miktarı gösterilmez; yalnız ürünün beklendiği.
                            if (!session.blind && w.qty > 0) MonoText(fmt(w.qty), size = 14, color = C.Muted)
                        }
                    }
                }
            }
        }
    }
    if (leave) LeaveCount(vm, session) { leave = false }
    recount?.let { s ->
        val n = remember(version, s) { db.countLines(sessionId, s) }
        AlertDialog(
            onDismissRequest = { recount = null },
            title = { Text("$s bu sayımda sayıldı") },
            text = {
                Text(
                    (if (n.isEmpty()) "Bu terminalde boş olarak sayıldı." else "Bu terminalde ${n.size} kalem, ${fmt(n.sumOf { it.qty })} adet sayıldı.") +
                        " Rafta ya da yanında ayrı (yerleştirilmemiş) mal varsa üzerine ekleyin. Aynı malı yeniden sayacaksanız baştan sayın.",
                )
            },
            confirmButton = {
                Row {
                    TextButton(onClick = { vm.repo.clearShelfCount(sessionId, s); recount = null; shelf = s; vm.ok("$s baştan sayılıyor") }) { Text("Baştan say") }
                    TextButton(onClick = { recount = null; shelf = s; vm.ok("$s · üzerine ekleniyor") }) { Text("Üzerine ekle") }
                }
            },
            dismissButton = { TextButton(onClick = { recount = null }) { Text("Vazgeç") } },
        )
    }
    others?.let { (s, l) ->
        AlertDialog(
            onDismissRequest = { others = null },
            title = { Text("$s başka terminalde de " + if (l.all { it.sent }) "sayıldı" else "sayılıyor") },
            text = { Text(claimText(l) + "\n\nİki terminal aynı rafı gönderirse en son sayanın sayısı geçerli olur, sayılar toplanmaz. Aynı rafı ikiniz saymayın.") },
            confirmButton = { TextButton(onClick = { others = null }) { Text("Yine de say") } },
            dismissButton = { TextButton(onClick = { others = null; if (shelf == s) shelf = null }) { Text("Raftan çık") } },
        )
    }
}

/** Sayım sürerken bilinmesi gereken durum: yönetici sayımı kapattı ya da bağlantı yok. İkisinde de sayılanlar cihazda durur. */
@Composable
private fun CountStatusNotice(session: CountSession, online: Boolean) {
    if (session.closedByAdmin) Notice("Saydıklarınız bu terminalde duruyor. Sayımı bitirip gönderin; yönetici ekranına düşer.", Tone.Warn, title = "Yönetici bu sayımı kapattı")
    if (!online) Notice(
        "Okuttuklarınız bu terminalde saklanıyor, bağlantı gelince gönderilir." + if (session.shelfless) "" else " Başka rafta sayıldı uyarısı ve toplam şu an güncel değil.",
        Tone.Info, title = "Bağlantı yok, sayıma devam edin",
    )
}

/** Personele verilen sayımı, sayım göndermeden bitirme sorusu. */
@Composable
private fun LeaveCount(vm: AppVm, session: CountSession, close: () -> Unit) {
    AlertDialog(
        onDismissRequest = close,
        title = { Text("Saymadan bitirilsin mi?") },
        text = { Text("${session.no} için bu terminalden hiçbir şey gönderilmez ve sayım listenizden kalkar. Sayımın verildiği herkes bitirince sayım kapanır.") },
        confirmButton = {
            TextButton(onClick = {
                close()
                vm.repo.finishCount(session, vm.userName)
                vm.saved("Sayım bitirildi")
                vm.stack.removeAll { it is Route.Count || it is Route.CountDiff }
            }) { Text("Bitir") }
        },
        dismissButton = { TextButton(onClick = close) { Text("Vazgeç") } },
    )
}

/** "Ahmet (TRM-02) · 14:20 · gönderdi, 12 adet" satırları. */
private fun claimText(l: List<CountClaim>): String = l.joinToString("\n") { c ->
    "${c.user.ifBlank { "?" }} (${c.device}) · ${draftWhen(c.at)} · " + if (c.sent) "gönderdi" + (c.qty?.let { ", ${fmt(it)} adet" } ?: "") else "şu an sayıyor"
}

/** "KAT-3-05 · Sefa (TRM-02) · 13:20 · 4 adet" satırı; başka sayımdaysa sayım numarasıyla. */
private fun elsewhereText(c: ShelfClaim): String =
    "${c.shelf} · ${c.user.ifBlank { "?" }} (${c.device}) · ${draftWhen(c.at)} · " + (c.qty?.let { "${fmt(it)} adet" } ?: "") + (if (c.sent) "" else " (sayıyor)") + if (c.countNo.isNotBlank()) " · ${c.countNo}" else ""

@Composable
fun CountDiffScreen(vm: AppVm, online: Boolean, version: Int, sessionId: String) {
    val db = vm.repo.db
    // Raf Düzenle aynı sonuç ekranını kullanır; metinler "sayım" demeden "düzenleme" der.
    val arrange = isArrangeId(sessionId)
    val session = remember(version) { db.countSession(sessionId) }
    if (session?.shelfless == true) {
        ShelflessSubmit(vm, online, version, session)
        return
    }
    var keep by remember { mutableStateOf(vm.repo.prefs.arrangeKeepOthers) }
    // Fark ve kalan raflar arka planda hesaplanır (yüzlerce rafta saniyeler sürer); ilk hesap bitene dek null: "hazırlanıyor".
    // Anahtar (keep) değişince eski sonuç gösterilmez.
    val loaded by key(keep) {
        produceState<Pair<List<CountDiff>, List<WorkItem>>?>(null, version, sessionId) {
            if (value != null) delay(300)
            value = withContext(Dispatchers.IO) {
                // Ürün bazlı sayım: rafı kalan ürün varsa gönderirken açıkça söylenir (yönetici farkı kesin sayamaz).
                val s = db.countSession(sessionId)
                val left = if (arrange || s == null || s.products.isEmpty()) emptyList()
                else workItems(vm, s, db.countLines(sessionId).map { it.product.id }.toSet(), db.countedShelves(sessionId).toSet()).filter { it.missing.isNotEmpty() }
                vm.repo.countDiffs(sessionId) to left
            }
        }
    }
    val diffs = loaded?.first.orEmpty()
    val missing = loaded?.second.orEmpty()
    val changed = remember(diffs) { diffs.filter { it.diff != 0.0 } }
    // Boş sayılan raflar: farkı yoksa listede görünmez ama gönderilir (yöneticide sayıldı olarak işaretlenir).
    val shelves = remember(version) { db.countedShelves(sessionId) }
    val emptyShelves = remember(shelves, diffs) { diffs.mapTo(HashSet()) { it.shelf }.let { full -> shelves.filter { it !in full } } }
    // Raf Düzenle onayı: rafa yazılacak (yeni ya da değişen miktar) ve raftan çıkacak (rafta görünüp okutulmayan) ürün sayısı.
    val written = diffs.count { it.counted > 0 && it.diff != 0.0 }
    val removed = diffs.count { it.counted <= 0 && it.system > 0 }
    var confirm by remember { mutableStateOf(false) }
    // Terminalde başlatılan kör sayım: sistem adedi, fark ve kaç kalemin farklı olduğu yazmaz; satırlar da farka göre dizilmez.
    val blind = session?.localBlind == true
    val rows = remember(diffs, blind) { if (blind) diffs.sortedWith(compareBy({ it.shelf }, { it.product.name })) else diffs }

    Screen(if (arrange) "Düzenleme özeti" else "Sayım sonucu", sub = session?.let { "${it.no}" + if (arrange) "" else " · ${it.title}" }, online = online, onBack = { vm.back() }, footer = {
        MessageBar(vm.message?.first, vm.message?.second == true)
        if (blind) SecondaryButton("Sayıma dön", { vm.back() })
        else if (changed.isNotEmpty()) SecondaryButton(if (arrange) "Düzenlemeye dön" else "Sayıma dön, farklı kalemleri tekrar say", { vm.back() })
        PrimaryButton(if (arrange) "Düzenlemeyi kaydet" else "Sayımı gönder", { confirm = true }, enabled = loaded != null && session != null && shelves.isNotEmpty())
    }) {
        if (loaded == null) {
            Notice("${shelves.size} raf hazırlanıyor…", Tone.Info)
            return@Screen
        }
        if (missing.isNotEmpty()) Notice("DİKKAT: ${missing.size} ürünün sayılmayan rafı var. Bu rafları da sayın; rafta yoksa rafı boş sayın.\n" + missingText(missing), Tone.Err)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Stat("Kalem", diffs.size, Modifier.weight(1f))
            if (blind) Stat("Raf", shelves.size, Modifier.weight(1f))
            else {
                Stat(if (arrange) "Aynı" else "Eşleşen", diffs.size - changed.size, Modifier.weight(1f))
                Stat(if (arrange) "Değişen" else "Farklı", changed.size, Modifier.weight(1f), warn = changed.isNotEmpty())
            }
        }
        Card(padding = PaddingValues(start = 12.dp, end = 12.dp, top = 10.dp)) {
            Row(Modifier.fillMaxWidth()) {
                Caption("Ürün · raf", Modifier.weight(1f))
                if (!blind) Caption(if (arrange) "Önce" else "Sistem", Modifier.width(52.dp))
                Caption(if (arrange) "Sonra" else "Sayılan", Modifier.width(60.dp))
                if (!blind) Caption("Fark", Modifier.width(44.dp))
            }
            // Farklı kalemler başta sıralıdır; çok uzun sayımda kalanı "Daha fazla göster" ile açılır.
            LimitedList(rows, { it.shelf + it.product.id }, limit = 80) { d ->
                Divider()
                Row(Modifier.padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(d.product.name, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        MonoText("${d.product.code} · ${d.shelf}", size = 12, weight = FontWeight.Medium, color = C.Muted)
                        // Canlı sayım: raf açıldıktan sonra başka terminalin hareketi; fark değildir, rafa eklenir.
                        if (d.after != 0.0) Text(
                            (if (d.after > 0) "Sayarken +${fmt(d.after)} kondu" else "Sayarken −${fmt(-d.after)} alındı") + " · rafta ${fmt((d.counted + d.after).coerceAtLeast(0.0))} kalır",
                            fontSize = 12.sp, color = C.Info,
                        )
                    }
                    if (!blind) MonoText(fmt(d.system), modifier = Modifier.width(52.dp), weight = FontWeight.Medium)
                    MonoText(fmt(d.counted), modifier = Modifier.width(60.dp), weight = FontWeight.Medium)
                    if (!blind) MonoText(
                        if (d.diff == 0.0) "0" else (if (d.diff > 0) "+" else "−") + fmt(Math.abs(d.diff)),
                        modifier = Modifier.width(44.dp),
                        color = when {
                            d.diff > 0 -> C.Info
                            d.diff < 0 -> C.Warn
                            else -> C.Muted
                        },
                    )
                }
            }
        }
        if (emptyShelves.isNotEmpty()) Hint((if (arrange) "Boş bırakılan raf (" else "Boş sayılan raf (") + "${emptyShelves.size}): " + emptyShelves.take(30).joinToString(", ") + if (emptyShelves.size > 30) " …" else "")
        if (arrange) {
            Toggle(
                "Okutulmayan ürünler yerinde kalsın",
                if (keep) "Okutulan adet rafta olana eklenir; okutulmayan ürün yerinde kalır" else "Raf okutulana eşitlenir; okutulmayan ürün raftan çıkar",
                keep,
            ) { keep = it; vm.repo.prefs.arrangeKeepOthers = it }
            Notice(
                (if (keep) "Okutulan adetler rafta olanın üstüne eklendi; okutulmayan ürünler raftan çıkmaz." else "Okutulmayan ürünler raftan çıkar.") + " Yalnız raf bilgisi güncellenir; Vega stoku değişmez, onay beklenmez.",
                Tone.Info,
            )
        }
        else Notice("Gönderilen sayım yönetici programında onaylanınca farklar Vega'ya sayım fişi olarak işlenir.", Tone.Info)
    }

    if (confirm && session != null) {
        AlertDialog(
            onDismissRequest = { if (!vm.submitting) confirm = false },
            title = { Text(if (vm.submitting) (if (arrange) "Kaydediliyor…" else "Gönderiliyor…") else if (arrange) "${shelves.size} raf düzenlensin mi?" else if (missing.isNotEmpty()) "Sayılmayan raf var!" else "Sayım gönderilsin mi?") },
            text = {
                Text(
                    if (vm.submitting) "Lütfen bekleyin."
                    else if (arrange && keep) "$written ürün rafa yazılacak" + (if (removed > 0) ", $removed ürün raftan çıkacak (0 yazılan ya da boş bildirilen raf)" else "") + ". Okutulmayan ürünler raftan çıkmaz. Kaydettikten sonra bu düzenlemede değişiklik yapılamaz."
                    else if (arrange) "$written ürün rafa yazılacak, $removed ürün raftan çıkacak. Kaydettikten sonra bu düzenlemede değişiklik yapılamaz."
                    else (if (missing.isNotEmpty()) "Şu raflar sayılmadı:\n${missingText(missing)}\nYine de gönderilsin mi?\n\n" else "") + "${shelves.size} raf, ${diffs.size} kalem" + (if (blind) "" else ", ${changed.size} farklı") + ". Gönderdikten sonra bu sayımda değişiklik yapılamaz." +
                        (if (session.users != null) " Sayım listenizden kalkar; verildiği herkes bitirince kapanır." else ""),
                )
            },
            confirmButton = {
                TextButton(enabled = !vm.submitting, onClick = {
                    vm.submitCount(session, if (arrange) "Raf düzenleme kuyruğa alındı" else "Sayım gönderilmek üzere kuyruğa alındı") {
                        confirm = false
                        vm.stack.removeAll { it is Route.Count || it is Route.CountDiff }
                        // Raf Düzenle'de iş bitince ana menüye dönülmez: yeni (boş) düzenleme açılır, sıradaki raf okutulur. Geri tuşu menüye götürür.
                        if (arrange) vm.go(Route.Count(vm.repo.startArrange().id))
                    }
                }) { Text(if (arrange) "Kaydet" else if (session.users != null) "Gönder ve bitir" else "Gönder") }
            },
            dismissButton = { TextButton(enabled = !vm.submitting, onClick = { confirm = false }) { Text("Vazgeç") } },
        )
    }
}

@Composable
private fun Stat(label: String, value: Int, modifier: Modifier, warn: Boolean = false) {
    Card(modifier, bg = if (warn) C.WarnBg else C.Surface, border = if (warn) C.Warn else C.Line, padding = PaddingValues(horizontal = 12.dp, vertical = 10.dp)) {
        Column {
            Text(label, fontSize = 12.sp, color = if (warn) C.WarnText else C.Muted)
            MonoText("$value", size = 22, weight = FontWeight.SemiBold, color = if (warn) C.WarnText else C.Ink)
        }
    }
}

/**
 * Rafsız (envanter) sayım: raf okutulmaz, ürün okutulur (her okutma +1). Sayılan toplam yönetici programında Vega stokuyla
 * karşılaştırılır; raf miktarları değişmez. Birden çok terminal aynı depoyu sayabilir, ürün sayıları sunucuda toplanır.
 */
@Composable
private fun ShelflessCount(vm: AppVm, online: Boolean, version: Int, session: CountSession) {
    // Aynı ürün tek satırdır: yeniden okutulan ürün öncekinin üstüne eklenir (3 + 2 = 5) ve en üste çıkar (2.6.2, Said). 2.5.3'teki
    // bölümler (#RAFSIZ#2 …) kalktı; cihazda kalmış bölüm satırları ürün başına toplanıp gösterilir, gönderimde de toplanır.
    // Sıra okutma anına göredir: ekran açılırken satırların son okutulma anı alınır, ekranda okutulan anında üste çıkar; +/- ve elle
    // adet satırı yerinden oynatmaz.
    val times = remember(version) { vm.repo.db.countLineTimes(session.id) }
    val raw = remember(version) { vm.repo.db.countLines(session.id).filter { it.shelf.startsWith(SHELFLESS) } }
    val baseTimes = remember(session.id) { vm.repo.db.countLineTimes(session.id) }
    val scanned = remember(session.id) { mutableStateMapOf<String, Long>() }
    val lines = raw.groupBy { it.product.id }.map { (id, g) ->
        g.first().copy(shelf = SHELFLESS, qty = g.sumOf { it.qty }) to (scanned[id] ?: g.maxOf { baseTimes[it.shelf + "|" + id] ?: 0L })
    }.sortedByDescending { it.second }.map { it.first }
    var leave by remember { mutableStateOf(false) }
    val unsent = remember(version) { session.sentAt != null && times.values.any { it > session.sentAt } }
    // Başka terminal aynı ürünü saydıysa (ilk okutmada sunucu söyler) uyarılır; sayılar toplanacağından aynı malı iki kez saymamak için.
    var others by remember { mutableStateOf<Pair<Product, List<CountClaim>>?>(null) }
    val asked = remember { mutableSetOf<String>() }
    fun counted(p: Product) = raw.filter { it.product.id == p.id }.sumOf { it.qty }
    fun add(p: Product) {
        // Ürün bazlı sayım (yeniden sayım): listedeki ürünler dışında okutulan mal sayıma girmez.
        if (!session.covers(p.id)) { vm.error("${p.code} bu sayımda değil; yalnız ${session.products.size} ürün sayılır"); return }
        val first = counted(p) == 0.0
        vm.repo.addCount(session.id, SHELFLESS, p, 1.0)
        scanned[p.id] = System.currentTimeMillis()
        vm.feedback.ok()
        if (first && asked.add(p.id)) vm.countClaim(session.id, null, p.id) { others = p to it }
    }
    // Elle adet: ürünün toplamı yazılır; eski bölüm satırları sıfırlanır, toplam #RAFSIZ satırında durur.
    fun setTotal(p: Product, qty: Double) {
        raw.filter { it.product.id == p.id && it.shelf != SHELFLESS && it.qty != 0.0 }.forEach { vm.repo.setCount(session.id, it.shelf, p, 0.0) }
        vm.repo.setCount(session.id, SHELFLESS, p, qty)
    }
    Screen("Sayım", sub = "${session.no} · ${session.title} · rafsız" + (if (session.products.isNotEmpty()) " · ${session.products.size} ürün" else ""), online = online, onBack = { vm.back() }, footer = {
        MessageBar(vm.message?.first, vm.message?.second == true)
        if (session.users != null && lines.none { it.qty > 0 }) SecondaryButton("Saymadan bitir", { leave = true })
        ActionRow("Geri", { vm.back() }, if (session.sentAt == null || session.users != null) "Sayımı bitir" else "Yeniden gönder", { vm.go(Route.CountDiff(session.id)) }, primaryEnabled = lines.any { it.qty > 0 })
    }) {
        CountStatusNotice(session, online)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Okutulan ürün ${lines.filter { it.qty > 0 }.distinctBy { it.product.id }.size}", fontSize = 13.sp, color = C.Text2)
            Text("${fmt(lines.sumOf { it.qty })} adet", fontSize = 13.sp, color = C.Text2)
        }
        session.sentAt?.let {
            Hint("Son gönderim ${draftWhen(it)}" + if (unsent) " · sonra okutulanlar henüz gönderilmedi" else "")
        }
        ProductScanField(
            vm, "Ürün okutun", "Her okutma 1 adet ekler",
            onProduct = { p -> add(p) },
            expects = "ürün",
        )
        WorkProducts(vm, session, raw.filter { it.qty > 0 }.map { it.product.id }.toSet(), emptySet())
        Card(padding = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp)) {
            Caption("Bu terminalde sayılan")
            if (lines.isEmpty()) Hint("Henüz ürün okutulmadı.", Modifier.padding(bottom = 10.dp))
            LimitedList(lines, { it.product.id }, limit = LIST_FIRST) { l ->
                Divider()
                Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text(l.product.name, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        MonoText(l.product.code, size = 12, weight = FontWeight.Medium, color = C.Muted)
                    }
                    QtyStepper(l.qty, { setTotal(l.product, it) }, small = true)
                }
            }
        }
        Notice("Raf miktarları değişmez. Başka terminaller de sayabilir; aynı ürünün sayıları toplanır. Gönderdikten sonra saymaya devam edip yeniden gönderebilirsiniz: yeni gönderim bu terminalin öncekinin yerine geçer.", Tone.Info)
    }
    if (leave) LeaveCount(vm, session) { leave = false }
    others?.let { (p, l) ->
        val had = counted(p)
        AlertDialog(
            onDismissRequest = { others = null },
            title = { Text("${p.code} başka terminalde de " + if (l.all { it.sent }) "sayıldı" else "sayılıyor") },
            text = { Text(claimText(l) + "\n\nSayılar toplanır. Aynı malı ikinci kez saymayın; başka yerdeki ayrı malsa devam edin.") },
            confirmButton = { TextButton(onClick = { others = null }) { Text("Ayrı mal, devam") } },
            dismissButton = {
                TextButton(onClick = {
                    others = null
                    raw.filter { it.product.id == p.id }.forEach { vm.repo.setCount(session.id, it.shelf, p, 0.0) }
                    vm.ok("${p.code} bu terminalden silindi (${fmt(had)} adet)")
                }) { Text("Geri al") }
            },
        )
    }
}

/** Ürün bazlı sayımda bir ürünün bu cihazdaki durumu; [missing]: [shelves] içinde henüz sayılmamış olanlar (rafsız sayımda ikisi de boş). */
private class WorkItem(val product: Product, val counted: Boolean, val missing: List<String>, val shelves: List<String>) {
    /** Listedeki yeri: sıradaki sayılacak rafı, kalmadıysa ilk rafı. */
    val sortShelf: String? get() = missing.firstOrNull() ?: shelves.firstOrNull()

    /** [shelf] dışında henüz bakılmamış raflar. */
    fun otherMissing(shelf: String): List<String> = missing.filter { !it.equals(shelf, ignoreCase = true) }
}

/** Açık rafta sayılacak ürünler: rafta stoku ya da adresi görünenler + sunucunun bu rafta sayılmasını istedikleri ([given]) + burada okutulanlar. */
private fun shelfWorkItems(vm: AppVm, session: CountSession, shelf: String, given: Map<String, List<String>>): List<WorkItem> {
    val db = vm.repo.db
    val ids = db.shelfContents(shelf, session.depot).map { it.product.id }.filter { session.covers(it) } +
        given.filter { (id, l) -> session.covers(id) && l.any { it.equals(shelf, ignoreCase = true) } }.keys +
        // Beklenmediği hâlde bu rafta bulunan ürünün kendi rafına da bakılmalı.
        db.countLines(session.id, shelf).map { it.product.id }.filter { session.covers(it) }
    val done = db.countLines(session.id).mapTo(HashSet()) { it.product.id }
    return workItems(vm, session, done, db.countedShelves(session.id).toSet(), ids.toSet(), given).sortedBy { it.product.name }
}

/**
 * Sayılacak ürünler raf adresi sırasıyla (İsmail, 2026-12-31: "raf adresi sırası yapsa hızlı hızlı okuturlar"); rafı bilinmeyen sonda, ada
 * göre. Ürün başına sorgu atar, uzun listede saniye sürer: arka planda çağrılır.
 */
private fun workItems(
    vm: AppVm, session: CountSession, doneIds: Set<String>, countedShelves: Set<String>,
    products: Set<String> = session.products,
    given: Map<String, List<String>> = if (session.shelfless) emptyMap() else session.productShelves(),
): List<WorkItem> {
    val db = vm.repo.db
    // Raf → sıra: her karşılaştırmada raf kodu yeniden parçalanmasın.
    val items = products.mapNotNull { db.productById(it, session.depot) }.map { p ->
        val shelves = if (session.shelfless) emptyList()
        else (db.locationsOf(p.id, session.depot).map { it.shelf } + given[p.id].orEmpty().filter { db.shelfAllowed(it) }).distinct().sortedWith(Kapsam.order)
        // Ürünün rafı okutulmadan gönderildiyse o raf 0 sayılır; yani ürün sayılmıştır.
        WorkItem(p, p.id in doneIds || shelves.any { it in countedShelves }, shelves.filter { it !in countedShelves }, shelves)
    }
    val rank = items.mapNotNull { it.sortShelf }.distinct().sortedWith(Kapsam.order).withIndex().associate { it.value to it.index }
    return items.sortedWith(compareBy({ rank[it.sortShelf] ?: Int.MAX_VALUE }, { it.product.name }))
}

/** Kalan raf uyarısının metni: "KOD → raf, raf" satırları. */
private fun missingText(items: List<WorkItem>): String =
    items.take(8).joinToString("\n") { "${it.product.code} → ${it.missing.joinToString(", ")}" } + if (items.size > 8) "\n+${items.size - 8} ürün daha" else ""

/**
 * Ürün bazlı sayımda (yönetici "Yeniden say" ile ya da ürün listesiyle açtığında) sayılacak ürünler, iş emri gibi ve üç ayrı bölümde:
 * rafı kaldı, sayılmadı, sayıldı (soluk). Ürün bazlı değilse (products boş) hiçbir şey göstermez.
 */
@Composable
private fun WorkProducts(vm: AppVm, session: CountSession, doneIds: Set<String>, countedShelves: Set<String>) {
    if (session.products.isEmpty()) return
    // Arka planda: yüzlerce üründe ürün başına sorgu ekranı dondurur. Yeni hesap bitene dek önceki liste durur.
    val loaded by produceState<List<WorkItem>?>(null, session.id, session.products, session.productShelvesJson, doneIds, countedShelves) {
        value = withContext(Dispatchers.IO) { workItems(vm, session, doneIds, countedShelves) }
    }
    val items = loaded ?: run {
        Hint("Sayılacak ${session.products.size} ürün hazırlanıyor…")
        return
    }
    val none = items.filter { !it.counted }
    val partial = items.filter { it.counted && it.missing.isNotEmpty() }
    val done = items.filter { it.counted && it.missing.isEmpty() }
    Card(padding = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 8.dp)) {
        Caption("Sayılacak ürünler (${done.size} / ${session.products.size} tamam)")
        // Bir rafına bakılıp öteki rafı kalan ürün önce: yarım iş uzun listenin altında kaybolmasın (İsmail, 2027-01-02).
        WorkSection("RAFI KALDI · BU RAFA DA BAKIN", partial, C.Warn)
        WorkSection("SAYILMADI", none, C.WarnText)
        WorkSection("SAYILDI", done, C.Ok, Modifier.alpha(0.45f))
        if (items.size < session.products.size) Hint("${session.products.size - items.size} ürün bu cihazın ürün listesinde yok; ana veri eşitlenince görünür.", Modifier.padding(bottom = 10.dp))
    }
}

/**
 * Ürün bazlı sayımda açık rafta aranacak ürünler ve varsa bakılmamış öteki rafları. Okutulan ürün listeden düşer (alttaki "Bu rafta
 * sayılan"a geçer). Sistem adedi yazmaz: kör sayım.
 */
@Composable
private fun ShelfWork(shelf: String, items: List<WorkItem>?, scannedHere: Set<String>) {
    if (items == null) {
        Hint("$shelf rafında sayılacak ürünler hazırlanıyor…")
        return
    }
    val left = items.filter { it.product.id !in scannedHere }
    Card(padding = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 8.dp)) {
        Caption("Bu rafta sayılacak (${items.size - left.size} / ${items.size} okutuldu)")
        if (items.isEmpty()) Hint("Bu rafta sayılacak ürün yok. Listedeki bir ürünü burada bulursanız okutun.")
        LimitedList(left, { "s" + it.product.id }, limit = LIST_FIRST) { w ->
            Divider()
            Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                Text(w.product.name, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                MonoText(w.product.code, size = 12, weight = FontWeight.Medium, color = C.Muted)
                val other = w.otherMissing(shelf)
                if (other.isNotEmpty()) Text("Öteki rafı: ${other.joinToString(", ")} · ona da bakın", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = C.WarnText)
            }
        }
        if (left.isNotEmpty()) Hint("Rafta olmayan ürünü okutmayın; bu rafta 0 sayılır.")
    }
}

@Composable
private fun WorkSection(title: String, items: List<WorkItem>, color: Color, modifier: Modifier = Modifier) {
    if (items.isEmpty()) return
    Text("$title (${items.size})", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = color, modifier = Modifier.padding(top = 10.dp, bottom = 2.dp))
    Column(modifier) {
        LimitedList(items, { it.product.id }, limit = LIST_FIRST) { w ->
            Divider()
            Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                // Raf üstte: liste raf sırasıyladır, sayan kişi önce nereye gideceğini görür.
                if (w.missing.isNotEmpty()) MonoText(w.missing.joinToString(", "), size = 15, weight = FontWeight.Bold, color = color)
                Text(w.product.name, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                MonoText(w.product.code, size = 12, weight = FontWeight.Medium, color = C.Muted)
            }
        }
    }
}

@Composable
private fun ShelflessSubmit(vm: AppVm, online: Boolean, version: Int, session: CountSession) {
    // Ürünün bölümleri (#RAFSIZ, #RAFSIZ#2 …) toplanır; gönderilen de budur. Son okutulan ürün en üstte.
    val lines = remember(version) {
        val times = vm.repo.db.countLineTimes(session.id)
        vm.repo.db.countLines(session.id).filter { it.shelf.startsWith(SHELFLESS) && it.qty > 0 }
            .groupBy { it.product.id }.values
            .sortedByDescending { g -> g.maxOf { times[it.shelf + "|" + it.product.id] ?: 0L } }
            .map { g -> g.first().copy(shelf = SHELFLESS, qty = g.sumOf { it.qty }) }
    }
    var confirm by remember { mutableStateOf(false) }
    // Personele verilen sayım: "Gönder ve bitir" kişinin sayımını kapatır; ara gönderimde sayım listesinde kalır.
    val assigned = session.users != null
    var end by remember { mutableStateOf(false) }
    Screen("Sayım sonucu", sub = "${session.no} · ${session.title}", online = online, onBack = { vm.back() }, footer = {
        MessageBar(vm.message?.first, vm.message?.second == true)
        SecondaryButton("Saymaya dön", { vm.back() })
        if (assigned) SecondaryButton("Gönder, sonra devam edeceğim", { end = false; confirm = true }, enabled = lines.isNotEmpty())
        PrimaryButton(if (assigned) "Gönder ve bitir" else "Sayımı gönder", { end = assigned; confirm = true }, enabled = lines.isNotEmpty())
    }) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Stat("Ürün", lines.size, Modifier.weight(1f))
            Stat("Adet", lines.sumOf { it.qty }.toInt(), Modifier.weight(1f))
        }
        Card(padding = PaddingValues(start = 12.dp, end = 12.dp, top = 10.dp)) {
            Row(Modifier.fillMaxWidth()) {
                Caption("Ürün", Modifier.weight(1f))
                Caption("Sayılan", Modifier.width(60.dp))
            }
            LimitedList(lines, { it.product.id }, limit = 80) { l ->
                Divider()
                Row(Modifier.padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(l.product.name, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        MonoText(l.product.code, size = 12, weight = FontWeight.Medium, color = C.Muted)
                    }
                    MonoText(fmt(l.qty), modifier = Modifier.width(60.dp), weight = FontWeight.Medium)
                }
            }
        }
        Notice("Yönetici programı sayılanı Vega stokuyla karşılaştırır; onaylanırsa fark Vega'ya sayım fişi olarak işlenebilir.", Tone.Info)
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { if (!vm.submitting) confirm = false },
            title = { Text(if (vm.submitting) "Gönderiliyor…" else if (end) "Gönderilip bitirilsin mi?" else "Sayım gönderilsin mi?") },
            text = {
                Text(
                    "${lines.size} ürün, ${fmt(lines.sumOf { it.qty })} adet." +
                        (if (session.sentAt != null) " Bu terminalin önceki gönderiminin yerine geçer." else if (end) "" else " Sonra saymaya devam edip yeniden gönderebilirsiniz.") +
                        (if (end) " Sayım listenizden kalkar; verildiği herkes bitirince kapanır." else ""),
                )
            },
            confirmButton = {
                TextButton(enabled = !vm.submitting, onClick = {
                    vm.submitCount(session, "Sayım gönderilmek üzere kuyruğa alındı", finish = end) {
                        confirm = false
                        vm.stack.removeAll { it is Route.Count || it is Route.CountDiff }
                    }
                }) { Text(if (end) "Gönder ve bitir" else "Gönder") }
            },
            dismissButton = { TextButton(enabled = !vm.submitting, onClick = { confirm = false }) { Text("Vazgeç") } },
        )
    }
}

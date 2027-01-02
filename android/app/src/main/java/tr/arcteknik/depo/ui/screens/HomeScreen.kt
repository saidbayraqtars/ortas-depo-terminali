package tr.arcteknik.depo.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalContext
import tr.arcteknik.depo.BuildConfig
import tr.arcteknik.depo.data.DraftKind
import tr.arcteknik.depo.data.Perm
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import tr.arcteknik.depo.ui.AppVm
import tr.arcteknik.depo.ui.ArcMark
import tr.arcteknik.depo.ui.DepotDialog
import tr.arcteknik.depo.ui.openUrl
import tr.arcteknik.depo.ui.Badge
import tr.arcteknik.depo.ui.C
import tr.arcteknik.depo.ui.Hint
import tr.arcteknik.depo.ui.Ic
import tr.arcteknik.depo.ui.MessageBar
import tr.arcteknik.depo.ui.NetPill
import tr.arcteknik.depo.ui.Route
import tr.arcteknik.depo.ui.ProductScanField
import java.text.SimpleDateFormat
import java.util.Locale

@Composable
fun HomeScreen(vm: AppVm, online: Boolean, version: Int) {
    val db = vm.repo.db
    // Kullanıcının çalışamayacağı depoların belge ve sayımları sayılmaz (yetki: yönetici programı Kullanıcılar).
    // Rafa bekleyen mal ürün bazlı: sayı, bekleyen ürün (satır) sayısıdır. Yalnız çalışılan deponun bekleyeni sayılır: Toybelen'de
    // Merkez'in ~1000 bekleyeni rozette görünüyordu (Batuhan, 2026-11-20); Rafa Kaldır listesi de varsayılan olarak bu depoyu gösterir.
    val openReceipts = remember(version, vm.user, db.depot) { db.receipts(true).filter { it.depot == db.depot && vm.canDepot(it.depot) }.sumOf { it.lineCount - it.doneLines } }
    val openCounts = remember(version, vm.user) { db.countSessions().count { vm.canSeeCount(it) } }
    val pending = remember(version) { db.pendingOpCount() }
    val transfer = remember(version) { vm.repo.transferInfo() }
    val lastSync = vm.repo.prefs.lastSync
    // Yarım bırakılan belgeler (okutulanlar cihazda saklı): kartın altında "yarım" olarak görünür.
    val halfReceipts = remember(version) { vm.repo.draftInfos(DraftKind.PUTAWAY).keys.count { db.receipt(it) != null } }
    val halfIncoming = remember(version) { vm.repo.draftInfos(DraftKind.RECEIVE).keys.count { id -> transfer.incoming.any { it.id == id } } }
    val halfSend = remember(version) { vm.repo.draftInfo(DraftKind.SEND, DraftKind.SEND_DRAFT_ID)?.items ?: 0 }
    // v3 sipariş hazırlama: çalışılan depodaki açık siparişler ve cihazda yarım bırakılanlar.
    val orders = remember(version) { vm.repo.orderInfo() }
    val openOrders = remember(version, vm.user, db.depot) { orders.orders.count { it.depot == db.depot && vm.canDepot(it.depot) } }
    val halfOrders = remember(version) { vm.repo.draftInfos(DraftKind.ORDER).keys.count { id -> orders.orders.any { it.id.toString() == id } } }
    // Hiç raf düzenlenmemiş boş oturum (kaydettikten sonra açılan ekran) yarım iş sayılmaz.
    val halfArrange = remember(version) { db.openArrange()?.let { db.countedShelves(it.id).isNotEmpty() } == true }

    Column(Modifier.fillMaxSize().background(C.Ground)) {
        Row(
            Modifier.fillMaxWidth().height(64.dp).background(C.Bar).padding(start = 14.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            ArcMark(32.dp)
            val depots = remember(version, vm.user) { vm.depots() }
            var pickDepot by remember { mutableStateOf(false) }
            Column(Modifier.weight(1f).clickable(enabled = depots.size > 1) { pickDepot = true }) {
                Text("ARC Depo", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp, maxLines = 1)
                // Çalışılan depo: transfer, sayım ve sorgu bu depoda. Dokununca değişir.
                Text((vm.user?.name ?: "") + " · " + remember(version) { vm.repo.depotName() } + if (depots.size > 1) "  ▾" else "", color = C.BarSub, fontSize = 12.sp, maxLines = 1)
            }
            if (pickDepot) {
                DepotDialog(depots, vm.repo.db.depot, { vm.repo.selectDepot(it); pickDepot = false; vm.ok("Çalışılan depo: ${vm.repo.depotName()}") }, { pickDepot = false })
            }
            NetPill(online)
            IconButton(onClick = { vm.logout() }, modifier = Modifier.size(48.dp)) {
                Icon(Ic.Logout, contentDescription = "Çıkış yap", tint = Color.White, modifier = Modifier.size(22.dp))
            }
        }

        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // Akıllı okutma: ürün okutulursa ürün sorgusu, raf okutulursa raf sorgusu açılır; isimle arama da buradan.
            ProductScanField(
                vm,
                title = "Barkod ya da raf okutun",
                hint = "Ürün ya da raf, ne okutursanız açılır",
                onProduct = { vm.go(Route.ProductQuery(it.code)) },
                onOther = { code -> db.shelfExists(code).also { if (it) vm.go(Route.ShelfQuery(code.uppercase())) } },
                askPassive = false,
            )
            MessageBar(vm.message?.first, vm.message?.second == true)
            vm.repo.prefs.updateUrl(BuildConfig.VERSION_CODE)?.let { link ->
                val context = LocalContext.current
                Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(C.InfoBg)
                    .clickable { openUrl(context, link) }.padding(14.dp)) {
                    Text("Yeni sürüm ${vm.repo.prefs.updateName} hazır · indirmek için dokunun", color = C.InfoText, fontWeight = FontWeight.SemiBold)
                }
            }
            // Yarım belge şeridi: yarım işi unutmamak için; "Devam" ilk yarım işe götürür, diğerleri kartlarda turuncu görünür.
            val halves = buildList<Pair<String, () -> Unit>> {
                if (halfReceipts > 0) add("Rafa Kaldır" to { vm.go(Route.Receipts) })
                if (halfSend > 0) add("Depoya Gönder" to { vm.go(Route.SendDepot) })
                if (halfIncoming > 0) add("Gönderim Kabul" to { vm.go(Route.ReceiveList) })
                if (halfOrders > 0) add("Sipariş Hazırla" to { vm.go(Route.Orders) })
                if (halfArrange) add("Raf Düzenle" to { if (vm.canDepot(db.depot)) vm.go(Route.Count(vm.repo.startArrange().id)) else vm.error("Bu depoda işlem yapma yetkiniz yok") })
            }
            if (halves.isNotEmpty()) {
                val adet = halfReceipts + halfIncoming + halfOrders + (if (halfSend > 0) 1 else 0) + (if (halfArrange) 1 else 0)
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.WarnBg).clickable { halves.first().second() }.padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(Ic.Clipboard, null, tint = C.Warn, modifier = Modifier.size(22.dp))
                    Column(Modifier.weight(1f)) {
                        Text("$adet yarım belge", color = C.WarnText, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(halves.joinToString(", ") { it.first }, color = C.WarnText, fontSize = 12.sp, maxLines = 2)
                    }
                    Text("Devam", color = C.WarnText, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                }
            }
            // Yönetici "tek rafa düşür" listesi yüklediyse ve çalışılan depoda açık ürün varsa uyarı bandı (dokununca liste).
            SingleShelfBanner(vm, version)
            // Kullanıcının yetkisi olmayan işlemlerin kartı görünmez; boşalan yer yanındaki kartla dolar.
            // Ürün ve raf sorgusu ayrı kart değil: okutma alanı ikisini de açar. Kuyruk alt çubukta.
            // Sipariş hazırlama açıksa (sunucuda ayar + Vega kaynağı) en üstte, iki sütun kaplayan dolu düğme (onaylı tasarım t1): günün asıl işi.
            if (orders.on && vm.can(Perm.ORDER_PICK)) {
                HeroTile("Sipariş Hazırla", if (halfOrders > 0) "$halfOrders sipariş yarım" else if (openOrders > 0) "Toplanacak siparişler" else "Bekleyen sipariş yok", Ic.Package, openOrders) { vm.go(Route.Orders) }
            }
            val tiles = buildList<@Composable (Modifier) -> Unit> {
                if (vm.can(Perm.PUTAWAY)) add { m -> Tile("Rafa Kaldır", if (halfReceipts > 0) "$halfReceipts belge yarım" else "Kabul edilen mal", Ic.Inbox, openReceipts, m, warn = halfReceipts > 0) { vm.go(Route.Receipts) } }
                if (vm.can(Perm.PICK)) add { m -> Tile("Raftan Al", "Raftaki malı eksilt", Ic.Outbox, 0, m) { vm.go(Route.Pick()) } }
                if (vm.can(Perm.TRANSFER)) add { m -> Tile("Raf Transferi", "Raftan rafa taşı", Ic.Transfer, 0, m) { vm.go(Route.Transfer()) } }
                // Rafta duran malı rafa tanımlar (sayımla aynı mantık, "sayım" adı geçmez; onay beklemez, Vega'ya yazılmaz).
                if (vm.can(Perm.SHELF_ARRANGE)) add { m -> Tile("Raf Düzenle", if (halfArrange) "Yarım kalan var" else "Rafa mal tanımla", Ic.Layers, 0, m, warn = halfArrange) {
                    if (vm.canDepot(db.depot)) vm.go(Route.Count(vm.repo.startArrange().id)) else vm.error("Bu depoda işlem yapma yetkiniz yok")
                } }
                if (vm.can(Perm.COUNT) || vm.can(Perm.COUNT_FREE) || vm.can(Perm.COUNT_BLIND)) add { m -> Tile("Sayım", "Raf ya da tam sayım", Ic.Clipboard, openCounts, m) { vm.go(Route.Counts) } }
                if (transfer.on) {
                    // Ürün bazlı kabul listesinde sayaç bekleyen ürün sayısıdır (tek liste), belge bazlıda gönderim sayısı.
                    val waiting = transfer.incoming.filter { it.to == db.depot && vm.canDepot(it.to) }.sumOf { if (it.id.startsWith("URUN-")) it.lines.size else 1 }
                    if (vm.can(Perm.DEPOT_SEND)) add { m -> Tile("Depoya Gönder", if (halfSend > 0) "Yarım gönderim" else "Başka depoya mal", Ic.Truck, halfSend, m, warn = halfSend > 0) { vm.go(Route.SendDepot) } }
                    if (vm.can(Perm.DEPOT_RECEIVE)) add { m -> Tile("Gönderim Kabul", if (halfIncoming > 0) "$halfIncoming yarım belge" else "Gelen mal", Ic.Inbox, waiting, m, warn = halfIncoming > 0) { vm.go(Route.ReceiveList) } }
                }
            }
            tiles.chunked(2).forEach { pair ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    pair.forEach { tile -> tile(Modifier.weight(1f)) }
                    if (pair.size == 1) Box(Modifier.weight(1f))
                }
            }
        }

        // Alt çubuk: kuyruk durumu solda, kuyruğa geçiş sağda. Çevrimdışıyken son eşitleme zamanı da yazılır.
        Row(
            Modifier.fillMaxWidth().height(52.dp).background(C.Surface).border(1.dp, C.Line).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Ic.CloudUp, null, tint = C.Muted, modifier = Modifier.size(18.dp))
            val sync = if (!online && lastSync > 0) " · son eşitleme " + SimpleDateFormat("dd.MM HH:mm", Locale("tr")).format(lastSync) else ""
            Box(Modifier.weight(1f)) { Hint((if (pending == 0) "Bekleyen işlem yok" else "$pending işlem bekliyor") + sync) }
            Box(Modifier.heightIn(min = 48.dp).clickable { vm.go(Route.Queue) }.padding(start = 12.dp), contentAlignment = Alignment.Center) {
                Text("Kuyruk", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            }
        }
    }
}

/** Ana ekranın iki sütun kaplayan dolu düğmesi; sayaç sağda. */
@Composable
private fun HeroTile(title: String, sub: String, icon: ImageVector, badge: Int, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 96.dp).clip(RoundedCornerShape(14.dp)).background(C.Accent).clickable(onClick = onClick).padding(horizontal = 18.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Icon(icon, null, tint = Color.White, modifier = Modifier.size(34.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 20.sp, maxLines = 1)
            Text(sub, color = C.AccentBg, fontSize = 13.sp, maxLines = 1)
        }
        if (badge > 0) Badge(badge, Modifier)
    }
}

@Composable
private fun Tile(title: String, sub: String, icon: ImageVector, badge: Int, modifier: Modifier, warn: Boolean = false, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Box(modifier.heightIn(min = 96.dp).clip(shape).background(C.Surface).border(1.dp, C.Line, shape).clickable(onClick = onClick).padding(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(icon, null, tint = C.Accent, modifier = Modifier.size(26.dp))
            Column {
                Text(title, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1)
                // Yarım bırakılan iş varsa alt yazı uyarı renginde: unutulmasın.
                Text(sub, color = if (warn) C.Warn else C.Muted, fontSize = 12.sp, fontWeight = if (warn) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1)
            }
        }
        if (badge > 0) Badge(badge, Modifier.align(Alignment.TopEnd))
    }
}

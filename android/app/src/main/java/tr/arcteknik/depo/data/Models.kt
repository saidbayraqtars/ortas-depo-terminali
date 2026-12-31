package tr.arcteknik.depo.data

data class Product(
    val id: String,
    val code: String,
    val name: String,
    val unit: String,
    /** Vega'daki toplam stok; raflardaki toplamla karşılaştırmak için. */
    val vegaStock: Double,
    val barcode: String?,
    /** Vega'da pasif kart; yalnız bir rafta durduğu için terminalde. Okutulunca uyarılır. */
    val passive: Boolean = false,
)

data class Shelf(val code: String, val zone: String)

/** Vega deposu (F{firma}TBLDEPOLAR.IND). */
data class Depot(val id: Int, val name: String)

/** [assigned]: ürün bu rafa zimmetli; qty 0 ise rafta hiç sayılmamış (beklenen). */
data class Location(val product: Product, val shelf: String, val qty: Double, val assigned: Boolean = false)

/** Rafa kaldırmada seçenek: kind 0 = ürün bu rafta (qty), 1 = ürünün asıl rafı, 2 = ürün başka depoda burada (depotName). */
data class ShelfOption(val shelf: String, val kind: Int, val qty: Double = 0.0, val depotName: String = "")

data class Receipt(
    val id: String,
    val docNo: String,
    val supplier: String,
    val date: String,
    val lineCount: Int,
    val doneLines: Int,
    /** Belge depo bazlı: rafa kaldırma bu depoda olur. */
    val depot: Int = 0,
    val depotName: String = "",
)

data class ReceiptLine(
    val id: String,
    val receiptId: String,
    val product: Product,
    val accepted: Double,
    val shelved: Double,
) {
    val remaining: Double get() = (accepted - shelved).coerceAtLeast(0.0)
}

data class CountSession(
    val id: String,
    val no: String,
    val title: String,
    /** Kör sayımda sayan kişi sistem miktarını görmez. */
    val blind: Boolean,
    val status: String,
    val depot: Int = 0,
    /** Raf önekleri (bkz. [Kapsam]); boşsa bütün raflar. */
    val scope: List<String> = emptyList(),
    /**
     * Rafsız (envanter) sayım (2.5.0): raf okutulmaz, yalnız ürün sayılır; raf stoku değişmez. Satırlar [SHELFLESS] rafında durur.
     * Gönderimden sonra sayım açık kalır; yeniden gönderim bu cihazın önceki sayısının yerine geçer.
     */
    val shelfless: Boolean = false,
    /** Rafsız sayımda bu cihazdan son gönderim anı; gönderilmediyse null. */
    val sentAt: Long? = null,
    /** Ürün bazlı sayım (2026-12-20): doluysa yalnız bu ürünler sayılır; raftaki başka ürün okutulmaz, hesaba girmez. Boşsa raftakilerin hepsi. */
    val products: Set<String> = emptySet(),
    /**
     * Personel bazlı sayım (3.3.0): sayımın verildiği ve henüz bitirmemiş kullanıcılar; null ise sayım herkese açıktır. Boş küme:
     * bu cihazda verilen herkes bitirdi, kimseye gösterilmez.
     */
    val users: Set<String>? = null,
    /** Sunucunun `productShelves`'i: `{"ürün": "A-01,A-02"}` JSON'u; boşsa bilinmiyor (eski sunucu, rafsız sayım). */
    val productShelvesJson: String = "",
) {
    /**
     * Ürün bazlı sayımda ürünün sayılacağı raflar. Önceki sayımda sıfır çıkan raf stokta görünmez, yalnız buradan bilinir. Çözmesi uzun
     * listede zaman alır: arka planda okunur.
     */
    fun productShelves(): Map<String, List<String>> {
        if (productShelvesJson.isBlank()) return emptyMap()
        val o = runCatching { org.json.JSONObject(productShelvesJson) }.getOrNull() ?: return emptyMap()
        return o.keys().asSequence().associateWith { k -> o.optString(k).split(',').filter { it.isNotBlank() } }
    }

    /** Yönetici sayımı kapattı ama bu cihazda gönderilmemiş sayılan var: gönderilebilir, silinmez. */
    val closedByAdmin: Boolean get() = status == "CLOSED"

    /** Sayım bu kullanıcının listesinde görünür mü. */
    fun visibleTo(username: String): Boolean = users == null || username.trim().lowercase() in users

    /** Ürün bu sayımın kapsamında mı (kısıt yoksa hepsi). */
    fun covers(productId: String): Boolean = products.isEmpty() || productId in products

    /** Raf Düzenle oturumu: aynı yerel tablolar kullanılır ama sayım değildir (sayım listesinde görünmez, SHELF_ARRANGE olarak gider). */
    val arrange: Boolean get() = isArrangeId(id)

    /** Bu terminalde "Raf sayımı başlat (kör)" ile açıldı: sonuç ekranı ve isimle arama da sistem / Vega adedini göstermez. */
    val localBlind: Boolean get() = blind && id.startsWith("LOCAL-") && !arrange
}

/** Raf Düzenle oturumunun kimliği bu önekle başlar; `LOCAL-` öneki eşitlemede sunucuda yok diye silinmemesini sağlar (bkz. Db.applyHead). */
const val ARRANGE_PREFIX = "LOCAL-RD-"

fun isArrangeId(id: String) = id.startsWith(ARRANGE_PREFIX)

/** Rafsız sayımın satırlarının yerel tablodaki raf değeri (gerçek raf değildir; sunucuya raf olarak gitmez). */
const val SHELFLESS = "#RAFSIZ"

data class CountLine(val shelf: String, val product: Product, val qty: Double)

data class CountDiff(
    val shelf: String,
    val product: Product,
    /** Sistemdeki miktar: canlı sayımda rafın açıldığı andaki, değilse şu anki. */
    val system: Double,
    val counted: Double,
    /** Canlı sayım: raf açıldıktan sonra rafa konan (+) / alınan (−); sunucu sayılana ekler, fark sayılmaz. */
    val after: Double = 0.0,
) {
    val diff: Double get() = counted - system
}

data class Op(
    val id: String,
    val type: String,
    val payload: String,
    val summary: String,
    val createdAt: Long,
    val status: String,
    val error: String?,
)

/** Depolar arası transfer, sunucunun ana veriyle gönderdiği bölüm (1.6.0+ sunucu). [on] kapalıysa ekranlar görünmez. */
data class TransferInfo(val on: Boolean, val yolda: Int, val depots: List<Depot>, val incoming: List<Incoming>)

/** Kabul bekleyen gönderim (Vega depo gönderim fişi): [open] hâlâ alınmamış miktar, [sent] gönderilen. */
data class Incoming(
    val id: String,
    val no: String,
    val date: String,
    val from: Int,
    val fromName: String,
    val to: Int,
    val toName: String,
    val lines: List<IncomingLine>,
    /** Yönetici eksik/fazla kabulü reddettiyse belgenin üstünde görünen not ("kaç olmalıydı?"). */
    val note: String = "",
)

data class IncomingLine(val productId: String, val sent: Double, val open: Double)

/** Transfer satırı: [shelf] boşsa raf belirtilmemiştir (raf stoku değişmez). */
data class TransferLine(val productId: String, val qty: Double, val shelf: String = "")

data class Movement(val ts: Long, val text: String, val qty: Double)

/** Yarım bırakılan belge türleri ([Db.saveDraft]). */
object DraftKind {
    /** Gönderim Kabul: okutulan ürünler (belge = gönderim kimliği). */
    const val RECEIVE = "RECEIVE"
    /** Rafa Kaldır belge içi: sepet ve seçili raf (belge = mal kabul belgesi kimliği). */
    const val PUTAWAY = "PUTAWAY"
    /** Depoya Gönder: hazırlanan gönderim (tek taslak, [SEND_DRAFT_ID]). */
    const val SEND = "SEND"
    const val SEND_DRAFT_ID = "SEND"
    /** Sipariş Hazırla: toplanan ürünler raf raf (belge = sipariş kimliği). */
    const val ORDER = "ORDER"
}

/**
 * Yarım bırakılan belgenin taslağı: okutulanlar cihazda saklanır, belgeye dönülünce kaldığı yerden devam edilir.
 * [lines] okutulan ürünler (Rafa Kaldır'da [TransferLine.shelf] sepetteki raf); [shelf] Rafa Kaldır'da seçili raf;
 * [from] ve [confirmed] Depoya Gönder'de çıkış deposu ve onaylandı mı.
 */
data class DraftData(
    val lines: List<TransferLine>,
    val shelf: String = "",
    val from: Int = 0,
    val confirmed: Boolean = false,
)

/** Listede "yarım" etiketi için taslak özeti: [items] ürün sayısı, [qty] toplam adet, [user] son çalışan, [at] son değişiklik. */
data class DraftInfo(val items: Int, val qty: Double, val user: String, val at: Long)

/** Saklanan taslak satırı. */
class DraftRow(val kind: String, val docId: String, val payload: String, val user: String, val at: Long)

/**
 * Terminal kullanıcısı. [perms] ve [depots] yönetici programında verilen yetkidir (docs/API.md "Kullanıcı yetkisi");
 * null = sınırsız (eski sunucu yetki göndermez, yönetici tam yetki verdiyse de null gelir).
 */
data class User(
    val username: String,
    val name: String,
    val pinHash: String,
    val salt: String,
    val perms: Set<String>? = null,
    val depots: Set<Int>? = null,
    /** Raf önekleri ([Kapsam] kuralı, "TK*"); null = tüm raflar. Terminal yalnız bu rafları gösterir, sunucu başkasına işlem yaptırmaz. */
    val shelves: List<String>? = null,
)

/** Kullanıcı izinleri; kimlikler sunucudaki `yetki.js` kataloğuyla aynıdır. */
object Perm {
    const val PUTAWAY = "putaway"
    const val PICK = "pick"
    const val TRANSFER = "transfer"
    const val SHELF_ADD = "shelf_add"
    const val HOME_REMOVE = "home_remove"
    const val SHELF_ARRANGE = "shelf_arrange"
    const val COUNT = "count"
    const val COUNT_FREE = "count_free"
    /** Terminalde kör raf sayımı başlatmak ve göndermek (3.6.0+ yönetici); COUNT gerekmez. */
    const val COUNT_BLIND = "count_blind"
    const val DEPOT_SEND = "depot_send"
    const val DEPOT_RECEIVE = "depot_receive"
    const val LABEL = "label"
    const val QUEUE_MANAGE = "queue_manage"
    /** v3 sipariş hazırlama: siparişi toplamak. */
    const val ORDER_PICK = "order_pick"
}

object OpStatus {
    const val PENDING = "PENDING"
    const val ERROR = "ERROR"
}

object OpType {
    const val PUTAWAY = "PUTAWAY"
    const val TRANSFER = "TRANSFER"
    const val COUNT_SUBMIT = "COUNT_SUBMIT"
    /** Personel bazlı sayımı, sayım göndermeden bitirir (3.3.0+ sunucu; yalnız `userCounts` ile gelen sayımda kullanılır). */
    const val COUNT_FINISH = "COUNT_FINISH"
    const val SHELF_ADD = "SHELF_ADD"
    /** Raftan alma (1.5.0+ sunucu). */
    const val PICK = "PICK"
    /** Ürünün raf adresini (zimmet) siler; raf ve raftaki miktar değişmez (1.5.1+ sunucu). */
    const val HOME_REMOVE = "HOME_REMOVE"
    /** Rafa Kaldır'da "tek rafa düşürülecek" uyarısı verilen ürün tek rafa indirilemiyor (yönetici ekranında ayrı durum olur). `tekRaf` başlığı olan sunucu bilir. */
    const val SINGLE_SHELF_SKIP = "SINGLE_SHELF_SKIP"
    /** Raf Düzenle: rafta duran malı rafa tanımlar; sayım oturumu açmaz, onay beklemez, Vega'ya yazılmaz. Eski yönetici programı bu türü bilmez ve reddeder; yönetici ve APK birlikte güncellenir. */
    const val SHELF_ARRANGE = "SHELF_ARRANGE"
    /** Depolar arası gönderim: gönderen depoda raf düşer, sunucu Vega'ya depo gönderim fişi (128) yazar (1.6.0+ sunucu). */
    const val TRANSFER_SEND = "TRANSFER_SEND"
    /** Gönderim kabulü: alan depoda rafa girer, sunucu Vega'ya gönderim kabul fişi (129) yazar, eksik kayıtlı kalır. */
    const val TRANSFER_RECEIVE = "TRANSFER_RECEIVE"
    /** v3 sipariş toplama: toplananlar raftan düşer, eksik kararı ve "rafta bulamadım" işaretleri tek işlemde gider (3.0.0+ sunucu). */
    const val ORDER_PICK = "ORDER_PICK"
}

/** v3 sipariş hazırlama: ana veriyle gelen açık siparişler. Özellik kapalıysa ya da sunucu eskiyse [on] false. */
data class OrderInfo(val on: Boolean, val orders: List<Order>)

/** Açık satış siparişi (sunucunun yerel kopyası). [status]: bekliyor ya da hazirlaniyor; [picker] toplamaya başlayan kullanıcı. */
data class Order(
    val id: Long,
    val no: String,
    val customer: String,
    val date: Long,
    val depot: Int,
    val status: String,
    val picker: String,
    val note: String,
    val lines: List<OrderLine>,
)

/**
 * Sipariş satırı: [qty] Vega'da bugün kalan (istenen − sevk edilen), [picked] sunucuda ve kuyrukta toplanmış olan.
 * [name]/[code] Vega satırından gelir (ürün terminal ana verisinde olmayabilir). [decision]: '' / kapat / beklet.
 */
data class OrderLine(
    val line: Int,
    val productId: String,
    val name: String,
    val code: String,
    val unit: String,
    val qty: Double,
    val picked: Double,
    val decision: String,
) {
    val open: Double get() = (qty - picked).coerceAtLeast(0.0)
}

/** Siparişte toplanan: hangi satırdan, hangi raftan, kaç adet. */
data class OrderPick(val line: Int, val productId: String, val shelf: String, val qty: Double)

package tr.arcteknik.depo.data

import android.content.ContentValues
import tr.arcteknik.depo.BuildConfig
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.database.sqlite.SQLiteStatement
import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONArray
import org.json.JSONObject
import java.io.Reader

/**
 * Cihazdaki yerel veri. Sunucudan gelen ana veri (ürün, raf, stok, belge, kullanıcı) burada durur;
 * terminal internetsizken de buradan çalışır. Yapılan işlemler `op` tablosunda gönderilmeyi bekler.
 *
 * Çok depo: raf, raf stoku, Vega stoku ve asıl raf depoya bağlıdır. [depot] terminalin çalıştığı depodur
 * (transfer, sayım, sorgu); mal kabul belgesi kendi deposunu taşır ve rafa kaldırma orada olur.
 */
class Db(context: Context) : SQLiteOpenHelper(context, "depo.db", null, 16) {

    init {
        // Eşitleme ana veriyi yazarken ekranlar (ana iş parçacığı) beklemeden son kaydedilmiş hali okusun.
        setWriteAheadLoggingEnabled(true)
    }

    /** Çalışılan depo (Vega depo numarası). Repo ayardan yükler. */
    @Volatile
    var depot: Int = 0

    /**
     * Pil bitmesi ya da ani kapanmada son okutmalar da kaybolmasın: her yazma diske inmeden bitmiş sayılmaz. WAL kipinde bazı
     * cihazların varsayılanı (NORMAL) son kayıtları bellekte bırakabilir.
     */
    override fun onOpen(db: SQLiteDatabase) {
        if (!db.isReadOnly) db.rawQuery("PRAGMA synchronous=FULL", null).use { it.moveToFirst() }
        if (BuildConfig.DEBUG) db.rawQuery("PRAGMA synchronous", null).use { if (it.moveToFirst()) android.util.Log.i("DepoDb", "synchronous=${it.getInt(0)}") }
    }

    override fun onCreate(db: SQLiteDatabase) {
        createMaster(db)
        db.execSQL("CREATE TABLE count_session(id TEXT PRIMARY KEY, no TEXT NOT NULL, title TEXT NOT NULL, blind INTEGER NOT NULL, status TEXT NOT NULL, depot INTEGER NOT NULL DEFAULT 0, scope TEXT NOT NULL DEFAULT '', shelfless INTEGER NOT NULL DEFAULT 0, sent_at INTEGER, products TEXT NOT NULL DEFAULT '', users TEXT, product_shelves TEXT NOT NULL DEFAULT '')")
        db.execSQL("CREATE TABLE count_line(session_id TEXT NOT NULL, shelf TEXT NOT NULL, product_id TEXT NOT NULL, qty REAL NOT NULL, first_at INTEGER, last_at INTEGER, PRIMARY KEY(session_id, shelf, product_id))")
        createCountShelf(db)
        createShelfOpen(db)
        db.execSQL("CREATE TABLE op(id TEXT PRIMARY KEY, type TEXT NOT NULL, payload TEXT NOT NULL, summary TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL, error TEXT)")
        db.execSQL("CREATE TABLE movement(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, product_id TEXT NOT NULL, text TEXT NOT NULL, qty REAL NOT NULL)")
        db.execSQL("CREATE INDEX ix_movement_product ON movement(product_id, ts)")
        // perms / depots / shelves: virgülle ayrılmış liste; NULL = sınırsız (bkz. [User]).
        db.execSQL("CREATE TABLE app_user(username TEXT PRIMARY KEY, name TEXT NOT NULL, pin_hash TEXT NOT NULL, salt TEXT NOT NULL, perms TEXT, depots TEXT, shelves TEXT)")
        createParts(db)
        createDraft(db)
    }

    /** Yarım bırakılan belgelerin taslağı (bkz. [saveDraft]); ana veri değildir, eşitleme dokunmaz. */
    private fun createDraft(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS doc_draft(kind TEXT NOT NULL, doc_id TEXT NOT NULL, payload TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, PRIMARY KEY(kind, doc_id))")
    }

    /** Boş olarak sayılan raflar: count_line'da satırları yoktur ama sayılmıştır. */
    private fun createCountShelf(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS count_shelf(session_id TEXT NOT NULL, shelf TEXT NOT NULL, PRIMARY KEY(session_id, shelf))")
    }

    /**
     * Canlı sayım (2.2.0): rafın bu sayımda ilk açıldığı an. Sunucu o andan sonra rafa yapılan hareketi (başka terminalin rafa
     * kaldırması, raftan alması) sayılana ekler; sayarken yapılan iş sayımca silinmez.
     */
    private fun createShelfOpen(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS count_shelf_open(session_id TEXT NOT NULL, shelf TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(session_id, shelf))")
        // Rafın açıldığı andaki içeriği: sonuç ekranı farkı buna göre gösterir; sonradan başka terminalin koyduğu/aldığı fark sayılmaz.
        db.execSQL("CREATE TABLE IF NOT EXISTS count_shelf_snap(session_id TEXT NOT NULL, shelf TEXT NOT NULL, product_id TEXT NOT NULL, qty REAL NOT NULL, PRIMARY KEY(session_id, shelf, product_id))")
    }

    /** Rafın bu sayımda açıldığı andaki içeriği (ürün → miktar); raf açılış kaydı yoksa (yükseltmeden önce sayılmış) null. */
    fun shelfSnapshot(sessionId: String, shelf: String): Map<String, Double>? {
        if (scalar("SELECT 1 FROM count_shelf_open WHERE session_id=? AND shelf=?", sessionId, shelf) == null) return null
        return query("SELECT product_id, qty FROM count_shelf_snap WHERE session_id=? AND shelf=?", sessionId, shelf) { it.getString(0) to it.getDouble(1) }.toMap()
    }

    /** Sunucudan alınmış ana veri parçalarının özeti (bkz. [applyParts]). */
    private fun createParts(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS master_part(key TEXT PRIMARY KEY, hash TEXT NOT NULL)")
    }

    /**
     * Vega'da pasif olduğu için ürün olarak gelmeyen kartlar: kodu ve her barkodu bir satır. Yalnız okutulunca "tanımlı değil"
     * yerine "kart pasif" demek için; hiçbir işlemde ürün sayılmaz.
     */
    private fun createPassive(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS passive_card(scan TEXT NOT NULL COLLATE NOCASE, code TEXT NOT NULL, name TEXT NOT NULL, bucket INTEGER NOT NULL)")
        db.execSQL("CREATE INDEX IF NOT EXISTS ix_passive_scan ON passive_card(scan)")
        db.execSQL("CREATE INDEX IF NOT EXISTS ix_passive_bucket ON passive_card(bucket)")
    }

    /** Sunucudan tümüyle yeniden gelen tablolar. */
    private fun createMaster(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE product(id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL, vega_stock REAL NOT NULL DEFAULT 0, bucket INTEGER NOT NULL DEFAULT 0, search TEXT NOT NULL DEFAULT '', passive INTEGER NOT NULL DEFAULT 0)")
        createPassive(db)
        db.execSQL("CREATE INDEX ix_product_code ON product(code)")
        // Kod araması büyük/küçük harfe bakmaz (`code=? COLLATE NOCASE`); indeks aynı sıralamada olmalı, yoksa 130 bin satır taranır.
        db.execSQL("CREATE INDEX ix_product_code_nc ON product(code COLLATE NOCASE)")
        db.execSQL("CREATE INDEX ix_product_bucket ON product(bucket)")
        db.execSQL("CREATE TABLE product_stock(product_id TEXT NOT NULL, depot INTEGER NOT NULL, qty REAL NOT NULL, PRIMARY KEY(product_id, depot))")
        db.execSQL("CREATE TABLE barcode(code TEXT PRIMARY KEY, product_id TEXT NOT NULL)")
        db.execSQL("CREATE INDEX ix_barcode_product ON barcode(product_id)")
        db.execSQL("CREATE TABLE depot(id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
        db.execSQL("CREATE TABLE shelf(depot INTEGER NOT NULL, code TEXT NOT NULL, zone TEXT NOT NULL DEFAULT '', PRIMARY KEY(depot, code))")
        db.execSQL("CREATE TABLE location(depot INTEGER NOT NULL, product_id TEXT NOT NULL, shelf TEXT NOT NULL, qty REAL NOT NULL, bucket INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(depot, product_id, shelf))")
        db.execSQL("CREATE INDEX ix_location_shelf ON location(depot, shelf)")
        db.execSQL("CREATE INDEX ix_location_bucket ON location(bucket)")
        db.execSQL("CREATE TABLE home(depot INTEGER NOT NULL, product_id TEXT NOT NULL, shelf TEXT NOT NULL, bucket INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(depot, product_id, shelf))")
        db.execSQL("CREATE INDEX ix_home_shelf ON home(depot, shelf)")
        db.execSQL("CREATE INDEX ix_home_bucket ON home(bucket)")
        db.execSQL("CREATE TABLE receipt(id TEXT PRIMARY KEY, doc_no TEXT NOT NULL, supplier TEXT NOT NULL, date TEXT NOT NULL, depot INTEGER NOT NULL DEFAULT 0, depot_name TEXT NOT NULL DEFAULT '')")
        db.execSQL("CREATE TABLE receipt_line(id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL, product_id TEXT NOT NULL, accepted REAL NOT NULL, shelved REAL NOT NULL)")
        db.execSQL("CREATE INDEX ix_receipt_line ON receipt_line(receipt_id)")
    }

    /** [table] tablosunda [column] sütunu var mı. */
    private fun hasColumn(db: SQLiteDatabase, table: String, column: String): Boolean =
        db.rawQuery("PRAGMA table_info($table)", null).use { c ->
            val name = c.getColumnIndexOrThrow("name")
            var found = false
            while (c.moveToNext()) if (c.getString(name).equals(column, ignoreCase = true)) found = true
            found
        }

    /**
     * Sütunu yoksa ekler. Ana veri tabloları (`createMaster`) hep güncel şemayla kurulduğundan, eski sürümden gelen bir
     * yükseltmede sütun çoktan olabilir; düz `ALTER TABLE` o zaman "duplicate column name" ile yükseltmeyi, yani uygulamanın
     * açılışını çökertir (1.0–1.2'den 1.8.2'ye atlayan terminal).
     */
    private fun addColumn(db: SQLiteDatabase, table: String, column: String, definition: String) {
        if (!hasColumn(db, table, column)) db.execSQL("ALTER TABLE $table ADD COLUMN $column $definition")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // 2: ürün kartında barkod araması ürün kimliğiyle yapılıyor (isimle arama sonuçları).
        if (oldVersion < 2) db.execSQL("CREATE INDEX IF NOT EXISTS ix_barcode_product ON barcode(product_id)")
        // 3: çok depo.
        if (oldVersion < 3) addColumn(db, "count_session", "depot", "INTEGER NOT NULL DEFAULT 0")
        // 3 çok depo, 4 ürün birden çok rafa zimmetli. Ana veri tabloları boşalır, sunucudan yeniden gelir
        // (boş ürün tablosu tam liste ister); kuyruk ve süren sayım korunur.
        // 5: ana veri kovalara bölünmüş gelir (ürün, konum ve zimmette kova sütunu).
        if (oldVersion < 5) {
            for (t in listOf("product", "product_stock", "barcode", "depot", "shelf", "location", "home", "receipt", "receipt_line")) db.execSQL("DROP TABLE IF EXISTS $t")
            createMaster(db)
            createParts(db)
            db.execSQL("DELETE FROM master_part")
        }
        // 7: isimle arama SQL'de (product.search) ve kod araması indeksli; ürün listesi artık belleğe alınmıyor.
        // Arama sütunu ürünler yeniden inerken dolar, bu yüzden bütün parçalar yeniden istenir. 5'ten eski sürümden gelende
        // ürün tablosu yukarıda güncel şemayla yeniden kurulduğundan sütun zaten vardır.
        if (oldVersion < 7) {
            addColumn(db, "product", "search", "TEXT NOT NULL DEFAULT ''")
            db.execSQL("CREATE INDEX IF NOT EXISTS ix_product_code_nc ON product(code COLLATE NOCASE)")
            db.execSQL("DELETE FROM master_part")
        }
        // 6: sayım kapsamı (raf önekleri) ve boş sayılan raf. Baş parça yeniden istensin: kapsam gelsin,
        // yöneticide kapatılıp cihazda açık kalmış sayımlar temizlensin.
        if (oldVersion < 6) {
            addColumn(db, "count_session", "scope", "TEXT NOT NULL DEFAULT ''")
            createCountShelf(db)
            db.execSQL("DELETE FROM master_part WHERE key='head'")
        }
        // 8: kullanıcı yetkisi (izin ve çalışabileceği depolar). Baş parça yeniden istensin: yetkiler gelsin.
        if (oldVersion < 8) {
            addColumn(db, "app_user", "perms", "TEXT")
            addColumn(db, "app_user", "depots", "TEXT")
            db.execSQL("DELETE FROM master_part WHERE key='head'")
        }
        // 9: kullanıcının raf sınırı (raf önekleri). Baş parça yeniden istensin: sınır gelsin.
        if (oldVersion < 9) {
            addColumn(db, "app_user", "shelves", "TEXT")
            db.execSQL("DELETE FROM master_part WHERE key='head'")
        }
        // 10: yarım bırakılan belgelerin taslağı (okutulanlar uygulama kapansa da kaybolmaz).
        if (oldVersion < 10) createDraft(db)
        // 11: canlı sayım: satırın ilk/son okutulduğu an ve rafın açıldığı an. Yükseltmeden önce okutulmuş satırın anı yoktur
        // (sunucu o rafı eskisi gibi okutulana eşitler).
        if (oldVersion < 11) {
            addColumn(db, "count_line", "first_at", "INTEGER")
            addColumn(db, "count_line", "last_at", "INTEGER")
            createShelfOpen(db)
        }
        // 12: rafsız (envanter) sayım ve son gönderim anı. Baş parça yeniden istensin: sayımın rafsız olduğu bilgisi gelsin.
        if (oldVersion < 12) {
            addColumn(db, "count_session", "shelfless", "INTEGER NOT NULL DEFAULT 0")
            addColumn(db, "count_session", "sent_at", "INTEGER")
            db.execSQL("DELETE FROM master_part WHERE key='head'")
        }
        // 13: ürün bazlı sayım (count_session.products). Baş parça yeniden istensin: ürün listesi gelsin.
        if (oldVersion < 13) {
            addColumn(db, "count_session", "products", "TEXT NOT NULL DEFAULT ''")
            db.execSQL("DELETE FROM master_part WHERE key='head'")
        }
        // 14: personel bazlı sayım (count_session.users; NULL = herkese açık). Baş parça yeniden istensin: verilen sayımlar gelsin.
        if (oldVersion < 14) {
            addColumn(db, "count_session", "users", "TEXT")
            db.execSQL("DELETE FROM master_part WHERE key='head'")
        }
        // 15: pasif kart uyarısı. Ürün kartı parçaları yeniden istensin: pasif işareti ve pasif kart listesi onların içinde gelir.
        if (oldVersion < 15) {
            addColumn(db, "product", "passive", "INTEGER NOT NULL DEFAULT 0")
            createPassive(db)
            db.execSQL("DELETE FROM master_part WHERE key GLOB 'b[0-9]*'")
        }
        // 16: ürün bazlı sayımda ürünün sayılacağı raflar (sunucunun `productShelves`'i, JSON). Baş parça yeniden istensin.
        if (oldVersion < 16) {
            addColumn(db, "count_session", "product_shelves", "TEXT NOT NULL DEFAULT ''")
            db.execSQL("DELETE FROM master_part WHERE key='head'")
        }
    }

    // ---- Ana veri ------------------------------------------------------------------------

    /**
     * Sunucudan gelen ana veriyi yerel tabloların yerine koyar. Gönderilmemiş işlem varken çağrılmaz;
     * aksi halde cihazdaki değişiklikler sunucunun eski haliyle ezilirdi (bkz. Sync).
     *
     * Ana veri akıştan okunur: Ortaş'ta 130 bin ürün ve 300 bini aşan zimmetle JSON 30 MB'ı geçiyor; tek parça
     * JSONObject belleği taşırıyor, yazma da onlarca saniye sürüyordu. Bu sırada kullanıcı bir işlem kaydederse
     * (ana iş parçacığında) eşitleme yazma kilidini bırakır; yoksa ekran donar ve Android "yanıt vermiyor" der.
     *
     * @return ürün, raf, konum ve zimmet dışındaki üst alanlar (depo, kullanıcı, belge, sayım, uygulama sürümü).
     */
    fun replaceMaster(input: Reader): JSONObject {
        val head = JSONObject()
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (t in listOf("product", "product_stock", "barcode", "depot", "shelf", "location", "home", "receipt", "receipt_line", "app_user")) {
                db.delete(t, null, null)
            }
            db.delete("master_part", null, null)
            // Tek parça ana veride pasif kart listesi yoktur; bir sonraki parçalı eşitlemede dolar.
            db.delete("passive_card", null, null)
            val insProduct = db.compileStatement("INSERT OR REPLACE INTO product(id, code, name, unit, vega_stock, bucket, search) VALUES(?,?,?,?,?,?,?)")
            val insStock = db.compileStatement("INSERT OR REPLACE INTO product_stock(product_id, depot, qty) VALUES(?,?,?)")
            val insBarcode = db.compileStatement("INSERT OR REPLACE INTO barcode(code, product_id) VALUES(?,?)")
            val insShelf = db.compileStatement("INSERT OR REPLACE INTO shelf(depot, code, zone) VALUES(?,?,?)")
            val insLocation = db.compileStatement("INSERT OR REPLACE INTO location(depot, product_id, shelf, qty, bucket) VALUES(?,?,?,?,?)")
            val insHome = db.compileStatement("INSERT OR REPLACE INTO home(depot, product_id, shelf, bucket) VALUES(?,?,?,?)")
            // Eski sunucu depo bilgisi göndermez; o zaman her şey tek "0" deposunda durur. Sunucu bunu ürünlerden önce yazar.
            fun defaultDepot() = head.optInt("defaultDepot", 0)
            var n = 0
            fun yieldSometimes() {
                if (++n % 500 == 0) db.yieldIfContendedSafely()
            }
            JsonReader(input).use { r ->
                r.beginObject()
                while (r.hasNext()) {
                    when (val key = r.nextName()) {
                        "products" -> r.eachObject { p ->
                            val id = p.getString("id")
                            insProduct.exec(id, p.getString("code"), p.getString("name"), p.optString("unit", "Adet"), p.optDouble("vegaStock", 0.0), Buckets.of(id), Fuzzy.searchKey(p.getString("code"), p.getString("name")))
                            val stocks = p.optJSONObject("stocks")
                            if (stocks != null) {
                                for (k in stocks.keys()) insStock.exec(id, k.toIntOrNull() ?: 0, stocks.optDouble(k, 0.0))
                            } else {
                                insStock.exec(id, defaultDepot(), p.optDouble("vegaStock", 0.0))
                            }
                            val bcs = p.optJSONArray("barcodes")
                            for (j in 0 until (bcs?.length() ?: 0)) insBarcode.exec(bcs!!.getString(j), id)
                            yieldSometimes()
                        }
                        "shelves" -> r.eachObject { s ->
                            insShelf.exec(s.optInt("depot", defaultDepot()), s.getString("code").uppercase(), s.optString("zone", ""))
                            yieldSometimes()
                        }
                        "locations" -> r.eachObject { l ->
                            insLocation.exec(l.optInt("depot", defaultDepot()), l.getString("productId"), l.getString("shelf").uppercase(), l.getDouble("qty"), Buckets.of(l.getString("productId")))
                            yieldSometimes()
                        }
                        "homes" -> r.eachObject { h ->
                            insHome.exec(h.optInt("depot", defaultDepot()), h.getString("productId"), h.getString("shelf").uppercase(), Buckets.of(h.getString("productId")))
                            yieldSometimes()
                        }
                        else -> head.put(key, r.readValue())
                    }
                }
                r.endObject()
            }
            applyHead(db, head)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return head
    }

    /** Elimizdeki ana veri parçalarının özetleri; sunucu yalnız farklı olanları gönderir. */
    fun masterParts(): Map<String, String> =
        query("SELECT key, hash FROM master_part") { it.getString(0) to it.getString(1) }.toMap()

    /** Sonraki eşitlemede bütün parçalar yeniden istensin (sunucu bir işlemi reddettiğinde). */
    fun clearMasterParts() {
        writableDatabase.delete("master_part", null, null)
    }

    /**
     * Sunucu işlemi yetki nedeniyle reddedince: işlemin cihazdaki etkisi (raf miktarı, belge ilerlemesi) sunucudaki haliyle
     * düzelsin diye yalnız ilgili parçalar yeniden istenir (head, raflar ve işlemdeki ürünlerin kovaları). Bütün ana veri
     * (130 bin ürün) yeniden inmez. Ürünleri anlaşılamayan işlemde (sayım) hepsi istenir.
     */
    fun clearPartsFor(op: Op) {
        // Sayımı bitirme yalnız sayım listesini etkiler.
        if (op.type == OpType.COUNT_FINISH) {
            writableDatabase.delete("master_part", "key='head'", null)
            return
        }
        val ids = mutableSetOf<String>()
        runCatching {
            val p = JSONObject(op.payload)
            p.optString("productId").takeIf { it.isNotBlank() }?.let { ids += it }
            val lines = p.optJSONArray("lines")
            for (i in 0 until (lines?.length() ?: 0)) lines!!.getJSONObject(i).optString("productId").takeIf { it.isNotBlank() }?.let { ids += it }
        }
        if (op.type == OpType.COUNT_SUBMIT || op.type == OpType.SHELF_ARRANGE || (ids.isEmpty() && op.type != OpType.SHELF_ADD)) return clearMasterParts()
        val w = writableDatabase
        w.delete("master_part", "key IN ('head', 'shelves')", null)
        for (b in ids.map { Buckets.of(it) }.toSet()) forgetBucket(w, b)
    }

    /**
     * Sunucu işlemi kabul etti ama sonucu cihazın kendi yazdığından farklı olabilir: canlı sayım (2.2.0+ yönetici) sayıldıktan
     * sonra rafa konanı/alınanı sayılana ekler, Raf Düzenle (relative) farkı sunucudaki güncel miktara ekler. Sunucudaki raf
     * işlemden önceki haline dönmüşse o kovanın özeti değişmez ve cihaz kendi yazdığı yanlış miktarda kalırdı. İşlemdeki ürünlerin
     * kovaları (ve raflar) sonraki eşitlemede yeniden istenir; bütün ana veri inmez.
     */
    fun refreshPartsFor(op: Op) {
        val ids = mutableSetOf<String>()
        runCatching {
            val lines = JSONObject(op.payload).optJSONArray("lines")
            for (i in 0 until (lines?.length() ?: 0)) lines!!.getJSONObject(i).optString("productId").takeIf { it.isNotBlank() }?.let { ids += it }
        }
        val w = writableDatabase
        w.delete("master_part", "key='shelves'", null)
        for (b in ids.map { Buckets.of(it) }.toSet()) forgetBucket(w, b)
    }

    /** Kovanın bütün parçalarının (kart, raf stoku, raf adresi, Vega stoku) özetini unutur: sonraki turda sunucu yeniden gönderir. */
    private fun forgetBucket(w: SQLiteDatabase, b: Int) {
        w.delete("master_part", "key IN (?,?,?,?)", arrayOf("b$b", "l$b", "h$b", "q$b"))
    }

    /** [applyParts] sonucu: sunucuda kalan değişmiş kova sayısı ve geldiyse "head" (depo, belge, uygulama sürümü). */
    class PartsResult(val remaining: Int, val head: JSONObject?, val parts: Int, val surum: Int = -1)

    /**
     * Sunucunun `/api/master/parts` cevabını akıştan okur ve yerel tablolara FARK olarak yazar.
     *
     * 2.3.1'e kadar her parça "işlemi aç → ağdan oku → kovayı sil, baştan yaz → işlemi kapat" diye yazılıyordu: yazma kilidi
     * ağdan veri beklenirken de tutuluyordu. Depoda Wi-Fi takılınca (parça başına 20-180 sn görüldü) kullanıcının okutması
     * o kilidi bekleyip ekranı donduruyor, Android "yanıt vermiyor" diyordu; ayrıca tek bir raf miktarı değişse 2 bin ürünlük
     * kova silinip yeniden yazılıyordu. Artık:
     *  1. parça önce bütünüyle belleğe okunur (kilit yok; ağ ne kadar yavaş olursa olsun ekran beklemez),
     *  2. sonra kısa bir işlemde yereldeki haliyle karşılaştırılır ve yalnız farklı satırlar yazılır (bir rafa kaldırma = 1 satır).
     * Bağlantı yarıda koparsa yazılan parçalar kalır, sonraki tur kaldığı yerden devam eder.
     *
     * Parçalar: `head`, `shelves`, `b<kova>` ürün kartları (v2 sunucuda raf stoku ve raf adresleri de içindedir), v3 sunucuda
     * ayrıca `l<kova>` raf stoku ve `h<kova>` raf adresleri, `q<kova>` Vega stoku. Hangi alan geldiyse o yazılır.
     */
    fun applyParts(input: Reader): PartsResult {
        var remaining = 0
        var head: JSONObject? = null
        var parts = 0
        var surum = -1
        val db = writableDatabase
        JsonReader(input).use { r ->
            r.beginObject()
            while (r.hasNext()) {
                when (r.nextName()) {
                    "buckets" -> r.nextInt().let { if (it != Buckets.COUNT) throw java.io.IOException("Sunucunun kova sayısı farklı ($it)") }
                    "remaining" -> remaining = r.nextInt()
                    "surum" -> surum = r.nextInt()
                    "parts" -> {
                        r.beginArray()
                        while (r.hasNext()) {
                            r.beginObject()
                            var key = ""
                            var hash = ""
                            while (r.hasNext()) {
                                when (r.nextName()) {
                                    "key" -> key = r.nextString()
                                    "hash" -> hash = r.nextString()
                                    "data" -> {
                                        val no = key.drop(1).toIntOrNull()
                                        when {
                                            key == "head" -> (r.readValue() as JSONObject).also { h ->
                                                db.inTx { applyHead(db, h); savePart(db, key, hash) }
                                                head = h
                                            }
                                            key == "shelves" -> applyShelves(db, r.readShelves(), key, hash)
                                            no != null && key[0] in "blh" -> r.readBucket().also { d -> db.inTx { applyBucket(db, no, d); savePart(db, key, hash) } }
                                            no != null && key[0] == 'q' -> r.readStock().also { items -> db.inTx { applyStock(db, no, items); savePart(db, key, hash) } }
                                            else -> r.skipValue()
                                        }
                                        parts++
                                    }
                                    else -> r.skipValue()
                                }
                            }
                            r.endObject()
                        }
                        r.endArray()
                    }
                    else -> r.skipValue()
                }
            }
            r.endObject()
        }
        return PartsResult(remaining, head, parts, surum)
    }

    /** Kısa yazma işlemi. Ekranlar (başka bağlantıdan okuyanlar) beklemesin diye dışlayıcı değil. */
    private inline fun SQLiteDatabase.inTx(block: () -> Unit) {
        beginTransactionNonExclusive()
        try {
            block()
            setTransactionSuccessful()
        } finally {
            endTransaction()
        }
    }

    private fun savePart(db: SQLiteDatabase, key: String, hash: String) {
        db.insertWithOnConflict("master_part", null, ContentValues().apply {
            put("key", key); put("hash", hash)
        }, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private class PRow(val id: String, val code: String, val name: String, val unit: String, val barcodes: List<String>, val stocks: List<Pair<Int, Double>>?, val passive: Boolean)
    private class LRow(val depot: Int, val pid: String, val shelf: String, val qty: Double)
    private class SRow(val id: String, val stocks: List<Pair<Int, Double>>)
    private class PasRow(val code: String, val name: String, val barcodes: List<String>)
    private class BucketData(var products: List<PRow>? = null, var passives: List<PasRow>? = null, var locations: List<LRow>? = null, var homes: List<LRow>? = null)

    private fun JsonReader.text(): String = if (peek() == JsonToken.NULL) "".also { nextNull() } else nextString()

    private inline fun JsonReader.each(f: () -> Unit) {
        if (peek() == JsonToken.NULL) return nextNull()
        beginArray()
        while (hasNext()) f()
        endArray()
    }

    private fun JsonReader.readStocks(): List<Pair<Int, Double>> {
        if (peek() == JsonToken.NULL) return emptyList<Pair<Int, Double>>().also { nextNull() }
        val out = ArrayList<Pair<Int, Double>>(2)
        beginObject()
        while (hasNext()) {
            val depot = nextName().toIntOrNull() ?: 0
            out += depot to nextDouble()
        }
        endObject()
        return out
    }

    /** Kova parçası: ürünler, raf stoku, raf adresleri (hangisi varsa). JSONObject kurulmadan, alan alan okunur. */
    private fun JsonReader.readBucket(): BucketData {
        val d = BucketData()
        beginObject()
        while (hasNext()) {
            when (nextName()) {
                "products" -> ArrayList<PRow>(2048).also { list ->
                    d.products = list
                    each {
                        var id = ""; var code = ""; var name = ""; var unit = "Adet"
                        var barcodes: MutableList<String>? = null
                        var stocks: List<Pair<Int, Double>>? = null
                        var passive = false
                        beginObject()
                        while (hasNext()) {
                            when (nextName()) {
                                "id" -> id = text()
                                "code" -> code = text()
                                "name" -> name = text()
                                "unit" -> unit = text().ifEmpty { "Adet" }
                                "barcodes" -> each { (barcodes ?: ArrayList<String>(2).also { barcodes = it }) += text() }
                                // Yalnız eski (v1) sunucu: Vega stoku kovanın içinde.
                                "stocks" -> stocks = readStocks()
                                "passive" -> passive = nextBoolean()
                                else -> skipValue()
                            }
                        }
                        endObject()
                        if (id.isNotEmpty()) list += PRow(id, code, name, unit, barcodes ?: emptyList(), stocks, passive)
                    }
                }
                "passives" -> ArrayList<PasRow>(256).also { list ->
                    d.passives = list
                    each {
                        var code = ""; var name = ""
                        val barcodes = ArrayList<String>(2)
                        beginObject()
                        while (hasNext()) {
                            when (nextName()) {
                                "code" -> code = text()
                                "name" -> name = text()
                                "barcodes" -> each { barcodes += text() }
                                else -> skipValue()
                            }
                        }
                        endObject()
                        list += PasRow(code, name, barcodes)
                    }
                }
                "locations" -> ArrayList<LRow>(1024).also { list -> d.locations = list; each { readRow()?.let { list += it } } }
                "homes" -> ArrayList<LRow>(2048).also { list -> d.homes = list; each { readRow()?.let { list += it } } }
                else -> skipValue()
            }
        }
        endObject()
        return d
    }

    private fun JsonReader.readRow(): LRow? {
        var depot = 0; var pid = ""; var shelf = ""; var qty = 0.0
        beginObject()
        while (hasNext()) {
            when (nextName()) {
                "depot" -> depot = nextInt()
                "productId" -> pid = text()
                "shelf" -> shelf = text().uppercase()
                "qty" -> qty = nextDouble()
                else -> skipValue()
            }
        }
        endObject()
        return if (pid.isEmpty() || shelf.isEmpty()) null else LRow(depot, pid, shelf, qty)
    }

    private fun JsonReader.readStock(): List<SRow> {
        val out = ArrayList<SRow>(1024)
        beginObject()
        while (hasNext()) {
            when (nextName()) {
                "items" -> each {
                    var id = ""
                    var st: List<Pair<Int, Double>> = emptyList()
                    beginObject()
                    while (hasNext()) {
                        when (nextName()) {
                            "id" -> id = text()
                            "st" -> st = readStocks()
                            else -> skipValue()
                        }
                    }
                    endObject()
                    if (id.isNotEmpty()) out += SRow(id, st)
                }
                else -> skipValue()
            }
        }
        endObject()
        return out
    }

    private fun JsonReader.readShelves(): List<Triple<Int, String, String>> {
        val out = ArrayList<Triple<Int, String, String>>(4096)
        each {
            var depot = 0; var code = ""; var zone = ""
            beginObject()
            while (hasNext()) {
                when (nextName()) {
                    "depot" -> depot = nextInt()
                    "code" -> code = text().uppercase()
                    "zone" -> zone = text()
                    else -> skipValue()
                }
            }
            endObject()
            if (code.isNotEmpty()) out += Triple(depot, code, zone)
        }
        return out
    }

    private fun SQLiteStatement.run(vararg args: Any) {
        clearBindings()
        args.forEachIndexed { i, v ->
            when (v) {
                is Int -> bindLong(i + 1, v.toLong())
                is Double -> bindDouble(i + 1, v)
                else -> bindString(i + 1, v.toString())
            }
        }
        executeUpdateDelete()
    }

    private fun same(a: Double, b: Double) = Math.abs(a - b) < 1e-9

    /**
     * Raf listesi (Ortaş'ta 70 bin raf): yereldekiyle karşılaştırılır, yalnız eklenen/değişen/silinen raflar yazılır. İlk
     * yüklemede hepsi yenidir; ekran uzun süre beklemesin diye 1000'erlik kısa işlemlerle yazılır. Özet en sonda kaydedilir:
     * yarıda kalırsa sonraki tur aynı karşılaştırmayı yapar, kaldığı yerden devam etmiş olur.
     */
    private fun applyShelves(db: SQLiteDatabase, list: List<Triple<Int, String, String>>, key: String, hash: String) {
        val old = HashMap<String, String>(list.size * 2)
        db.rawQuery("SELECT depot, code, zone FROM shelf", null).use { c -> while (c.moveToNext()) old["${c.getInt(0)}|${c.getString(1)}"] = c.getString(2) }
        val seen = HashSet<String>(list.size * 2)
        val upsert = ArrayList<Triple<Int, String, String>>()
        for (s in list) {
            val k = "${s.first}|${s.second}"
            seen += k
            if (old[k] != s.third) upsert += s
        }
        val remove = old.keys.filter { it !in seen }
        val ins = db.compileStatement("INSERT OR REPLACE INTO shelf(depot, code, zone) VALUES(?,?,?)")
        val del = db.compileStatement("DELETE FROM shelf WHERE depot=? AND code=?")
        for (chunk in upsert.chunked(1000)) db.inTx { for (s in chunk) ins.exec(s.first, s.second, s.third) }
        for (chunk in remove.chunked(1000)) db.inTx { for (k in chunk) del.run(k.substringBefore('|').toInt(), k.substringAfter('|')) }
        db.inTx { savePart(db, key, hash) }
    }

    private fun unsentCountProducts(db: SQLiteDatabase): Set<String> {
        val out = HashSet<String>()
        db.rawQuery(
            "SELECT DISTINCT l.product_id FROM count_line l JOIN count_session s ON s.id=l.session_id WHERE s.status IN ('OPEN','CLOSED') AND (s.sent_at IS NULL OR l.last_at>s.sent_at)", null,
        ).use { c -> while (c.moveToNext()) out += c.getString(0) }
        return out
    }

    /** Kova parçasında gelen alanlar (ürünler / raf stoku / raf adresleri) yereldekiyle karşılaştırılıp yazılır. Çağıran işlemin içinde. */
    private fun applyBucket(db: SQLiteDatabase, b: Int, d: BucketData) {
        val arg = arrayOf(b.toString())
        d.products?.let { list ->
            val old = HashMap<String, Array<String>>(list.size * 2)
            db.rawQuery("SELECT id, code, name, unit, passive FROM product WHERE bucket=?", arg).use { c ->
                while (c.moveToNext()) old[c.getString(0)] = arrayOf(c.getString(1), c.getString(2), c.getString(3), c.getString(4))
            }
            val oldBarcodes = HashMap<String, MutableList<String>>()
            db.rawQuery("SELECT b.product_id, b.code FROM barcode b JOIN product p ON p.id=b.product_id WHERE p.bucket=?", arg).use { c ->
                while (c.moveToNext()) oldBarcodes.getOrPut(c.getString(0)) { ArrayList(2) } += c.getString(1)
            }
            val insProduct = db.compileStatement("INSERT OR REPLACE INTO product(id, code, name, unit, vega_stock, bucket, search, passive) VALUES(?,?,?,?,0,?,?,?)")
            val updProduct = db.compileStatement("UPDATE product SET code=?, name=?, unit=?, search=?, passive=? WHERE id=?")
            val insBarcode = db.compileStatement("INSERT OR REPLACE INTO barcode(code, product_id) VALUES(?,?)")
            val delBarcode = db.compileStatement("DELETE FROM barcode WHERE code=? AND product_id=?")
            val seen = HashSet<String>(list.size * 2)
            var added = false
            for (p in list) {
                seen += p.id
                val o = old[p.id]
                val pas = if (p.passive) 1 else 0
                if (o == null) {
                    insProduct.exec(p.id, p.code, p.name, p.unit, b, Fuzzy.searchKey(p.code, p.name), pas)
                    added = true
                } else if (o[0] != p.code || o[1] != p.name || o[2] != p.unit || o[3] != pas.toString()) {
                    updProduct.run(p.code, p.name, p.unit, Fuzzy.searchKey(p.code, p.name), pas, p.id)
                }
                val ob = oldBarcodes[p.id]
                for (code in p.barcodes) if (ob == null || code !in ob) insBarcode.exec(code, p.id)
                if (ob != null) for (code in ob) if (code !in p.barcodes) delBarcode.run(code, p.id)
            }
            // Sayılıp henüz gönderilmemiş ürün, bu arada ana veriden çıksa da (pasif, hizmet kartı) silinmez: satırı gönderimden düşerdi.
            val counting = if (old.keys.all { it in seen }) emptySet() else unsentCountProducts(db)
            for (id in old.keys) {
                if (id in seen || id in counting) continue
                db.delete("barcode", "product_id=?", arrayOf(id))
                db.delete("product_stock", "product_id=?", arrayOf(id))
                db.delete("product", "id=?", arrayOf(id))
            }
            if (list.any { it.stocks != null }) {
                // Eski (v1) sunucu: stok kovanın içinde.
                applyStock(db, b, list.map { SRow(it.id, it.stocks ?: emptyList()) })
            } else if (added) {
                // Yeni gelen ürünün Vega stoku henüz yok: stok parçası elimizdekiyle aynı özetteyse sunucu göndermezdi. Özet
                // unutulur ki (bu cevapta gelmezse) sonraki turda istensin.
                db.delete("master_part", "key=?", arrayOf("q$b"))
            }
        }
        // Ürün kartları geldiyse kovanın pasif listesi de tamdır (alan yoksa o kovada pasif kart yok ya da sunucu eski).
        if (d.products != null) {
            db.delete("passive_card", "bucket=?", arg)
            val ins = db.compileStatement("INSERT INTO passive_card(scan, code, name, bucket) VALUES(?,?,?,?)")
            for (p in d.passives.orEmpty()) for (s in (p.barcodes + p.code).distinct()) if (s.isNotEmpty()) ins.exec(s, p.code, p.name, b)
        }
        d.locations?.let { list ->
            val old = HashMap<String, Double>(list.size * 2)
            db.rawQuery("SELECT depot, product_id, shelf, qty FROM location WHERE bucket=?", arg).use { c ->
                while (c.moveToNext()) old["${c.getInt(0)}|${c.getString(1)}|${c.getString(2)}"] = c.getDouble(3)
            }
            val ins = db.compileStatement("INSERT OR REPLACE INTO location(depot, product_id, shelf, qty, bucket) VALUES(?,?,?,?,?)")
            val seen = HashSet<String>(list.size * 2)
            for (l in list) {
                val k = "${l.depot}|${l.pid}|${l.shelf}"
                seen += k
                val o = old[k]
                if (o == null || !same(o, l.qty)) ins.exec(l.depot, l.pid, l.shelf, l.qty, b)
            }
            for (k in old.keys) if (k !in seen) k.split('|', limit = 3).let { db.delete("location", "depot=? AND product_id=? AND shelf=?", arrayOf(it[0], it[1], it[2])) }
        }
        d.homes?.let { list ->
            val old = HashSet<String>(list.size * 2)
            db.rawQuery("SELECT depot, product_id, shelf FROM home WHERE bucket=?", arg).use { c ->
                while (c.moveToNext()) old += "${c.getInt(0)}|${c.getString(1)}|${c.getString(2)}"
            }
            val ins = db.compileStatement("INSERT OR REPLACE INTO home(depot, product_id, shelf, bucket) VALUES(?,?,?,?)")
            val seen = HashSet<String>(list.size * 2)
            for (h in list) {
                val k = "${h.depot}|${h.pid}|${h.shelf}"
                seen += k
                if (k !in old) ins.exec(h.depot, h.pid, h.shelf, b)
            }
            for (k in old) if (k !in seen) k.split('|', limit = 3).let { db.delete("home", "depot=? AND product_id=? AND shelf=?", arrayOf(it[0], it[1], it[2])) }
        }
    }

    /**
     * Bir kovanın Vega stoku (`q` parçası; v1 sunucuda kovanın içinden): kovadaki ürünlerin depo stokları. Parçada olmayan
     * ürünün stoku 0'dır (satırı silinir). Kovada olmayan ürünün satırı alınmaz (kova henüz gelmediyse stok öksüz kalmasın).
     * Vega'da her satışta bütün kovanın stoku silinip yeniden yazılmaz; yalnız değişen satır yazılır.
     */
    private fun applyStock(db: SQLiteDatabase, b: Int, items: List<SRow>) {
        val arg = arrayOf(b.toString())
        val known = HashSet<String>(4096)
        db.rawQuery("SELECT id FROM product WHERE bucket=?", arg).use { c -> while (c.moveToNext()) known += c.getString(0) }
        val old = HashMap<String, Double>(items.size * 2)
        db.rawQuery("SELECT s.product_id, s.depot, s.qty FROM product_stock s JOIN product p ON p.id=s.product_id WHERE p.bucket=?", arg).use { c ->
            while (c.moveToNext()) old["${c.getString(0)}|${c.getInt(1)}"] = c.getDouble(2)
        }
        val ins = db.compileStatement("INSERT OR REPLACE INTO product_stock(product_id, depot, qty) VALUES(?,?,?)")
        val seen = HashSet<String>(items.size * 2)
        for (item in items) {
            if (item.id !in known) continue
            for ((depot, qty) in item.stocks) {
                val k = "${item.id}|$depot"
                seen += k
                val o = old[k]
                if (o == null || !same(o, qty)) ins.exec(item.id, depot, qty)
            }
        }
        for (k in old.keys) if (k !in seen) db.delete("product_stock", "product_id=? AND depot=?", arrayOf(k.substringBeforeLast('|'), k.substringAfterLast('|')))
    }

    /** Depolar, açık belgeler, sayım oturumları ve kullanıcılar. Çağıran işlemin içinde. */
    private fun applyHead(db: SQLiteDatabase, head: JSONObject) {
        val dd = head.optInt("defaultDepot", 0)
        for (t in listOf("depot", "app_user")) db.delete(t, null, null)
        val depots = head.optJSONArray("depots")
        for (i in 0 until (depots?.length() ?: 0)) {
            val d = depots!!.getJSONObject(i)
            db.insertWithOnConflict("depot", null, ContentValues().apply {
                put("id", d.getInt("id")); put("name", d.optString("name", d.getInt("id").toString()))
            }, SQLiteDatabase.CONFLICT_REPLACE)
        }
        // Belgeler ve satırları (Ortaş'ta "Rafa bekleyen ürünler" binlerce satır) her rafa kaldırmada silinip yeniden yazılmaz:
        // yereldekiyle karşılaştırılır, yalnız değişen satır yazılır.
        val oldReceipts = HashMap<String, String>()
        db.rawQuery("SELECT id, doc_no, supplier, date, depot, depot_name FROM receipt", null).use { c ->
            while (c.moveToNext()) oldReceipts[c.getString(0)] = "${c.getString(1)}\u0001${c.getString(2)}\u0001${c.getString(3)}\u0001${c.getInt(4)}\u0001${c.getString(5)}"
        }
        val oldLines = HashMap<String, String>()
        db.rawQuery("SELECT id, receipt_id, product_id, accepted, shelved FROM receipt_line", null).use { c ->
            while (c.moveToNext()) oldLines[c.getString(0)] = "${c.getString(1)}\u0001${c.getString(2)}\u0001${c.getDouble(3)}\u0001${c.getDouble(4)}"
        }
        val seenReceipts = HashSet<String>()
        val seenLines = HashSet<String>()
        val receipts = head.optJSONArray("receipts")
        for (i in 0 until (receipts?.length() ?: 0)) {
            val r = receipts!!.getJSONObject(i)
            val rid = r.getString("id")
            seenReceipts += rid
            val depot = r.optInt("depot", dd)
            if (oldReceipts[rid] != "${r.getString("docNo")}\u0001${r.optString("supplier", "")}\u0001${r.optString("date", "")}\u0001$depot\u0001${r.optString("depotName", "")}") {
                db.insertWithOnConflict("receipt", null, ContentValues().apply {
                    put("id", rid)
                    put("doc_no", r.getString("docNo"))
                    put("supplier", r.optString("supplier", ""))
                    put("date", r.optString("date", ""))
                    put("depot", depot)
                    put("depot_name", r.optString("depotName", ""))
                }, SQLiteDatabase.CONFLICT_REPLACE)
            }
            val lines = r.optJSONArray("lines")
            for (j in 0 until (lines?.length() ?: 0)) {
                val l = lines!!.getJSONObject(j)
                val lid = l.getString("id")
                seenLines += lid
                val accepted = l.getDouble("accepted")
                val shelved = l.optDouble("shelved", 0.0)
                if (oldLines[lid] != "$rid\u0001${l.getString("productId")}\u0001$accepted\u0001$shelved") {
                    db.insertWithOnConflict("receipt_line", null, ContentValues().apply {
                        put("id", lid)
                        put("receipt_id", rid)
                        put("product_id", l.getString("productId"))
                        put("accepted", accepted)
                        put("shelved", shelved)
                    }, SQLiteDatabase.CONFLICT_REPLACE)
                }
            }
        }
        for (id in oldLines.keys) if (id !in seenLines) db.delete("receipt_line", "id=?", arrayOf(id))
        for (id in oldReceipts.keys) if (id !in seenReceipts) db.delete("receipt", "id=?", arrayOf(id))
        // Sayım oturumları: sunucudan gelenler eklenir/güncellenir, cihazda sürenlerin satırları korunur.
        // `userCounts` (3.3.0+ sunucu): personele verilen sayımlar; eski terminal görmesin diye ayrı alanda gelir.
        val counts = listOf("counts", "userCounts").flatMap { key -> head.optJSONArray(key).let { a -> (0 until (a?.length() ?: 0)).map { a!!.getJSONObject(it) } } }
        val serverIds = mutableSetOf<String>()
        for (c in counts) {
            serverIds += c.getString("id")
            // CLOSED: yönetici kapatmıştı, yeniden açtı.
            val status = (scalar("SELECT status FROM count_session WHERE id=?", c.getString("id")) ?: "OPEN").let { if (it == "CLOSED") "OPEN" else it }
            // Rafsız sayımda cihazın son gönderim anı yereldir; sunucudan gelen kayıt onu silmesin.
            val sentAt = scalar("SELECT sent_at FROM count_session WHERE id=?", c.getString("id"))?.toLongOrNull()
            db.insertWithOnConflict("count_session", null, ContentValues().apply {
                put("id", c.getString("id"))
                put("no", c.getString("no"))
                put("title", c.optString("title", ""))
                put("blind", if (c.optBoolean("blind", true)) 1 else 0)
                put("status", status)
                put("depot", c.optInt("depot", dd))
                val scope = c.optJSONArray("scope")
                put("scope", (0 until (scope?.length() ?: 0)).joinToString(",") { scope!!.getString(it) })
                put("shelfless", if (c.optBoolean("shelfless", false)) 1 else 0)
                val prods = c.optJSONArray("products")
                put("products", (0 until (prods?.length() ?: 0)).joinToString(",") { prods!!.getString(it) })
                put("product_shelves", c.optJSONObject("productShelves")?.toString() ?: "")
                if (sentAt != null) put("sent_at", sentAt) else putNull("sent_at")
                val users = c.optJSONArray("users")
                if (users == null) putNull("users") else put("users", (0 until users.length()).joinToString(",") { users.getString(it) })
            }, SQLiteDatabase.CONFLICT_REPLACE)
        }
        // Sunucuda artık açık olmayan oturumlar (yöneticide kapatılan, iptal edilen, gönderilmiş) cihazdan kalkar.
        // Cihazda başlatılıp henüz gönderilmemiş serbest sayım (LOCAL-) sunucuda yoktur; o kalır.
        // `closedCounts` (3.4.0+ sunucu): terminal çevrimdışıyken yönetici sayımı kapattıysa cihazda sayılanlar silinmez, sayım CLOSED
        // olarak kalır ve gönderilebilir. Rafsızda gönderilmiş satırlar da kalır: sayım yeniden açılırsa sonraki gönderim öncekinin
        // yerine geçer, ikisini de içermelidir. İptal edilen sayım bu listede yoktur, silinir.
        val closed = head.optJSONArray("closedCounts").let { a -> (0 until (a?.length() ?: 0)).map { a!!.getString(it) }.toSet() }
        val hasWork = query("SELECT session_id FROM count_line UNION SELECT session_id FROM count_shelf") { it.getString(0) }.toSet()
        query("SELECT id, status FROM count_session") { it.getString(0) to it.getString(1) }
            .filter { (id, status) -> id !in serverIds && (!id.startsWith("LOCAL-") || status == "SUBMITTED") }
            .filter { (id, status) ->
                val keep = id in closed && id in hasWork && status != "SUBMITTED"
                if (keep) db.execSQL("UPDATE count_session SET status='CLOSED' WHERE id=?", arrayOf<Any>(id))
                !keep
            }
            .forEach { (id, _) ->
                for (t in listOf("count_line", "count_shelf", "count_shelf_open", "count_shelf_snap")) db.delete(t, "session_id=?", arrayOf(id))
                db.delete("count_session", "id=?", arrayOf(id))
            }
        val users = head.optJSONArray("users")
        for (i in 0 until (users?.length() ?: 0)) {
            val u = users!!.getJSONObject(i)
            db.insert("app_user", null, ContentValues().apply {
                put("username", u.getString("username").lowercase())
                put("name", u.optString("name", u.getString("username")))
                put("pin_hash", u.getString("pinHash"))
                put("salt", u.getString("salt"))
                // Sunucu null gönderirse (ya da alan hiç yoksa: eski sunucu) kullanıcı sınırsızdır.
                val perms = u.optJSONArray("perms")
                if (perms != null) put("perms", (0 until perms.length()).joinToString(",") { perms.getString(it) }) else putNull("perms")
                val depots = u.optJSONArray("depots")
                if (depots != null) put("depots", (0 until depots.length()).joinToString(",") { depots.getInt(it).toString() }) else putNull("depots")
                val shelves = u.optJSONArray("shelves")
                if (shelves != null && shelves.length() > 0) put("shelves", (0 until shelves.length()).joinToString(",") { shelves.getString(it) }) else putNull("shelves")
            })
        }
    }

    private fun SQLiteStatement.exec(vararg args: Any) {
        clearBindings()
        args.forEachIndexed { i, v ->
            when (v) {
                is Int -> bindLong(i + 1, v.toLong())
                is Double -> bindDouble(i + 1, v)
                else -> bindString(i + 1, v.toString())
            }
        }
        executeInsert()
    }

    /** Dizideki nesneleri birer birer okur; dizinin tamamı belleğe alınmaz. */
    private inline fun JsonReader.eachObject(f: (JSONObject) -> Unit) {
        if (peek() == JsonToken.NULL) return nextNull()
        beginArray()
        while (hasNext()) {
            val o = readValue()
            if (o is JSONObject) f(o)
        }
        endArray()
    }

    private fun JsonReader.readValue(): Any = when (peek()) {
        JsonToken.BEGIN_OBJECT -> JSONObject().also { o ->
            beginObject()
            while (hasNext()) o.put(nextName(), readValue())
            endObject()
        }
        JsonToken.BEGIN_ARRAY -> JSONArray().also { a ->
            beginArray()
            while (hasNext()) a.put(readValue())
            endArray()
        }
        JsonToken.NUMBER -> nextString().let { it.toLongOrNull() ?: it.toDouble() }
        JsonToken.BOOLEAN -> nextBoolean()
        JsonToken.NULL -> JSONObject.NULL.also { nextNull() }
        else -> nextString()
    }

    fun isEmpty(): Boolean = (scalar("SELECT COUNT(*) FROM product")?.toIntOrNull() ?: 0) == 0

    // ---- Depolar -------------------------------------------------------------------------

    fun depots(): List<Depot> = query("SELECT id, name FROM depot ORDER BY name") { Depot(it.getInt(0), it.getString(1)) }

    fun depotName(id: Int): String = scalar("SELECT name FROM depot WHERE id=?", id.toString()) ?: if (id == 0) "" else id.toString()

    // ---- Okuma ---------------------------------------------------------------------------

    /** Vega stoku çalışılan depodaki (ya da verilen depodaki) miktardır. */
    private fun productCols(d: Int = depot) =
        "p.id, p.code, p.name, p.unit, IFNULL((SELECT s.qty FROM product_stock s WHERE s.product_id=p.id AND s.depot=$d), 0), (SELECT b.code FROM barcode b WHERE b.product_id=p.id LIMIT 1), p.passive"

    private fun Cursor.product(o: Int = 0) = Product(
        id = getString(o), code = getString(o + 1), name = getString(o + 2), unit = getString(o + 3),
        vegaStock = getDouble(o + 4), barcode = getString(o + 5), passive = getInt(o + 6) == 1,
    )

    fun productById(id: String, d: Int = depot): Product? =
        query("SELECT ${productCols(d)} FROM product p WHERE p.id=?", id) { it.product() }.firstOrNull()

    /** B5: ürün kodunda boşluk, tire ve nokta yok sayılır ("13 38 372" = "1338372"). Ana veriyle kapatılabilir. */
    @Volatile var looseCode: Boolean = true

    /** Barkod, ürün kodu ya da ürün kimliğiyle arar. */
    fun findProduct(scan: String): Product? {
        val s = scan.trim()
        return query("SELECT ${productCols()} FROM barcode b JOIN product p ON p.id=b.product_id WHERE b.code=?", s) { it.product() }.firstOrNull()
            ?: query("SELECT ${productCols()} FROM product p WHERE p.code=? COLLATE NOCASE", s) { it.product() }.firstOrNull()
            ?: if (looseCode) findProductLoose(s) else null
    }

    /** Okutulan kod Vega'da pasif, terminale ürün olarak gelmeyen bir kartınsa kodu ve adı. */
    fun findPassive(scan: String): Pair<String, String>? =
        query("SELECT code, name FROM passive_card WHERE scan=? LIMIT 1", scan.trim()) { it.getString(0) to it.getString(1) }.firstOrNull()

    /**
     * Tam eşleşme yoksa ayraçsız karşılaştırma. Barkod tablosunda ayraçsız hali indeksle denenir; ürün kodu için
     * `product.search` içindeki boşluksuz kod LIKE ile süzülür, kod ayraçsız haliyle birebir eşit olmalı. Birden çok
     * ürün eşleşirse hiçbiri seçilmez (yanlış ürüne yazmaktansa bulunamadı).
     */
    private fun findProductLoose(s: String): Product? {
        val raw = s.filter { it != ' ' && it != '-' && it != '.' && it != '/' }
        if (raw.length < 3) return null
        if (raw != s) query("SELECT ${productCols()} FROM barcode b JOIN product p ON p.id=b.product_id WHERE b.code=?", raw) { it.product() }
            .singleOrNull()?.let { return it }
        val key = Fuzzy.norm(s).replace(" ", "")
        if (key.length < 3) return null
        val hits = query("SELECT ${productCols()} FROM product p WHERE p.search LIKE ? LIMIT 20", "%$key%") { it.product() }
            .filter { Fuzzy.norm(it.code).replace(" ", "") == key }
        return hits.singleOrNull()
    }

    /**
     * Ad ya da kodla, yazım hatasına dayanıklı arama. En iyi [limit] sonuç. Ürün listesi belleğe alınmaz (130 bin ürün
     * düşük belleli terminalde taşıyordu): 1) her kelimeyi içeren kartlar SQL'de bulunur, 2) az sonuç varsa yazım
     * hatası için kelimelerin ilk iki harfiyle başlayan sözcükleri olan kartlar (en çok 4000) puanlanır.
     * [cancelled] true olursa arama bırakılır (kullanıcı yazmaya devam etti).
     */
    fun searchProducts(q: String, limit: Int = 40, cancelled: () -> Boolean = { false }): List<Product> {
        val tokens = Fuzzy.tokens(q)
        if (tokens.isEmpty()) return emptyList()
        val t0 = System.currentTimeMillis()
        val compact = tokens.joinToString("")
        val scored = HashMap<String, Pair<Fuzzy.Entry, Double>>()
        fun consider(rows: List<Fuzzy.Entry>) {
            for (e in rows) {
                val sc = Fuzzy.score(tokens, compact, e)
                if (sc > 0) scored[e.id] = e to sc
            }
        }
        val entry = { c: Cursor -> Fuzzy.Entry(c.getString(0), c.getString(1), c.getString(2)) }
        consider(
            query(
                "SELECT id, code, name FROM product WHERE " + tokens.joinToString(" AND ") { "search LIKE ?" } + " LIMIT 3000",
                *tokens.map { "%$it%" }.toTypedArray(), map = entry,
            ),
        )
        if (cancelled()) return emptyList()
        if (scored.size < limit) {
            val pre = tokens.filter { it.length >= 3 }.map { it.take(2) }.distinct()
            if (pre.isNotEmpty()) {
                consider(
                    query(
                        "SELECT id, code, name FROM product WHERE " + pre.joinToString(" OR ") { "search LIKE ? OR search LIKE ?" } + " LIMIT 4000",
                        *pre.flatMap { listOf("$it%", "% $it%") }.toTypedArray(), map = entry,
                    ),
                )
                if (cancelled()) return emptyList()
            }
        }
        val sonuc = scored.values
            .sortedWith(compareByDescending<Pair<Fuzzy.Entry, Double>> { it.second }.thenBy { it.first.nName })
            .take(limit)
            .mapNotNull { productById(it.first.id) }
        val ms = System.currentTimeMillis() - t0
        android.util.Log.d("arama", "\"$q\" → ${sonuc.size} sonuç, ${scored.size} aday, $ms ms")
        // Yavaş arama uzaktan raporda görünsün (düşük donanımlı terminallerde ölçmek için).
        if (ms > 400) tr.arcteknik.depo.diag.Diag.crumb("arama yavaş: $ms ms (${scored.size} aday)")
        return sonuc
    }

    /**
     * Kodun ilk parçası (KUTU-3-12 → KUTU) herhangi bir depoda tanımlı bir rafın başı mı? Evetse kod yeni bir raf olabilir
     * ("Raf eklensin mi?" sorulur), ürün adı sayılmaz. Raf kodu yalnız A-Z, 0-9 ve "-./ " içerir, LIKE joker karakteri taşımaz.
     */
    fun shelfPrefixKnown(code: String): Boolean {
        val first = code.trim().uppercase().split('-', '.', '/', ' ').firstOrNull().orEmpty()
        if (first.isEmpty() || !first.all { it.isLetterOrDigit() }) return false
        return scalar("SELECT 1 FROM shelf WHERE code LIKE ? LIMIT 1", "$first%") != null
    }

    /**
     * Metindeki her kelimeyi içeren en az bir ürün var mı (ad ya da kod; yazım hatası aranmaz, ilk bulunanda durur).
     * Raf alanına elle yazılan "dayco" gibi bir ad, raf kodu sanılıp "Raf eklensin mi?" diye sorulmasın diye kullanılır.
     */
    fun productTextMatches(q: String): Boolean {
        val tokens = Fuzzy.tokens(q)
        if (tokens.isEmpty()) return false
        return scalar(
            "SELECT 1 FROM product WHERE " + tokens.joinToString(" AND ") { "search LIKE ?" } + " LIMIT 1",
            *tokens.map { "%$it%" }.toTypedArray(),
        ) != null
    }

    /**
     * Oturumdaki kullanıcının raf sınırı (raf önekleri); boşsa tüm raflar. Giriş ve yetki yenilemesinde AppVm ayarlar.
     * Sınır dışı raf bu sınıfın raf sorgularında görünmez: terminal onu hiç bilmiyormuş gibi davranır (sunucu da işlemi reddeder).
     */
    @Volatile var shelfScope: List<String> = emptyList()

    fun shelfAllowed(code: String): Boolean = shelfScope.isEmpty() || Kapsam.icinde(code.trim().uppercase(), shelfScope)

    /**
     * Özel raflar (sunucunun `specialShelves`'i; Ortaş: "SIPARIS SATIS"): fiziksel raf değil, yalnız Rafa Kaldır'da okutulur.
     * Rafta stok tutulmaz, ürüne adres verilmez, raf sınırı (shelfScope) uygulanmaz.
     */
    @Volatile var specialShelves: Set<String> = emptySet()

    fun isSpecialShelf(code: String): Boolean = specialShelves.isNotEmpty() && code.trim().uppercase() in specialShelves

    /** Tek rafa düşürülecek bir ürünün rafları: [address] ürünün raf adresi mi (değilse yalnız rafta stoğu var). */
    data class SingleShelfRow(val shelf: String, val qty: Double, val address: Boolean)

    private class SingleShelfList(val depot: Int, val exclude: List<String>, val products: Set<String>)

    @Volatile private var singleShelf: SingleShelfList? = null

    /** Bu cihazda "tekilleştirilemiyor" denen ürünler (Prefs.tekRafAtlanan): sunucu başlıktan düşürene dek uyarı vermez. */
    @Volatile var singleShelfSkipped: Set<String> = emptySet()

    /** Sunucunun `tekRaf` bölümü (`{depot, exclude, products}`); boş metin ya da bozuk JSON listeyi kapatır. */
    fun setSingleShelf(json: String) {
        singleShelf = runCatching {
            if (json.isBlank()) return@runCatching null
            val o = org.json.JSONObject(json)
            val ex = o.optJSONArray("exclude")
            val pr = o.optJSONArray("products")
            SingleShelfList(
                o.optInt("depot", 0),
                (0 until (ex?.length() ?: 0)).map { ex!!.getString(it).trim().uppercase() }.filter { it.isNotEmpty() },
                (0 until (pr?.length() ?: 0)).map { pr!!.getString(it) }.toSet(),
            )
        }.getOrNull()
    }

    /**
     * Ürün "tek rafa düşürülecek" listesinde ve çalışılan depoda hâlâ birden fazla raf adresi varsa rafları (adresli olanlar,
     * ardından adressiz stoklu raflar) adetleriyle verir; yoksa null. Adres sayısı yerel veriden hesaplanır: çalışan adresi
     * silip eşitleme gelmeden uyarı da susar. Hariç önekli raflar (Toybelen'in TK rafları) sayılmaz.
     */
    fun singleShelfRows(productId: String, d: Int = depot): List<SingleShelfRow>? {
        val s = singleShelf ?: return null
        if (s.depot != d || productId !in s.products || productId in singleShelfSkipped) return null
        val homes = singleShelfHomes(s, listOf(productId), d)[productId] ?: return null
        return singleShelfRowsOf(homes, singleShelfStock(s, listOf(productId), d)[productId].orEmpty())
    }

    /** Hariç önekli (Toybelen'in TK) raflar sayılmaz. */
    private fun singleShelfCounted(s: SingleShelfList): (String) -> Boolean {
        val prefixes = s.exclude.map { "-$it" }
        return { shelf -> prefixes.isEmpty() || Kapsam.icinde(shelf.uppercase(), prefixes) }
    }

    /**
     * Verilen ürünlerin sayılan raf adresleri, yalnız 2 ve daha fazla adresi olanlar. Sorgu yalnız listedeki kimlikleri birincil
     * anahtarla okur (400'lük parçalar): depodaki bütün adres tablosunu taramaz. 2.6.1'de ana ekran bütün `home` tablosunu
     * her "değişti" bildiriminde ana iş parçacığında tarıyordu; terminaller kasıyordu.
     */
    private fun singleShelfHomes(s: SingleShelfList, ids: Collection<String>, d: Int): Map<String, List<String>> {
        val counted = singleShelfCounted(s)
        val out = HashMap<String, MutableList<String>>()
        ids.chunked(400).forEach { part ->
            val marks = part.joinToString(",") { "?" }
            query("SELECT product_id, shelf FROM home WHERE depot=? AND product_id IN ($marks)", d.toString(), *part.toTypedArray()) {
                it.getString(0) to it.getString(1)
            }.forEach { (p, sh) -> if (shelfAllowed(sh) && counted(sh)) out.getOrPut(p) { ArrayList() } += sh }
        }
        return out.filterValues { it.size >= 2 }
    }

    /** Verilen ürünlerin bu depodaki stoklu rafları (sayılan raflar): ürün → raf → miktar. */
    private fun singleShelfStock(s: SingleShelfList, ids: Collection<String>, d: Int): Map<String, Map<String, Double>> {
        val counted = singleShelfCounted(s)
        val out = HashMap<String, MutableMap<String, Double>>()
        ids.chunked(400).forEach { part ->
            val marks = part.joinToString(",") { "?" }
            query("SELECT product_id, shelf, qty FROM location WHERE depot=? AND qty>0 AND product_id IN ($marks)", d.toString(), *part.toTypedArray()) {
                Triple(it.getString(0), it.getString(1), it.getDouble(2))
            }.forEach { (p, sh, q) -> if (shelfAllowed(sh) && counted(sh)) out.getOrPut(p) { HashMap() }[sh] = q }
        }
        return out
    }

    private fun singleShelfRowsOf(homes: List<String>, stock: Map<String, Double>): List<SingleShelfRow> =
        (homes.map { SingleShelfRow(it, stock[it] ?: 0.0, true) } +
            stock.filterKeys { it !in homes }.map { SingleShelfRow(it.key, it.value, false) }).sortedWith(compareBy(Kapsam.order) { it.shelf })

    /** Listedeki ürünlerden çalışılan depoda hâlâ birden fazla (hariç önekler dışında) raf adresi olanların adresleri. */
    private fun singleShelfCandidates(d: Int): Map<String, List<String>> {
        val s = singleShelf ?: return emptyMap()
        val ids = s.products - singleShelfSkipped
        if (s.depot != d || ids.isEmpty()) return emptyMap()
        return singleShelfHomes(s, ids, d)
    }

    /** Son hesaplanan uyarı sayısı: ekran açılırken bant arka plandaki hesap bitene dek bununla çizilir (yanıp sönmesin). */
    @Volatile var singleShelfLastCount: Int = 0
        private set

    /** Ana ekranın ve Rafa Kaldır'ın uyarı sayısı: bugün hâlâ tek rafa düşürülmesi gereken ürün adedi. Arka planda çağrılır. */
    fun singleShelfCount(d: Int = depot): Int = singleShelfCandidates(d).size.also { singleShelfLastCount = it }

    /** "Tek rafa düşürülecek" ekranının listesi: ürün ve rafları; ürün koduna göre sıralı. Toplu sorgularla, arka planda çağrılır. */
    fun singleShelfOverview(d: Int = depot): List<Pair<Product, List<SingleShelfRow>>> {
        val s = singleShelf ?: return emptyList()
        val homes = singleShelfCandidates(d)
        if (homes.isEmpty()) return emptyList()
        val stock = singleShelfStock(s, homes.keys, d)
        val products = HashMap<String, Product>()
        homes.keys.chunked(400).forEach { part ->
            val marks = part.joinToString(",") { "?" }
            query("SELECT ${productCols(d)} FROM product p WHERE p.id IN ($marks)", *part.toTypedArray()) { it.product() }.forEach { products[it.id] = it }
        }
        return homes.mapNotNull { (id, hs) -> products[id]?.let { it to singleShelfRowsOf(hs, stock[id].orEmpty()) } }.sortedBy { it.first.code }
    }

    /** Rafa Kaldır'ın belgeye bağlı olmadığı depolar (sunucunun `freePutAwayDepots`'u; Ortaş: 108 Toybelen). */
    @Volatile var freePutAwayDepots: Set<Int> = emptySet()

    fun isFreePutAway(d: Int): Boolean = d in freePutAwayDepots

    fun shelfExists(code: String, d: Int = depot): Boolean =
        shelfAllowed(code) && scalar("SELECT 1 FROM shelf WHERE depot=? AND code=?", d.toString(), code.trim().uppercase()) != null

    /** Rafa Kaldır için raf geçerli mi: tanımlı raf ya da özel raf. Öteki ekranlar (transfer, sayım) özel rafı bilmez, [shelfExists] kullanır. */
    fun putAwayShelfExists(code: String, d: Int = depot): Boolean = isSpecialShelf(code) || shelfExists(code, d)

    /** Kod herhangi bir depoda tanımlı bir raf mı (raf sınırı içinde)? Ürün beklenen yerde raf okutulunca uyarmak için. Özel raf da raf barkodudur. */
    fun shelfKnown(code: String): Boolean =
        isSpecialShelf(code) || (shelfAllowed(code) && scalar("SELECT 1 FROM shelf WHERE code=? LIMIT 1", code.trim().uppercase()) != null)

    fun locationsOf(productId: String, d: Int = depot): List<Location> {
        val p = productById(productId, d) ?: return emptyList()
        return query("SELECT shelf, qty FROM location WHERE depot=? AND product_id=? AND qty>0 ORDER BY qty DESC", d.toString(), productId) {
            Location(p, it.getString(0), it.getDouble(1))
        }.filter { shelfAllowed(it.shelf) }
    }

    /** Ürünün zimmetli rafları (Excel, Vega kartı, yönetici); rafta hiç yokken rafa kaldırmada ilki önerilir. */
    fun homeShelves(productId: String, d: Int = depot): List<String> =
        query("SELECT shelf FROM home WHERE depot=? AND product_id=? ORDER BY shelf", d.toString(), productId) { it.getString(0) }.filter { shelfAllowed(it) }

    fun homeShelf(productId: String, d: Int = depot): String? = homeShelves(productId, d).firstOrNull()

    /**
     * Rafa kaldırırken gösterilecek seçenekler: ürünün bu depoda durduğu raflar, asıl rafları, ardından başka depoda
     * durduğu raflardan bu depoda da tanımlı olanlar. Aynı raf bir kez, en bilgilisiyle gelir.
     */
    fun shelfOptions(productId: String, d: Int = depot): List<ShelfOption> {
        val out = LinkedHashMap<String, ShelfOption>()
        query("SELECT shelf, qty FROM location WHERE depot=? AND product_id=? AND qty>0 ORDER BY qty DESC", d.toString(), productId) {
            ShelfOption(it.getString(0), 0, it.getDouble(1))
        }.forEach { out.putIfAbsent(it.shelf, it) }
        homeShelves(productId, d).forEach { out.putIfAbsent(it, ShelfOption(it, 1)) }
        // Yalnız bu depo. Başka depodaki adres/stok gösterilmez (2.2.0): B2B listesi her depoya kopyalandığı için Toybelen'de silinen
        // TK2-L15 "MERKEZ deposunda adresi" diye görünmeye devam ediyordu; o depodaki kayıt burada iş görmez, yalnız şaşırtır.
        return out.values.filter { shelfAllowed(it.shelf) }
    }

    /** Yazılan metne uyan, bu depoda tanımlı raflar; önce önek, sonra içinde geçenler. */
    fun searchShelves(text: String, d: Int = depot, limit: Int = 8, includeSpecial: Boolean = false): List<String> {
        val q = text.trim().uppercase().replace("%", "").replace("_", "")
        if (q.isEmpty()) return emptyList()
        val found = query(
            "SELECT code FROM shelf WHERE depot=? AND code LIKE ? ORDER BY (code LIKE ?) DESC, code LIMIT ?",
            d.toString(), "%$q%", "$q%", (if (shelfScope.isEmpty()) limit else 500).toString(),
        ) { it.getString(0) }.filter { shelfAllowed(it) }.take(limit)
        // Özel raflar yalnız isteyen ekranda (Rafa Kaldır) listelenir; yazılan metne uyuyorsa başa gelir.
        if (!includeSpecial) return found
        return (specialShelves.filter { q in it }.sorted() + found).distinct().take(limit)
    }

    /** Raftakiler + rafa zimmetli olup rafta olmayanlar (qty 0, sayılmayı bekliyor). */
    fun shelfContents(shelf: String, d: Int = depot): List<Location> {
        val s = shelf.uppercase()
        if (!shelfAllowed(s)) return emptyList()
        // INDEXED BY şart: SQLite burada birincil anahtarın dizinini (depot, product_id, shelf) seçip deponun bütün zimmetini tarıyordu;
        // raf başına ~80 ms, 130 raflık sayım gönderilirken ekran 10 sn donuyordu (ANY-02, 2026-12-28).
        val homed = query("SELECT product_id FROM home INDEXED BY ix_home_shelf WHERE depot=? AND shelf=?", d.toString(), s) { it.getString(0) }.toSet()
        val here = query("SELECT ${productCols(d)}, l.shelf, l.qty FROM location l JOIN product p ON p.id=l.product_id WHERE l.depot=? AND l.shelf=? AND l.qty>0 ORDER BY p.name", d.toString(), s) {
            val p = it.product()
            Location(p, it.getString(7), it.getDouble(8), p.id in homed)
        }
        val present = here.map { it.product.id }.toSet()
        val expected = query("SELECT ${productCols(d)} FROM home h INDEXED BY ix_home_shelf JOIN product p ON p.id=h.product_id WHERE h.depot=? AND h.shelf=? ORDER BY p.name", d.toString(), s) { it.product() }
            .filter { it.id !in present }
            .map { Location(it, s, 0.0, true) }
        return here + expected
    }

    fun qtyAt(productId: String, shelf: String, d: Int = depot): Double =
        scalar("SELECT qty FROM location WHERE depot=? AND product_id=? AND shelf=?", d.toString(), productId, shelf.uppercase())?.toDoubleOrNull() ?: 0.0

    /** Vega'da kabul edilmiş ama henüz rafa kaldırılmamış miktar (çalışılan depoda); Vega stoku bunu içerir. */
    fun pendingPutAway(productId: String, d: Int = depot): Double =
        scalar(
            "SELECT SUM(MAX(l.accepted-l.shelved, 0)) FROM receipt_line l JOIN receipt r ON r.id=l.receipt_id WHERE l.product_id=? AND r.depot=?",
            productId, d.toString(),
        )?.toDoubleOrNull() ?: 0.0

    /** Ürünün depodaki raflarında toplam. */
    fun shelvedTotal(productId: String, d: Int = depot): Double =
        scalar("SELECT SUM(qty) FROM location WHERE depot=? AND product_id=? AND qty>0", d.toString(), productId)?.toDoubleOrNull() ?: 0.0

    /**
     * Belgesiz miktar: depodaki Vega stoku − raflardaki − açık belgede bekleyen. Belgeye girmeyen stok (seçili olmayan
     * belge türü, devir, başlangıçtan eski giriş) budur; ürün okutularak belgesiz rafa kaldırılır. Eksi olmaz.
     */
    /**
     * Sevk bekleyen ("depo|ürün" → miktar): siparişe toplanmış, raftan düşmüş ama Vega'da faturası/çıkış fişi henüz kesilmemiş mal.
     * Vega stokunda durduğundan çıkarılmazsa Rafa Kaldır onu "belgesiz stok" sanıp yeniden rafa kaldırtır. Repo doldurur.
     */
    @Volatile var awaitingShipment: Map<String, Double> = emptyMap()

    fun unshelved(productId: String, d: Int = depot): Double {
        val p = productById(productId, d) ?: return 0.0
        val x = p.vegaStock - shelvedTotal(productId, d) - pendingPutAway(productId, d) - (awaitingShipment["$d|$productId"] ?: 0.0)
        return if (x > 1e-6) Math.round(x * 10000) / 10000.0 else 0.0
    }

    /** Ürünün depodaki açık belge satırları, en eski belge önce (ürün okutarak rafa kaldırmada miktar bunlardan düşer). */
    fun openLinesOf(productId: String, d: Int = depot): List<ReceiptLine> =
        // Tarih "gg.aa.yyyy" metni; yıl-ay-gün sırasına çevrilip sıralanır.
        query(
            "SELECT l.id, l.receipt_id, ${productCols(d)}, l.accepted, l.shelved FROM receipt_line l JOIN receipt r ON r.id=l.receipt_id " +
                "JOIN product p ON p.id=l.product_id WHERE l.product_id=? AND r.depot=? AND l.shelved < l.accepted " +
                "ORDER BY substr(r.date,7,4)||substr(r.date,4,2)||substr(r.date,1,2), r.doc_no, l.id",
            productId, d.toString(),
        ) { ReceiptLine(it.getString(0), it.getString(1), it.product(2), it.getDouble(9), it.getDouble(10)) }

    /** Başka depolarda açık belgesi olan miktar (ürün okutulunca "o depoyu seçin" uyarısı için). */
    fun pendingElsewhere(productId: String, d: Int = depot): List<Pair<String, Double>> =
        query(
            "SELECT r.depot_name, SUM(MAX(l.accepted-l.shelved, 0)) FROM receipt_line l JOIN receipt r ON r.id=l.receipt_id " +
                "WHERE l.product_id=? AND r.depot<>? GROUP BY r.depot HAVING SUM(MAX(l.accepted-l.shelved, 0)) > 0",
            productId, d.toString(),
        ) { it.getString(0) to it.getDouble(1) }

    /** Bütün depoların belgeleri; çalışılan deponunkiler önce. */
    fun receipts(open: Boolean): List<Receipt> = receiptRows("").filter { (it.doneLines < it.lineCount) == open }

    private fun receiptRows(where: String, vararg args: String): List<Receipt> = query(
        "SELECT r.id, r.doc_no, r.supplier, r.date, COUNT(l.id), SUM(CASE WHEN l.shelved>=l.accepted THEN 1 ELSE 0 END), r.depot, r.depot_name " +
            "FROM receipt r LEFT JOIN receipt_line l ON l.receipt_id=r.id $where GROUP BY r.id ORDER BY (r.depot<>$depot), r.date DESC, r.doc_no DESC",
        *args,
    ) { Receipt(it.getString(0), it.getString(1), it.getString(2), it.getString(3), it.getInt(4), it.getInt(5), it.getInt(6), it.getString(7)) }

    /** Tek belge; açık ya da kapalı (eskiden bütün belgeler iki kez gruplanıyordu). */
    fun receipt(id: String): Receipt? = receiptRows("WHERE r.id=?", id).firstOrNull()

    /** Belge satırları; Vega stoku belgenin deposundaki. */
    fun receiptLines(receiptId: String): List<ReceiptLine> {
        val d = scalar("SELECT depot FROM receipt WHERE id=?", receiptId)?.toIntOrNull() ?: depot
        return query("SELECT l.id, l.receipt_id, ${productCols(d)}, l.accepted, l.shelved FROM receipt_line l JOIN product p ON p.id=l.product_id WHERE l.receipt_id=? ORDER BY (l.shelved>=l.accepted), p.name", receiptId) {
            ReceiptLine(it.getString(0), it.getString(1), it.product(2), it.getDouble(9), it.getDouble(10))
        }
    }

    /**
     * Çalışılan depodaki açık sayımlar (Raf Düzenle oturumları sayım değildir, listede görünmez) ve yöneticinin kapattığı ama bu
     * cihazda gönderilmemiş sayılanı olan sayımlar (CLOSED).
     */
    fun countSessions(): List<CountSession> =
        query("SELECT id, no, title, blind, status, depot, scope, shelfless, sent_at, products, users, product_shelves FROM count_session s WHERE (status='OPEN' OR (status='CLOSED' AND (sent_at IS NULL OR EXISTS(SELECT 1 FROM count_line l WHERE l.session_id=s.id AND l.last_at>s.sent_at)))) AND depot=? AND id NOT LIKE '$ARRANGE_PREFIX%' ORDER BY no DESC", depot.toString()) { it.countSession() }

    /** Çalışılan depoda yarım kalmış (henüz gönderilmemiş) Raf Düzenle oturumu; yoksa null. */
    fun openArrange(): CountSession? =
        query("SELECT id, no, title, blind, status, depot, scope, shelfless, sent_at, products, users, product_shelves FROM count_session WHERE status='OPEN' AND depot=? AND id LIKE '$ARRANGE_PREFIX%' ORDER BY rowid DESC LIMIT 1", depot.toString()) { it.countSession() }.firstOrNull()

    fun countSession(id: String): CountSession? =
        query("SELECT id, no, title, blind, status, depot, scope, shelfless, sent_at, products, users, product_shelves FROM count_session WHERE id=?", id) { it.countSession() }.firstOrNull()

    private fun Cursor.countSession() = CountSession(
        getString(0), getString(1), getString(2), getInt(3) == 1, getString(4), getInt(5),
        getString(6).split(',').filter { it.isNotBlank() },
        getInt(7) == 1,
        if (isNull(8)) null else getLong(8),
        getString(9).split(',').filter { it.isNotBlank() }.toSet(),
        if (isNull(10)) null else getString(10).split(',').filter { it.isNotBlank() }.toSet(),
        getString(11),
    )

    /** Depoda sayımın kapsamına uyan tanımlı raflar. */
    fun scopeShelves(session: CountSession): List<String> =
        if (session.scope.isEmpty()) emptyList()
        else query("SELECT code FROM shelf WHERE depot=? ORDER BY code", session.depot.toString()) { it.getString(0) }.filter { Kapsam.icinde(it, session.scope) && shelfAllowed(it) }.sortedWith(Kapsam.order)

    fun countLines(sessionId: String, shelf: String? = null): List<CountLine> {
        val where = if (shelf == null) "c.session_id=?" else "c.session_id=? AND c.shelf=?"
        val args = if (shelf == null) arrayOf(sessionId) else arrayOf(sessionId, shelf)
        return query("SELECT c.shelf, ${productCols()}, c.qty FROM count_line c JOIN product p ON p.id=c.product_id WHERE $where ORDER BY c.shelf, p.name", *args) {
            CountLine(it.getString(0), it.product(1), it.getDouble(8))
        }
    }

    /** Satırın ("raf|ürün") son okutulduğu an; anı olmayan (yükseltmeden önce okutulmuş) satır yoktur. */
    fun countLineTimes(sessionId: String): Map<String, Long> =
        query("SELECT shelf, product_id, last_at FROM count_line WHERE session_id=? AND last_at IS NOT NULL", sessionId) {
            (it.getString(0) + "|" + it.getString(1)) to it.getLong(2)
        }.toMap()

    /** Satırın ("raf|ürün") açıldığı (ilk okutulduğu) an; rafsız sayım listesi bununla sıralanır, +/- satırı yerinden oynatmaz. */
    fun countLineFirstTimes(sessionId: String): Map<String, Long> =
        query("SELECT shelf, product_id, first_at FROM count_line WHERE session_id=? AND first_at IS NOT NULL", sessionId) {
            (it.getString(0) + "|" + it.getString(1)) to it.getLong(2)
        }.toMap()

    /**
     * Rafların sayım zamanı: başlangıç = raf açılışı (yoksa en erken okutma), bitiş = en geç okutma. Anı hiç olmayan raf listede
     * yoktur (sunucu o rafı eskisi gibi okutulana eşitler).
     */
    fun countShelfTimes(sessionId: String): List<Triple<String, Long, Long>> {
        val opened = query("SELECT shelf, at FROM count_shelf_open WHERE session_id=?", sessionId) { it.getString(0) to it.getLong(1) }.toMap()
        val lines = query("SELECT shelf, MIN(first_at), MAX(last_at) FROM count_line WHERE session_id=? AND last_at IS NOT NULL GROUP BY shelf", sessionId) {
            Triple(it.getString(0), it.getLong(1), it.getLong(2))
        }.associateBy { it.first }
        return countedShelves(sessionId).mapNotNull { s ->
            val o = opened[s]
            val l = lines[s]
            when {
                o != null && l != null -> Triple(s, minOf(o, l.second), maxOf(o, l.third))
                o != null -> Triple(s, o, o)
                l != null -> l
                else -> null
            }
        }
    }

    fun countedShelves(sessionId: String): List<String> =
        query("SELECT shelf FROM count_line WHERE session_id=? UNION SELECT shelf FROM count_shelf WHERE session_id=? ORDER BY 1", sessionId, sessionId) { it.getString(0) }

    /** Bekleyen (gönderilmemiş) bir türdeki işlemlerin yükü; her eşitlemede okunur, bütün op tablosunu taramasın. */
    fun pendingPayloads(type: String): List<String> =
        query("SELECT payload FROM op WHERE type=? AND status=?", type, OpStatus.PENDING) { it.getString(0) }

    fun ops(): List<Op> =
        query("SELECT id, type, payload, summary, created_at, status, error FROM op ORDER BY created_at") {
            Op(it.getString(0), it.getString(1), it.getString(2), it.getString(3), it.getLong(4), it.getString(5), it.getString(6))
        }

    fun pendingOpCount(): Int = scalar("SELECT COUNT(*) FROM op")?.toIntOrNull() ?: 0

    /** Gönderilmeyi bekleyen (hata almamış) işlem sayısı. */
    fun pendingCount(): Int = scalar("SELECT COUNT(*) FROM op WHERE status=?", OpStatus.PENDING)?.toIntOrNull() ?: 0

    fun movements(productId: String, limit: Int = 5): List<Movement> =
        query("SELECT ts, text, qty FROM movement WHERE product_id=? ORDER BY ts DESC LIMIT $limit", productId) {
            Movement(it.getLong(0), it.getString(1), it.getDouble(2))
        }

    fun user(username: String): User? =
        query("SELECT username, name, pin_hash, salt, perms, depots, shelves FROM app_user WHERE username=?", username.trim().lowercase()) {
            User(
                it.getString(0), it.getString(1), it.getString(2), it.getString(3),
                perms = if (it.isNull(4)) null else it.getString(4).split(',').filter { s -> s.isNotBlank() }.toSet(),
                depots = if (it.isNull(5)) null else it.getString(5).split(',').mapNotNull { s -> s.trim().toIntOrNull() }.toSet(),
                shelves = if (it.isNull(6)) null else it.getString(6).split(',').map { s -> s.trim() }.filter { s -> s.isNotBlank() }.takeIf { l -> l.isNotEmpty() },
            )
        }.firstOrNull()

    // ---- Yazma (Repo üzerinden, işlem kuyruğuyla birlikte) -------------------------------

    // Android 8'deki SQLite 3.18 "ON CONFLICT DO UPDATE" (3.24+) bilmiyor; oku-yaz yapılır.
    fun addQty(db: SQLiteDatabase, d: Int, productId: String, shelf: String, delta: Double) {
        setQty(db, d, productId, shelf, qtyAt(productId, shelf, d) + delta)
    }

    fun setQty(db: SQLiteDatabase, d: Int, productId: String, shelf: String, qty: Double) {
        if (qty <= 0) {
            db.delete("location", "depot=? AND product_id=? AND shelf=?", arrayOf(d.toString(), productId, shelf))
        } else {
            db.insertWithOnConflict("location", null, ContentValues().apply {
                put("depot", d); put("product_id", productId); put("shelf", shelf); put("qty", qty); put("bucket", Buckets.of(productId))
            }, SQLiteDatabase.CONFLICT_REPLACE)
        }
    }

    fun removeHome(db: SQLiteDatabase, d: Int, productId: String, shelf: String) {
        db.delete("home", "depot=? AND product_id=? AND shelf=?", arrayOf(d.toString(), productId, shelf))
    }

    fun ensureShelf(db: SQLiteDatabase, d: Int, shelf: String) {
        // Özel raf fiziksel raf değildir; yerel raf tablosuna girmez (sayım/transfer listelerinde görünmesin).
        if (isSpecialShelf(shelf)) return
        db.insertWithOnConflict("shelf", null, ContentValues().apply {
            put("depot", d); put("code", shelf); put("zone", shelf.substringBefore('-'))
        }, SQLiteDatabase.CONFLICT_IGNORE)
    }

    fun addMovement(db: SQLiteDatabase, productId: String, text: String, qty: Double) {
        db.insert("movement", null, ContentValues().apply {
            put("ts", System.currentTimeMillis()); put("product_id", productId); put("text", text); put("qty", qty)
        })
    }

    fun insertOp(db: SQLiteDatabase, op: Op) {
        db.insert("op", null, ContentValues().apply {
            put("id", op.id); put("type", op.type); put("payload", op.payload); put("summary", op.summary)
            put("created_at", op.createdAt); put("status", op.status); put("error", op.error)
        })
    }

    fun deleteOp(id: String) {
        writableDatabase.delete("op", "id=?", arrayOf(id))
    }

    fun markOpError(id: String, error: String) {
        writableDatabase.update("op", ContentValues().apply { put("status", OpStatus.ERROR); put("error", error) }, "id=?", arrayOf(id))
    }

    fun resetOpErrors() {
        writableDatabase.update("op", ContentValues().apply { put("status", OpStatus.PENDING); putNull("error") }, "status=?", arrayOf(OpStatus.ERROR))
    }

    fun clearAll() {
        val db = writableDatabase
        for (t in listOf("product", "product_stock", "barcode", "depot", "shelf", "location", "home", "receipt", "receipt_line", "count_session", "count_line", "count_shelf", "count_shelf_open", "count_shelf_snap", "op", "movement", "app_user", "master_part", "doc_draft")) {
            db.delete(t, null, null)
        }
    }

    // ---- Yarım bırakılan belgeler --------------------------------------------------------

    /**
     * Yarım bırakılan belgenin taslağını yazar (belge başına bir satır). Aynı içerik tekrar yazılmaz; [user] boşsa
     * (çıkış yapılmış) önceki çalışanın adı korunur.
     */
    fun saveDraft(kind: String, docId: String, payload: String, user: String) {
        val old = loadDraft(kind, docId)
        if (old != null && old.payload == payload) return
        writableDatabase.execSQL(
            "INSERT OR REPLACE INTO doc_draft(kind, doc_id, payload, user_name, updated_at) VALUES(?,?,?,?,?)",
            arrayOf<Any>(kind, docId, payload, user.ifBlank { old?.user.orEmpty() }, System.currentTimeMillis()),
        )
    }

    fun loadDraft(kind: String, docId: String): DraftRow? =
        query("SELECT kind, doc_id, payload, user_name, updated_at FROM doc_draft WHERE kind=? AND doc_id=?", kind, docId) {
            DraftRow(it.getString(0), it.getString(1), it.getString(2), it.getString(3), it.getLong(4))
        }.firstOrNull()

    fun deleteDraft(kind: String, docId: String) {
        writableDatabase.delete("doc_draft", "kind=? AND doc_id=?", arrayOf(kind, docId))
    }

    fun drafts(kind: String): List<DraftRow> =
        query("SELECT kind, doc_id, payload, user_name, updated_at FROM doc_draft WHERE kind=? ORDER BY updated_at DESC", kind) {
            DraftRow(it.getString(0), it.getString(1), it.getString(2), it.getString(3), it.getLong(4))
        }

    /** [olderThanMs]'den uzun süredir dokunulmayan taslakları siler (belge çoktan başka yerde bitmiştir). */
    fun pruneDrafts(olderThanMs: Long) {
        writableDatabase.delete("doc_draft", "updated_at<?", arrayOf((System.currentTimeMillis() - olderThanMs).toString()))
    }

    // ---- Yardımcılar ---------------------------------------------------------------------

    fun <T> query(sql: String, vararg args: String, map: (Cursor) -> T): List<T> {
        readableDatabase.rawQuery(sql, args).use { c ->
            val out = ArrayList<T>(c.count)
            while (c.moveToNext()) out += map(c)
            return out
        }
    }

    fun scalar(sql: String, vararg args: String): String? =
        query(sql, *args) { if (it.isNull(0)) null else it.getString(0) }.firstOrNull()
}

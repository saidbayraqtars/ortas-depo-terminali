package tr.arcteknik.depo.data

import android.content.Context
import org.json.JSONObject

/** Cihaz ayarları. Sunucu adresi ve cihaz anahtarı yönetici programından alınır. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("ayarlar", Context.MODE_PRIVATE)

    /** Demo modunda sunucu yoktur; ana veri uygulamanın içindeki örnek veriden gelir. */
    var demo: Boolean
        get() = sp.getBoolean("demo", true)
        set(v) = sp.edit().putBoolean("demo", v).apply()

    /** Örnek: http://192.168.1.20:5480 */
    var serverUrl: String
        get() = sp.getString("serverUrl", "") ?: ""
        set(v) = sp.edit().putString("serverUrl", v.trim().trimEnd('/')).apply()

    var deviceKey: String
        get() = sp.getString("deviceKey", "") ?: ""
        set(v) = sp.edit().putString("deviceKey", v.trim()).apply()

    var deviceName: String
        get() = sp.getString("deviceName", "TRM-01") ?: "TRM-01"
        set(v) = sp.edit().putString("deviceName", v.trim()).apply()

    var warehouse: String
        get() = sp.getString("warehouse", "Merkez Depo") ?: "Merkez Depo"
        set(v) = sp.edit().putString("warehouse", v).apply()

    /** Çalışılan Vega deposu. Kullanıcı seçene kadar sunucunun varsayılanı. */
    var depot: Int
        get() = sp.getInt("depot", 0)
        set(v) = sp.edit().putInt("depot", v).apply()

    var depotChosen: Boolean
        get() = sp.getBoolean("depotChosen", false)
        set(v) = sp.edit().putBoolean("depotChosen", v).apply()

    var lastUser: String
        get() = sp.getString("lastUser", "") ?: ""
        set(v) = sp.edit().putString("lastUser", v).apply()

    /** Son başarılı girişin zamanı; giriş ekranında "Son giriş bu terminalde 08:12" için. */
    var lastLoginAt: Long
        get() = sp.getLong("lastLoginAt", 0L)
        set(v) = sp.edit().putLong("lastLoginAt", v).apply()

    var lastSync: Long
        get() = sp.getLong("lastSync", 0L)
        set(v) = sp.edit().putLong("lastSync", v).apply()

    var lastSyncError: String
        get() = sp.getString("lastSyncError", "") ?: ""
        set(v) = sp.edit().putString("lastSyncError", v).apply()

    /** Son alınan ana verinin sürüm etiketi; değişmediyse sunucu 304 döner. */
    var masterEtag: String
        get() = sp.getString("masterEtag", "") ?: ""
        set(v) = sp.edit().putString("masterEtag", v).apply()

    /** Sunucudaki terminal uygulamasının sürümü (yönetici programıyla gelir). */
    var updateCode: Int
        get() = sp.getInt("updateCode", 0)
        set(v) = sp.edit().putInt("updateCode", v).apply()

    var updateName: String
        get() = sp.getString("updateName", "") ?: ""
        set(v) = sp.edit().putString("updateName", v).apply()

    var updatePath: String
        get() = sp.getString("updatePath", "/apk") ?: "/apk"
        set(v) = sp.edit().putString("updatePath", v).apply()

    /**
     * Raf Düzenle: okutulan adet rafta olanın üstüne eklenir, okutulmayan ürüne dokunulmaz (varsayılan). Kapalıyken satır 0'dan
     * başlar, raf okutulana eşitlenir ve rafta olup okutulmayan ürün çıkar. Cihaz tercihidir; her düzenleme gönderilirken
     * `keepOthers` olarak sunucuya gider (sunucu her durumda satırdaki toplamı yazar; eklemeyi terminal hesaplar).
     */
    var arrangeKeepOthers: Boolean
        get() = sp.getBoolean("arrangeKeepOthers", true)
        set(v) = sp.edit().putBoolean("arrangeKeepOthers", v).apply()

    /** Ana veriyle gelen depolar arası transfer bölümü (JSON); sunucu eskiyse ya da özellik kapalıysa boş. */
    var transferJson: String
        get() = sp.getString("transferJson", "") ?: ""
        set(v) = sp.edit().putString("transferJson", v).apply()

    /** Bu terminalde kabulü bitirilip sunucuya henüz işlenmemiş gönderimler; liste yenilenene kadar tekrar görünmesin. */
    /** v3: ana veriyle gelen sipariş bölümü (ham JSON); sunucu bilmiyorsa boş. */
    var ordersJson: String
        get() = sp.getString("ordersJson", "") ?: ""
        set(v) = sp.edit().putString("ordersJson", v).apply()

    var transferClosed: Set<String>
        get() = sp.getStringSet("transferClosed", emptySet()) ?: emptySet()
        set(v) = sp.edit().putStringSet("transferClosed", v.toSet()).apply()

    /**
     * Özel raflar (Ortaş: "SIPARIS SATIS"): fiziksel raf değil. Doğrudan sipariş hazırlığına giden mal bu barkodla rafa kaldırılmış
     * sayılır; rafta stok tutulmaz, ürüne adres verilmez, raf sınırı uygulanmaz. Ana veriyle gelir; sunucu eskiyse boş.
     */
    var specialShelves: Set<String>
        get() = sp.getStringSet("specialShelves", emptySet())?.toSet() ?: emptySet()
        set(v) = sp.edit().putStringSet("specialShelves", v.toSet()).apply()

    /**
     * Tek rafa düşürülecek ürünler (sunucunun `tekRaf`'ı): `{depot, exclude, products}` JSON'u. Rafa Kaldır bu ürünlerde uyarı verir.
     * Yalnız head parçasında gelir; sunucu eskiyse ya da açık kayıt yoksa alan hiç yoktur, boş kalır.
     */
    var tekRafJson: String
        get() = sp.getString("tekRafJson", "") ?: ""
        set(v) = sp.edit().putString("tekRafJson", v).apply()

    /**
     * Bu cihazda "tekilleştirilemiyor" denen ürünler: sunucu bildirimi işleyip başlıktan düşürene dek uyarı susar. Başlıkta artık
     * olmayan kimlikler `applyMaster`ta atılır (sunucu işledi ya da yönetici kaydı sildi); yönetici yeniden açarsa uyarı döner.
     */
    var tekRafAtlanan: Set<String>
        get() = sp.getStringSet("tekRafAtlanan", emptySet())?.toSet() ?: emptySet()
        set(v) = sp.edit().putStringSet("tekRafAtlanan", v.toSet()).apply()

    /**
     * Rafa Kaldır'ın belgeye bağlı olmadığı depolar (Ortaş: 108 Toybelen): belgede olmayan ürün de okutulur (belgesiz kalkar),
     * belge seçmeden kaldırmada Vega stoku sınırı uygulanmaz. Ana veriyle gelir; sunucu eskiyse boş (eski davranış).
     */
    var freePutAwayDepots: Set<Int>
        get() = (sp.getStringSet("freePutAwayDepots", emptySet()) ?: emptySet()).mapNotNull { it.toIntOrNull() }.toSet()
        set(v) = sp.edit().putStringSet("freePutAwayDepots", v.map { it.toString() }.toSet()).apply()

    /**
     * Terminal kolaylıkları (v3, yöneticide Ayarlar › Terminal kolaylıkları). Ana veride `terminal` nesnesiyle gelir;
     * alan yoksa (eski sunucu) hepsi açık: son raflar (B1), ekran çerçevesi (B3), boşluk/tire yok sayan kod (B5).
     */
    var optRecentShelves: Boolean
        get() = sp.getBoolean("optRecentShelves", true)
        set(v) = sp.edit().putBoolean("optRecentShelves", v).apply()
    var optScanFlash: Boolean
        get() = sp.getBoolean("optScanFlash", true)
        set(v) = sp.edit().putBoolean("optScanFlash", v).apply()
    var optLooseCode: Boolean
        get() = sp.getBoolean("optLooseCode", true)
        set(v) = sp.edit().putBoolean("optLooseCode", v).apply()

    /** Ana veriyle gelen depo adı ve uygulama sürümü bilgisini saklar. */
    fun applyMaster(json: JSONObject) {
        val term = json.optJSONObject("terminal")
        optRecentShelves = term?.optBoolean("recentShelves", true) ?: true
        optScanFlash = term?.optBoolean("scanFlash", true) ?: true
        optLooseCode = term?.optBoolean("looseCode", true) ?: true
        val special = json.optJSONArray("specialShelves")
        specialShelves = (0 until (special?.length() ?: 0)).map { special!!.getString(it).trim().uppercase() }.filter { it.isNotEmpty() }.toSet()
        val free = json.optJSONArray("freePutAwayDepots")
        freePutAwayDepots = (0 until (free?.length() ?: 0)).map { free!!.optInt(it) }.filter { it > 0 }.toSet()
        val tekRaf = json.optJSONObject("tekRaf")
        tekRafJson = tekRaf?.toString() ?: ""
        val tekRafIds = tekRaf?.optJSONArray("products")?.let { a -> (0 until a.length()).map { a.getString(it) }.toSet() } ?: emptySet()
        tekRafAtlanan = tekRafAtlanan.intersect(tekRafIds)
        // Yalnız head parçasında gelir; sunucu bilmiyorsa (eski) alan hiç yoktur.
        val tr = json.optJSONObject("transfer")
        transferJson = tr?.toString() ?: ""
        if (tr != null) {
            val ids = mutableSetOf<String>()
            val inc = tr.optJSONArray("incoming")
            for (i in 0 until (inc?.length() ?: 0)) ids += inc!!.getJSONObject(i).getString("id")
            transferClosed = transferClosed.filter { it in ids }.toSet()
        } else transferClosed = emptySet()
        ordersJson = json.optJSONObject("orders")?.toString() ?: ""
        json.optString("warehouse").takeIf { it.isNotBlank() }?.let { warehouse = it }
        val app = json.optJSONObject("app")
        if (app != null) {
            updateCode = app.optInt("versionCode", 0)
            updateName = app.optString("versionName", "")
            updatePath = app.optString("path", "/apk")
        } else {
            updateCode = 0
        }
    }

    /** Sunucuda bu cihazdakinden yeni uygulama varsa indirme adresi. */
    fun updateUrl(currentCode: Int): String? =
        if (!demo && serverUrl.isNotBlank() && updateCode > currentCode) serverUrl + updatePath else null

    /** Telefonlarda kamera düğmesini gösterir; el terminalinde kapalı tutulabilir. */
    var cameraButton: Boolean
        get() = sp.getBoolean("cameraButton", true)
        set(v) = sp.edit().putBoolean("cameraButton", v).apply()
}

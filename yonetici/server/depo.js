// Depo iş mantığı: Vega görüntüsü + programın kendi tabloları. Terminal ve yönetici ekranı buradan beslenir.
// Çok depo: raf, raf stoku, hareket ve sayım bir Vega deposuna bağlıdır (depo = F{firma}TBLDEPOLAR.IND).
// Mal kabul belgesi kendi deposunu taşır; rafa kaldırma o depoda olur.
const crypto = require('crypto');
const db = require('./db');
const config = require('./config');
const veriKaynagi = require('./kaynak');
const log = require('./log');
const fuzzy = require('./fuzzy');
const kapsam = require('./kapsam');
const kodcoz = require('./kodcoz');
const yetki = require('./yetki');
const bekleme = require('./bekleme');
const { siraNo, siraCoz } = require('./donem');
const { tekSeferde, mesgul } = require('./tekseferde');
const { rafaKaldirmalar, eksikHesapla } = require('./sayimeksik');
const { BELGE_TURU } = require('./belgeturu');
const canlifark = require('./canlifark');

const EPS = 1e-9;
// Depo hareket fişinden gelen belge türleri (ayarda "D37" gibi seçilir); vega.js ile aynı.
const DEPO_BELGE_TIP = new Set([37, 128, 129]);
const now = () => Date.now();
const yuvarla = (x) => Math.round(Number(x) * 10000) / 10000;
// Türkçe ad sıralaması: her karşılaştırmada yerel ayar çözen localeCompare(…, 'tr') yerine hazır karşılaştırıcı.
const trSira = new Intl.Collator('tr');

// ---- Değişiklik sayacı ---------------------------------------------------------------------
// Ana veri her değişiklikte yeniden kurulur; terminal ETag ile değişmediyse 304 alır.
let surum = 1;
let masterCache = null;
const dinleyiciler = new Set();

function degisti() {
  surum++;
  masterCache = null;
  for (const f of dinleyiciler) {
    try {
      f(surum);
    } catch {}
  }
}

function dinle(f) {
  dinleyiciler.add(f);
  return () => dinleyiciler.delete(f);
}

// ---- Vega görüntüsü ------------------------------------------------------------------------

let goruntu = null;
let urunIndex = new Map();
const vegaDurum = {
  ok: false, hata: null, at: null, sureMs: null, calisiyor: false,
  // Okuma günlüğü: son deneme (başarılı ya da değil), kim tetikledi, bir sonraki zamanlı okuma, üst üste hata sayısı.
  deneme: null, tetik: null, sonraki: null, ardisikHata: 0, sureler: null, degisiklik: null,
};
let sonGoruntuOzet = '';
let sonKartOzet = '';
// Kartların tamamı en az bu aralıkla yeniden okunur (bkz. vegaYenile).
const TAM_OKUMA_MS = 6 * 3600 * 1000;
let sonTamDeneme = 0;
let sonTamOkuma = 0;
let vegaTurNo = 0;
let vegaBasladi = 0;
// Okuma bu kadar sürede bitmediyse takılmış sayılır (ağ sessizce koptu); yeni okuma başlayabilir.
const VEGA_TAKILMA_MS = 10 * 60 * 1000;

// Kartlar (ürün ve barkod dizileri) her yeniden kurulduğunda artar; kartlardan türetilen önbellekler bununla geçersizleşir.
let kartNesil = 0;

/** `zorla`: kart dizileri aynı nesne olsa da dizinleri yeniden kur (testler diziyi yerinde değiştirir). */
function goruntuKur(g, zorla = false) {
  // Kartlar yeniden okunmadıysa (aynı diziler) 125 bin kartlık dizin ve isimle arama dizini yeniden kurulmaz.
  const kartAyni = !zorla && Boolean(goruntu) && goruntu.products === g.products && goruntu.barcodes === g.barcodes;
  goruntu = g;
  if (!kartAyni) {
    urunIndex = new Map(g.products.map((p) => [p.id, p]));
    aramaIndex = null;
    kartNesil++;
  }
  // depo → (ürün → Vega stoku); toplam ürün başına. Sanal bekleme depoları hedef depoda toplanır, belgeleri hedefte görünür
  // (bekleme.js); ham liste g.receipts, g.depolar, stokHam olarak durur.
  const gor = bekleme.gorunum(g, bekleme.ayar());
  // Yalnız sayım yapılan depoya giren mal rafa kaldırılacak iş değildir.
  const yalnizSayim = sayimDepolari();
  goruntu.belgeGorunum = yalnizSayim.size ? gor.belgeler.filter((r) => !yalnizSayim.has(Number(r.depo))) : gor.belgeler;
  goruntu.depoGorunum = gor.depolar;
  goruntu.stokDepo = gor.stokDepo;
  goruntu.stokHam = gor.stokHam;
  goruntu.stokToplam = new Map();
  for (const m of goruntu.stokDepo.values()) for (const [pid, q] of m) goruntu.stokToplam.set(pid, (goruntu.stokToplam.get(pid) || 0) + Number(q));
  goruntu.movedSet = new Set(g.moved || []);
  goruntu.depoAd = new Map((g.depolar || []).map((d) => [Number(d.ind), d.ad]));
}

/** Ayar değişince (bekleme depoları) son Vega görüntüsü yeniden yorumlanır; Vega yeniden okunmaz. */
function yenidenKur() {
  if (goruntu) goruntuKur(goruntu);
  degisti();
}

/** Bir süre kullanılmayan büyük önbelleği bırakır (bellek): her kullanımda süre baştan başlar. */
function bostaBirak(ms, birak) {
  let zaman = null;
  return () => {
    clearTimeout(zaman);
    zaman = setTimeout(birak, ms);
    zaman.unref?.();
  };
}

// İsimle arama alanları; ilk aramada kurulur (125 bin kart, ~90 MB), 15 dakika arama yapılmazsa bırakılır.
let aramaIndex = null;
const aramaKullanildi = bostaBirak(15 * 60 * 1000, () => {
  aramaIndex = null;
});
function arama(p) {
  if (!aramaIndex) {
    aramaIndex = new Map(goruntu.products.map((x) => [x.id, fuzzy.kayit(x)]));
    aramaKullanildi();
  }
  return aramaIndex.get(p.id);
}

// ---- Vega görüntüsünün önbelleği ----------------------------------------------------------------
// Program açılırken Vega'ya ulaşılamasa da terminaller son veriyle çalışsın diye görüntü veritabanında saklanır. Eskiden her
// okumada (dakikada bir) 20-30 MB'lık tek JSON baştan yazılıyordu (günde onlarca GB disk yazması). Artık kartlar ve barkodlar
// ayrı anahtarda durur ve yalnız değiştiklerinde yazılır; stok ve belgeler (küçük) en çok 5 dakikada bir yazılır.

let kayitliKartIz = null;
let sonDinamikKayit = 0;
const DINAMIK_KAYIT_MS = 5 * 60 * 1000;
const onbellekYaz = (key, json, at) =>
  db.run('INSERT INTO vega_cache(key, json, updated_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at', key, json, at);

/** Ham görüntüden (vega.goruntu çıktısı) türetilmiş alanları ayıklar. */
function hamGoruntu(g) {
  const { belgeGorunum, depoGorunum, stokDepo, stokHam, stokToplam, movedSet, depoAd, ...ham } = g;
  return ham;
}

function goruntuKaydet(g, kartOzeti, { hemen = false } = {}) {
  const kartIz = `${kartOzeti}|${g.iz ? JSON.stringify(g.iz) : ''}`;
  if (kartIz !== kayitliKartIz) {
    onbellekYaz('goruntu:kart', JSON.stringify({ products: g.products, barcodes: g.barcodes, iz: g.iz || null, tamAt: sonTamOkuma }), g.at);
    kayitliKartIz = kartIz;
    hemen = true;
  }
  if (!hemen && now() - sonDinamikKayit < DINAMIK_KAYIT_MS) return;
  const { products, barcodes, iz, ...dinamik } = hamGoruntu(g);
  onbellekYaz('goruntu', JSON.stringify({ ...dinamik, parcali: true }), g.at);
  sonDinamikKayit = now();
}

function goruntuYukleOnbellek() {
  const r = db.get("SELECT json, updated_at FROM vega_cache WHERE key='goruntu'");
  if (!r) return;
  try {
    const g = JSON.parse(r.json);
    // Tek depolu eski önbellek kullanılmaz; ilk Vega okumasında yenisi gelir.
    if (g.surum !== 2) return;
    if (g.parcali) {
      const k = db.get("SELECT json FROM vega_cache WHERE key='goruntu:kart'");
      if (!k) return;
      const { tamAt, ...kart } = JSON.parse(k.json);
      Object.assign(g, kart);
      delete g.parcali;
      // Kartların son tam okunduğu an: açılışta kartlar yeniden okunmaz, parmak iziyle denetlenir.
      sonTamOkuma = Number(tamAt) || 0;
    }
    if (!Array.isArray(g.products)) return;
    goruntuKur(g);
    vegaDurum.at = r.updated_at;
    vegaDurum.onbellek = true;
  } catch (e) {
    log.hata('Vega önbelleği okunamadı', e);
  }
}

const sn1 = (ms) => (ms / 1000).toFixed(1);

/**
 * Vega'yı okur. `tetik`: zamanlayıcı, elle, ayar, açılış, sayım (günlükte ve Özet'te görünür).
 * Her deneme günlüğe yazılır. Vega'daki içerik bir öncekiyle aynıysa ana veri yeniden kurulmaz ve terminaller
 * boş yere uyarılmaz (sürüm sayacı artmaz).
 */
async function vegaYenile(tetik = 'elle') {
  if (vegaDurum.calisiyor) {
    if (now() - vegaBasladi < VEGA_TAKILMA_MS) return vegaDurum;
    log.uyari(`Önceki Vega okuması ${Math.round((now() - vegaBasladi) / 1000)} sn'dir bitmedi; yenisi başlatılıyor`);
  }
  const cfg = config.load();
  if (!veriKaynagi.hazirMi(cfg.vega)) {
    vegaDurum.ok = false;
    vegaDurum.hata = 'Vega bağlantısı ayarlanmadı';
    return vegaDurum;
  }
  const tur = ++vegaTurNo;
  vegaDurum.calisiyor = true;
  vegaDurum.tetik = tetik;
  vegaDurum.deneme = now();
  const bas = (vegaBasladi = now());
  try {
    // Kartlar (125 bin kart, ağdan ~25 MB) yalnız parmak izi değiştiyse okunur. "Şimdi yenile" ve ayar değişikliği hepsini
    // okur; ayrıca 6 saatte bir (iz bir şeyi kaçırdıysa düzelsin). Zamanlı tam okuma başarısız olursa sonraki tur yine hafif
    // okur: bağlantı büyük okumayı kaldırmıyorsa stok ve belgeler yine de güncel kalır.
    const tam = tetik === 'elle' || tetik === 'ayar' || now() - Math.max(sonTamOkuma, sonTamDeneme) > TAM_OKUMA_MS;
    if (tam) sonTamDeneme = now();
    const onceki = goruntu && goruntu.iz ? goruntu : null;
    const { sureler, devir = null, ...g } = await veriKaynagi.goruntu(cfg, onceki, { tam });
    // Takılmış eski okuma sonradan dönerse yenisinin durumunu ezmesin.
    if (tur !== vegaTurNo) return vegaDurum;
    // İçerik özeti: kartlar aynı diziyse (yeniden okunmadı) 20 MB'lık kart listesi yeniden özetlenmez.
    // Filigran her okumada değişebilir (başka depoda satış); içerik özetine girmez, yoksa terminaller boş yere uyarılırdı.
    const kartAyni = Boolean(onceki) && g.products === onceki.products && g.barcodes === onceki.barcodes && Boolean(sonKartOzet);
    const kartOzeti = kartAyni ? sonKartOzet : ozet(JSON.stringify([g.products, g.barcodes]));
    const { products, barcodes, iz, ...dinamik } = g;
    // Karttaki raf adresi alanı özete girmez: terminale gitmez, programın kendi yazdığı da "değişiklik" sayılmasın.
    const ozet0 = ozet(`${kartOzeti}|${JSON.stringify({ ...dinamik, at: 0, filigran: 0, filigranAt: 0 })}`);
    const ayni = Boolean(goruntu) && ozet0 === sonGoruntuOzet;
    sonKartOzet = kartOzeti;
    if (!onceki || g.products !== onceki.products) sonTamOkuma = now();
    if (!ayni || g.products !== goruntu.products) {
      // İçerik değişti ya da kartlar baştan okundu (içerik aynı olsa da karttaki raf adresi alanı yeni dizidedir).
      // Önbelleğe ham görüntü yazılır; yorumlanmış hali her açılışta o anki ayarla yeniden kurulur.
      goruntuKur(g);
      goruntuKaydet(g, kartOzeti);
      sonGoruntuOzet = ozet0;
    } else {
      const rafDegisti = (goruntu.iz ? goruntu.iz.raf : '') !== (g.iz ? g.iz.raf : '');
      goruntu.iz = g.iz;
      // Yalnız karttaki raf adresi alanı değişti (vega.goruntu ürünlerin üzerine yazdı): önbelleğe geçsin.
      if (rafDegisti) goruntuKaydet(goruntu, kartOzeti);
      // İçerik aynı: stok bu filigranda da aynıdır.
      goruntu.filigran = g.filigran;
      goruntu.filigranAt = g.filigranAt;
    }
    filigranKaydet(g);
    // Güncellemeyle gelen B2B raf listesi (varsa, bir kez): ürünlerin asıl rafları. Hata Vega okumasını bozmaz.
    try {
      require('./iceaktar').otomatik();
    } catch (e) {
      log.hata('Paketle gelen raf listesi aktarılamadı', e);
    }
    // yaz açıksa program alanın sahibi: karttan okunmaz, zimmetler karta yazılır (Vega okumasını bekletmeden).
    let zimmetDegisti = false;
    if (cfg.rafAdresi?.yaz) rafYazTetikle(0);
    else {
      vegaDurum.rafAdresi = vegaZimmetEsitle(cfg);
      zimmetDegisti = Boolean(vegaDurum.rafAdresi.degisen);
    }
    const sureMs = now() - bas;
    if (vegaDurum.ardisikHata > 0) log.bilgi(`Vega yeniden okundu (${vegaDurum.ardisikHata} başarısız denemeden sonra)`);
    Object.assign(vegaDurum, { ok: true, hata: null, at: g.at, sureMs, onbellek: false, ardisikHata: 0, sureler, devir, degisiklik: !ayni });
    const yavas = sureMs > 5000 ? ` [${Object.entries(sureler).map(([k, v]) => `${k} ${sn1(v)}`).join(', ')}]` : '';
    log.bilgi(`Vega okundu (${tetik}): ${g.products.length} kart, ${ayni ? 'değişiklik yok' : 'değişti'}, ${sn1(sureMs)} sn${yavas}`);
    if (!ayni || zimmetDegisti) degisti();
    // Açık gönderimler ayrı okunur (transfer.js); hata Vega okumasını bozmaz.
    require('./transfer').yenile().catch(() => {});
    // Açık satış siparişleri (siparis.js); hata Vega okumasını bozmaz.
    require('./siparis').yenile().catch(() => {});
    // Canlı sayım: bu okumadan önce gönderilmiş sayımların Vega farkı dondurulur.
    sayimDondur().catch((e) => log.hata('Sayım farkı dondurulamadı', e));
  } catch (e) {
    if (tur !== vegaTurNo) return vegaDurum;
    vegaDurum.ardisikHata++;
    Object.assign(vegaDurum, { ok: false, hata: e.message, sureMs: now() - bas, degisiklik: null });
    // İlk hata ayrıntılı (yığınla), tekrarları kısa: günlük şişmesin.
    if (vegaDurum.ardisikHata === 1) log.hata(`Vega okunamadı (${tetik})`, e);
    else log.uyari(`Vega hâlâ okunamıyor (${vegaDurum.ardisikHata}. deneme, ${tetik}): ${e.message}`);
  } finally {
    if (tur === vegaTurNo) vegaDurum.calisiyor = false;
  }
  return vegaDurum;
}

let zamanlayici = null;
function vegaZamanla() {
  clearInterval(zamanlayici);
  const sn = Math.max(15, Number(config.load().yenileme) || 60);
  vegaDurum.sonraki = now() + sn * 1000;
  zamanlayici = setInterval(() => {
    vegaDurum.sonraki = now() + sn * 1000;
    vegaYenile('zamanlayıcı').catch(() => {});
  }, sn * 1000);
  zamanlayici.unref?.();
}

function urun(id) {
  return urunIndex.get(String(id)) || null;
}

/** Vega stoku: depo verilirse o depoda, verilmezse bütün kullanılan depoların toplamı. */
function vegaStok(id, depo = null) {
  if (!goruntu) return 0;
  if (depo === null || depo === undefined) return Number(goruntu.stokToplam.get(String(id)) || 0);
  return Number(goruntu.stokDepo.get(Number(depo))?.get(String(id)) || 0);
}

// ---- Depolar -------------------------------------------------------------------------------

/** Kullanılan depolar: Vega'dan; Vega hiç okunmadıysa raflarda geçen depolar. */
function depolar() {
  if (goruntu && goruntu.depoGorunum && goruntu.depoGorunum.length) return goruntu.depoGorunum.map((d) => ({ ind: Number(d.ind), ad: d.ad }));
  return db.all('SELECT DISTINCT depo FROM shelf ORDER BY depo').map((r) => ({ ind: r.depo, ad: String(r.depo) }));
}

function depoAdi(depo) {
  const d = Number(depo);
  return (goruntu && goruntu.depoAd.get(d)) || String(d);
}

function varsayilanDepo() {
  const cfg = config.load();
  const v = bekleme.fiziksel(cfg.vega.depo);
  const liste = depolar();
  if (Number.isInteger(v) && v > 0 && (!liste.length || liste.some((d) => d.ind === v))) return v;
  // Ayarda varsayılan yoksa ilk depo; yalnız sayım yapılan depo (Zincir) varsayılan olmaz.
  const yalnizSayim = sayimDepolari();
  const ilk = liste.find((d) => !yalnizSayim.has(d.ind)) || liste[0];
  return ilk ? ilk.ind : Number.isInteger(v) ? v : 0;
}

/** İstekten gelen depo; yoksa ya da geçersizse varsayılan. Sanal bekleme deposu malın durduğu depoya çevrilir (kuyruktaki eski işlem de). */
function depoCoz(x) {
  const n = Number(x);
  return Number.isInteger(n) && x !== null && x !== '' && x !== undefined ? bekleme.fiziksel(n) : varsayilanDepo();
}

/** Yönetim ekranı süzgeci: boş / "hepsi" → null (bütün depolar). */
function depoSuzgec(x) {
  if (x === undefined || x === null || x === '' || x === 'hepsi') return null;
  const n = Number(x);
  return Number.isInteger(n) ? bekleme.fiziksel(n) : null;
}

// ---- Raf stoku -----------------------------------------------------------------------------

// Terminal raf kodunu Kotlin uppercase() ile (dilden bağımsız) büyütür; sunucu da aynısını yapmalı, yoksa "i" farklı büyür.
function rafKodu(code) {
  return String(code || '').trim().toUpperCase();
}

const RAF_DESEN = /^[A-Z0-9ÇĞİÖŞÜ][A-Z0-9ÇĞİÖŞÜ\-./ ]{0,23}$/;
function rafKoduGecerli(code) {
  return RAF_DESEN.test(rafKodu(code));
}

function rafVarMi(depo, code) {
  return Boolean(db.get('SELECT 1 FROM shelf WHERE depo=? AND code=?', depo, rafKodu(code)));
}

// ---- Özel raflar (config.ozelRaflar; Ortaş: SIPARIS SATIS) -----------------------------------
// Fiziksel raf değil: mal kabulden doğrudan sipariş hazırlığına giden mal "rafa kaldırıldı" sayılsın diye okutulan barkod.
// Rafa kaldırma hareketi yazılır (rafa bekleyen düşer, kim ne zaman kaldırdı görünür) ama rafta stok satırı oluşmaz, ürüne
// raf adresi (zimmet) verilmez, dolayısıyla Vega kartının raf alanına bir şey yazılmaz. Raf sınırı da bu rafa uygulanmaz.

let ozelKaynak = null;
let ozelListe = [];
let ozelKume = new Set();
function ozelRaflar() {
  const l = config.load().ozelRaflar;
  // Ayar değişmedikçe (aynı dizi) yeniden kurulmaz: raf listesinde 70 bin raf için tek tek soruluyor.
  if (l !== ozelKaynak) {
    ozelKaynak = l;
    ozelListe = Array.isArray(l) ? [...new Set(l.map(rafKodu).filter(Boolean))] : [];
    ozelKume = new Set(ozelListe);
  }
  return ozelListe;
}

function ozelRafMi(code) {
  const c = rafKodu(code);
  if (!c) return false;
  ozelRaflar();
  return ozelKume.has(c);
}

/** Rafa Kaldır'ın belgeye bağlı olmadığı depolar (config.belgesizDepolar; Ortaş: 108 Toybelen). Terminale ana veriyle gider. */
function belgesizDepolar() {
  const l = config.load().belgesizDepolar;
  return Array.isArray(l) ? [...new Set(l.map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b) : [];
}

/**
 * Yalnız sayım yapılan depolar (config.vega.sayimDepolar; Ortaş: 110 ZİNCİRDEPO). Sayımda ve terminalde seçilir, Vega stoku okunur;
 * mal kabul belgesi ve rafa bekleyen üretmez, rafları KOD10'a yazılmaz, B2B raf listesi kopyalanmaz.
 */
function sayimDepolari() {
  const l = config.load().vega?.sayimDepolar;
  const s = new Set(Array.isArray(l) ? l.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
  // Bekleme depolarının hedefi (Ortaş: MERKEZ) yalnız sayım olamaz: 106/109'a giren alış hedefte rafa kaldırılacak iştir.
  // İşaretlenirse (varsayılan depo "İlk depo" iken engel yoktu) Merkez'in bütün belgeleri ve rafa bekleyeni kayboluyor,
  // terminalde yeni gelen mal "Belgesiz" görünüyordu (2026-11-25). Kayıtlı ayar yok sayılır.
  const bek = bekleme.ayar();
  if (bek) s.delete(bek.hedef);
  return s;
}

/** Özel raf yalnız rafa kaldırmada kullanılır; raftan alma, transfer, sayım, raf düzenleme gibi stok gerektiren işlemde reddedilir. */
function ozelRafReddet(...kodlar) {
  const k = kodlar.map(rafKodu).find((c) => ozelRafMi(c));
  if (k) throw new Ret(`${k} özel raftır (stok tutulmaz); yalnız rafa kaldırmada kullanılır`);
}

/** Özel rafa hareket: stok satırına dokunmadan yalnız hareket kaydı (rafa bekleyen hesabı hareketlerden okunur). */
function ozelHareket(depo, productId, shelf, delta, hareket) {
  const d = yuvarla(delta);
  if (Math.abs(d) <= EPS) return 0;
  db.run(
    'INSERT INTO movement(ts, fiili_ts, depo, product_id, shelf, delta, after, kind, ref, user, device, op_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    hareket.ts || now(),
    hareket.fiili || hareket.ts || now(),
    depo,
    String(productId),
    shelf,
    d,
    0,
    hareket.kind,
    hareket.ref || null,
    hareket.user || null,
    hareket.device || null,
    hareket.opId || null,
  );
  return d;
}

/**
 * Bir kez (özel raf başına): özel raf olmadan önce o koda yazılmış stok ve terminal/Excel/yönetici adresleri silinir. Özel rafta stok
 * tutulmaz; eski adres kalırsa Vega kartının raf alanında "SIPARIS SATIS" görünmeye devam eder (adres yazımı açıksa bu çağrı karttan da kaldırır).
 */
function ozelRafTemizle() {
  let stok = 0;
  let adres = 0;
  db.tx(() => {
    for (const kod of ozelRaflar()) {
      const anahtar = `ozelRafTemizlik:${kod}`;
      if (db.meta(anahtar)) continue;
      stok += db.run('DELETE FROM location WHERE shelf=?', kod).changes;
      adres += db.run('DELETE FROM product_home WHERE shelf=?', kod).changes;
      db.set(anahtar, String(now()));
    }
  });
  if (stok || adres) {
    log.bilgi(`Özel raf temizliği: ${stok} stok satırı, ${adres} raf adresi silindi`);
    rafYazTetikle(0);
    degisti();
  }
  return { stok, adres };
}

/**
 * Yönetici ekranından toplu raf. `secim` depo numarası ya da "hepsi" (kullanılan her depo; terminal rafı yalnız
 * tanımlı olduğu depoda kabul eder). Bir kod uygun değilse hiçbiri açılmaz.
 */
function raflarAc(secim, kodlar, { zone, note = '' } = {}) {
  const k = kodlar.map(rafKodu).filter(Boolean);
  if (!k.length) throw new Ret('Raf kodu girin');
  if (k.length > 5000) throw new Ret('Bir seferde en çok 5000 raf');
  const bad = k.find((c) => !rafKoduGecerli(c));
  if (bad) throw new Ret(`Geçersiz raf kodu: ${bad}`);
  const ds = secim === 'hepsi' ? depolar().map((d) => d.ind) : [depoCoz(secim)];
  let eklenen = 0;
  db.tx(() => {
    for (const d of ds) {
      for (const c of k) {
        if (!rafVarMi(d, c)) eklenen++;
        rafEkle(d, c, { zone, note });
      }
    }
  });
  degisti();
  return { eklenen, toplam: k.length * ds.length };
}

function rafEkle(depo, code, { zone, note = '', source = 'ADMIN' } = {}) {
  const c = rafKodu(code);
  if (!c) throw new Error('Raf kodu boş');
  db.run(
    'INSERT INTO shelf(depo, code, zone, note, source, created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(depo, code) DO NOTHING',
    depo,
    c,
    zone ?? c.split(/[-./ ]/)[0],
    note,
    source,
    now(),
  );
  return c;
}

function miktar(depo, productId, shelf) {
  return Number(db.get('SELECT qty FROM location WHERE depo=? AND product_id=? AND shelf=?', depo, String(productId), shelf)?.qty || 0);
}

/** Raftaki miktarı verilen değere çeker ve hareketi yazar. Dönen: gerçek fark. */
function miktarAyarla(depo, productId, shelf, yeni, hareket) {
  const pid = String(productId);
  const once = miktar(depo, pid, shelf);
  const sonra = Math.max(0, yuvarla(yeni));
  if (sonra <= EPS) db.run('DELETE FROM location WHERE depo=? AND product_id=? AND shelf=?', depo, pid, shelf);
  else
    db.run(
      'INSERT INTO location(depo, product_id, shelf, qty, updated_at) VALUES(?,?,?,?,?) ON CONFLICT(depo, product_id, shelf) DO UPDATE SET qty=excluded.qty, updated_at=excluded.updated_at',
      depo,
      pid,
      shelf,
      sonra,
      hareket.ts || now(),
    );
  const delta = yuvarla(sonra - once);
  if (Math.abs(delta) > EPS || hareket.kind === 'COUNT') {
    db.run(
      'INSERT INTO movement(ts, fiili_ts, depo, product_id, shelf, delta, after, kind, ref, user, device, op_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      hareket.ts || now(),
      hareket.fiili || hareket.ts || now(),
      depo,
      pid,
      shelf,
      delta,
      sonra,
      hareket.kind,
      hareket.ref || null,
      hareket.user || null,
      hareket.device || null,
      hareket.opId || null,
    );
  }
  return delta;
}

function miktarEkle(depo, productId, shelf, delta, hareket) {
  return miktarAyarla(depo, productId, shelf, miktar(depo, productId, shelf) + Number(delta), hareket);
}

// ---- Terminal işlemleri ----------------------------------------------------------------------

/** İşlem kalıcı reddedildi. `code` verilirse terminal nedene göre davranır (YETKI: ana veriyi baştan indirmez). */
class Ret extends Error {
  constructor(mesaj, code = null) {
    super(mesaj);
    this.code = code;
  }
}

function sayi(x, ad) {
  const n = Number(x);
  if (!Number.isFinite(n)) throw new Ret(`${ad} geçersiz`);
  return n;
}

// ---- Zimmet (ürünün asıl rafları) ------------------------------------------------------------
// Ürün bir depoda birden çok rafa zimmetli olabilir; rafta hiç yokken de o rafta "beklenen" görünür.
// Kaynak: IMPORT (Excel), VEGA (stok kartındaki raf adresi alanı), ADMIN (yönetici ekranı).
// VEGA kaynaklı zimmet her Vega okumasında karttan yeniden kurulur; programdan silinmez.

function zimmetler(depo, productId) {
  return db.all('SELECT shelf, source FROM product_home WHERE depo=? AND product_id=? ORDER BY shelf', depo, String(productId));
}

function zimmetEkle(depo, productId, shelf, source = 'ADMIN') {
  const c = rafKodu(shelf);
  db.run(
    'INSERT INTO product_home(depo, product_id, shelf, source, updated_at) VALUES(?,?,?,?,?) ON CONFLICT(depo, product_id, shelf) DO UPDATE SET updated_at=excluded.updated_at',
    depo,
    String(productId),
    c,
    source,
    now(),
  );
  rafYazTetikle();
  return c;
}

function zimmetSil(depo, productId, shelf) {
  const c = rafKodu(shelf);
  const z = db.get('SELECT source FROM product_home WHERE depo=? AND product_id=? AND shelf=?', depo, String(productId), c);
  if (!z) return false;
  if (z.source === 'VEGA') throw new Ret(`${c} adresi Vega stok kartından geliyor; Vega'da karttaki raf adresinden silin`);
  db.run('DELETE FROM product_home WHERE depo=? AND product_id=? AND shelf=?', depo, String(productId), c);
  rafYazTetikle();
  return true;
}

/**
 * Paketle gelen B2B raf listesi (IMPORT) depodan bağımsızdır ama kullanılan her depoya ayrı kopyalanır (iceaktar.otomatik):
 * Toybelen'in TK2-L15 adresi Merkez'de de adres olur. Bir depoda adres silinince öteki depolardaki aynı liste kopyası da kalkar
 * (o depoda o rafta mal yoksa); yoksa terminal "MERKEZ deposunda adresi" diye göstermeye, Vega kartının raf alanı da yazmaya
 * devam ederdi (Toybelen, 2026-11-05). Elle, terminalden ya da Vega'dan verilmiş adrese dokunulmaz.
 */
function importKopyalariSil(depo, productId, shelf) {
  const c = rafKodu(shelf);
  const pid = String(productId);
  let n = 0;
  for (const k of db.all("SELECT depo FROM product_home WHERE product_id=? AND shelf=? AND source='IMPORT' AND depo<>?", pid, c, depo)) {
    if (miktar(k.depo, pid, c) > EPS) continue;
    db.run('DELETE FROM product_home WHERE depo=? AND product_id=? AND shelf=?', k.depo, pid, c);
    n++;
  }
  if (n) rafYazTetikle();
  return n;
}

/** Terminalden ya da yönetici ekranından adres silme: bu depodaki adres + öteki depolardaki B2B liste kopyaları. */
function adresSil(depo, productId, shelf) {
  const ok = zimmetSil(depo, productId, shelf);
  return { ok, kopya: importKopyalariSil(depo, productId, shelf) };
}

/**
 * Bir kez (2.2.0 ilk açılışı): bugüne kadar terminalden silinmiş adreslerin öteki depolarda kalan B2B liste kopyaları silinir.
 * Adres o depoda sonradan yeniden verildiyse (rafa kaldırma vb.) dokunulmaz.
 */
function silinenAdresKopyalari() {
  if (db.meta('importKopyaTemizlik')) return 0;
  let n = 0;
  db.tx(() => {
    for (const o of db.all("SELECT payload FROM op WHERE type='HOME_REMOVE' AND ok=1 ORDER BY created_at")) {
      let p;
      try {
        p = JSON.parse(o.payload);
      } catch {
        continue;
      }
      const pid = String(p.productId || '');
      const shelf = rafKodu(p.shelf);
      if (!pid || !shelf) continue;
      let d;
      try {
        d = depoCoz(p.depot);
      } catch {
        continue;
      }
      if (db.get('SELECT 1 FROM product_home WHERE depo=? AND product_id=? AND shelf=?', d, pid, shelf)) continue;
      n += importKopyalariSil(d, pid, shelf);
    }
    db.set('importKopyaTemizlik', String(now()));
  });
  if (n) {
    log.bilgi(`Silinmiş raf adreslerinin öteki depolardaki B2B liste kopyaları temizlendi: ${n} adres`);
    degisti();
  }
  return n;
}

/**
 * Terminalde ürün bir rafa konunca (rafa kaldırma, transfer hedefi, sayımda bulunma) o raf ürünün adresi olur ve
 * rafAdresi.yaz açıksa Vega kartının raf alanına (Ortaş KOD10) yazılır. Excel ve yönetici zimmetlerine dokunulmaz.
 */
function terminalZimmet(depo, productId, shelf) {
  zimmetEkle(depo, productId, shelf, 'TERMINAL');
}

/**
 * Raf stokunu değiştiren işlemden sonra ürünün o raftaki adresini stoka uydurur: rafta mal varsa raf ürünün adresidir (başka adresi olsa
 * da), kalmadıysa o adres kalkar (bkz. rafBosaldi). Vega kartının raf alanı da buna göre yazılır (Said, 2026-12-25: raf adresi
 * değişen her işlem Vega'yı da değiştirsin). Özel rafta (SIPARIS SATIS) adres tutulmaz.
 */
function rafAdresiUydur(depo, productId, shelf) {
  const c = rafKodu(shelf);
  if (ozelRafMi(c)) return;
  if (miktar(depo, productId, c) > EPS) terminalZimmet(depo, productId, c);
  else rafBosaldi(depo, productId, c);
}

/**
 * Ürün raftan bütünüyle çıkınca (ya da rafta 0 sayılınca) o rafın adresi kalkar; Excel'den ya da elle verilmiş olsa da (Said, 2026-12-25).
 * Mal yeniden rafa konunca adres yine verilir. Öteki depolardaki B2B liste kopyası da silinir, yoksa eski raf Vega kartında kalırdı.
 * `once`: işlemden önce rafta görünen miktar. 0 ise raf boşalmış değildir: listede adresi olup hiç sayılmamış rafta gerçekte mal
 * durabilir, liste adresi korunur. Vega kartından okunan adres (program alanı yazmıyorken) karttan yönetilir, silinmez.
 */
function rafBosaldi(depo, productId, shelf, once = Infinity) {
  const c = rafKodu(shelf);
  if (!(once > EPS)) return terminalZimmetBosalt(depo, productId, c);
  const z = db.get('SELECT source FROM product_home WHERE depo=? AND product_id=? AND shelf=?', depo, String(productId), c);
  if (!z || z.source === 'VEGA') return;
  adresSil(depo, productId, c);
}

/** Yalnız mal konduğu için verilmiş adresi kaldırır. Geri almada kullanılır: yanlış işlem hiç olmamış sayılır, eski liste adresi yerinde kalır. */
function terminalZimmetBosalt(depo, productId, shelf) {
  const c = rafKodu(shelf);
  const z = db.get('SELECT source FROM product_home WHERE depo=? AND product_id=? AND shelf=?', depo, String(productId), c);
  if (!z || z.source !== 'TERMINAL') return;
  db.run('DELETE FROM product_home WHERE depo=? AND product_id=? AND shelf=?', depo, String(productId), c);
  rafYazTetikle();
}

/** Karttaki raf adresi metni → raf kodları. Virgül, noktalı virgül, | ya da satır sonu ayırır. */
function adresleriAyir(metin) {
  return [...new Set(String(metin || '').split(/[,;|\r\n]+/).map(rafKodu).filter(Boolean))];
}

let sonZimmetUyari = '';

/** Vega kartlarındaki raf adreslerini VEGA kaynaklı zimmetlere çevirir; kartta olmayan VEGA zimmeti silinir. */
function vegaZimmetEsitle(cfg = config.load()) {
  const alan = goruntu && goruntu.rafAlan;
  const d = Number(cfg.rafAdresi?.depo) || varsayilanDepo();
  // Alan başka bilgi için de kullanılmış olabilir (Ortaş KOD14: 4.131 kartta araç modeli). Varsayılan olarak yalnız
  // programda tanımlı raf kodları zimmet olur; yeniRafAc açıksa karttaki her uygun kod raf olarak açılır.
  const yeniRafAc = Boolean(cfg.rafAdresi?.yeniRafAc);
  const istenen = new Map();
  const gecersiz = [];
  const tanimsiz = new Map();
  if (alan) {
    for (const p of goruntu.products) {
      if (!p.raf) continue;
      for (const c of adresleriAyir(p.raf)) {
        if (!RAF_DESEN.test(c)) {
          if (gecersiz.length < 50) gecersiz.push({ code: p.code, adres: c });
          continue;
        }
        // Özel raf (SIPARIS SATIS) ürünün adresi olamaz; kartta kalmışsa zimmet olmaz, yazımda karttan kalkar.
        if (ozelRafMi(c)) continue;
        if (!yeniRafAc && !rafVarMi(d, c)) {
          tanimsiz.set(c, (tanimsiz.get(c) || 0) + 1);
          continue;
        }
        istenen.set(`${d}|${p.id}|${c}`, { depo: d, pid: p.id, shelf: c });
      }
    }
  }
  let eklenen = 0;
  let silinen = 0;
  let yeniRaf = 0;
  db.tx(() => {
    for (const z of db.all("SELECT depo, product_id, shelf FROM product_home WHERE source='VEGA'")) {
      if (istenen.delete(`${z.depo}|${z.product_id}|${z.shelf}`)) continue;
      db.run('DELETE FROM product_home WHERE depo=? AND product_id=? AND shelf=?', z.depo, z.product_id, z.shelf);
      silinen++;
    }
    for (const z of istenen.values()) {
      if (!rafVarMi(z.depo, z.shelf)) {
        rafEkle(z.depo, z.shelf, { source: 'VEGA', note: 'Vega stok kartından' });
        yeniRaf++;
      }
      // Excel ya da elle verilmiş aynı zimmet varsa kaynağı VEGA olur; artık kart yönetir.
      db.run(
        `INSERT INTO product_home(depo, product_id, shelf, source, updated_at) VALUES(?,?,?, 'VEGA', ?)
         ON CONFLICT(depo, product_id, shelf) DO UPDATE SET source='VEGA', updated_at=excluded.updated_at`,
        z.depo,
        z.pid,
        z.shelf,
        now(),
      );
      eklenen++;
    }
  });
  const toplam = db.get("SELECT COUNT(*) AS n, COUNT(DISTINCT product_id) AS u FROM product_home WHERE source='VEGA'");
  if (eklenen || silinen) log.bilgi(`Vega raf adresleri: ${eklenen} eklendi, ${silinen} silindi, ${yeniRaf} yeni raf`);
  // Uyarı her Vega okumasında değil, sayı değişince yazılır.
  const uyari = `${gecersiz.length}|${tanimsiz.size}`;
  if ((gecersiz.length || tanimsiz.size) && uyari !== sonZimmetUyari) {
    log.uyari(`Vega raf adresi: ${tanimsiz.size} tanımsız değer, ${gecersiz.length >= 50 ? '50+' : gecersiz.length} uygun olmayan (ör. ${gecersiz.slice(0, 3).map((g) => `${g.code}=${g.adres}`).join(', ')})`);
  }
  sonZimmetUyari = uyari;
  // Raf deposu "Kullanılan depolar"da değilse zimmetler terminale gitmez.
  const kullanilmiyor = Boolean(alan) && !depolar().some((x) => x.ind === d);
  if (kullanilmiyor) log.uyari(`Raf adresi deposu (${d}) kullanılan depolar arasında değil`);
  // Tanımsız adresler en sık geçenden: "PASSAT 61 kart" gibi raf olmayan bilgi buradan görülür.
  const tanimsizListe = [...tanimsiz.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([adres, kart]) => ({ adres, kart }));
  return { alan: alan || null, depo: d, adres: toplam.n, urun: toplam.u, yeniRaf, degisen: eklenen + silinen + yeniRaf, gecersiz, tanimsiz: tanimsiz.size, tanimsizListe, kullanilmiyor };
}

// ---- Zimmetleri Vega kartına yazma (rafAdresi.yaz) ------------------------------------------
// Ortaş kararı (2026-10-23): raf adresi KOD10'da; alandaki eski bilgi (MENŞEİ: ASYA, AVRUPA…) silinir, yalnız
// programın raf adresleri yazılır. Kartın ilk değeri vega_alan.eski'de kalır. Vega'da alan elle değiştirilirse
// sonraki yazmada programdaki zimmet geçerli olur (sayısı "elle" olarak bildirilir).

let rafYazZaman = null;
// Son başarılı yazmadaki durum (raf adresleri sayacı + karttaki alanın izi); aynıysa yazma atlanır (rafYazCalistir).
let sonRafYazDurumu = null;
let sonSigmayan = -1;
let rafYaziyor = null;
let rafYazTekrar = false;

/** Zimmet değişince kısa bir gecikmeyle karta yazar; art arda değişiklikler tek yazmada toplanır. */
function rafYazTetikle(ms = 3000) {
  if (!goruntu || !config.load().rafAdresi?.yaz) return;
  clearTimeout(rafYazZaman);
  rafYazZaman = setTimeout(() => {
    vegaRafYaz().catch((e) => {
      vegaDurum.rafAdresi = { ...vegaDurum.rafAdresi, yaz: true, hata: e.message };
      log.hata("Raf adresleri Vega'ya yazılamadı", e);
    });
  }, ms);
  rafYazZaman.unref?.();
}

/** Raf deposundaki zimmetleri kartların raf adresi alanına yazar; yalnız Vega'daki değeri farklı olan kartlar. */
async function vegaRafYaz(cfg = config.load()) {
  if (rafYaziyor) {
    rafYazTekrar = true;
    return rafYaziyor;
  }
  rafYaziyor = rafYazCalistir(cfg).finally(() => {
    rafYaziyor = null;
    if (rafYazTekrar) {
      rafYazTekrar = false;
      rafYazTetikle(0);
    }
  });
  return rafYaziyor;
}

async function rafYazCalistir(cfg) {
  const alan = goruntu && goruntu.rafAlan;
  if (!cfg.rafAdresi?.yaz) return null;
  if (!alan) {
    // Sessiz kalmasın: Ayarlar ve Özet'te görünür.
    const ad = String(cfg.rafAdresi?.alan || '').trim();
    const hata = ad ? `${ad} alanı Vega stok kartlarında bulunamadı` : 'Raf adresi yazılsın seçili ama stok kartı alanı boş. "Stok kartı alanı" kutusuna KOD10 yazıp Kaydet\'e basın (Ortaş: KOD10)';
    if (vegaDurum.rafAdresi?.hata !== hata) log.uyari(`Raf adresi Vega'ya yazılamıyor: ${hata}`);
    vegaDurum.rafAdresi = { alan: ad || null, yaz: true, hata, at: now() };
    return vegaDurum.rafAdresi;
  }
  const d = Number(cfg.rafAdresi?.depo) || varsayilanDepo();
  const bas = now();
  // Her Vega okumasından sonra çağrılır. Raf adresleri de karttaki alan da son yazmadan beri değişmediyse yapacak iş yoktur:
  // 190 bin adres ve 125 bin kart her dakika baştan karşılaştırılmaz. Kartın izi yoksa (alınamadıysa) eskisi gibi her seferinde bakılır.
  const hSayac = db.tabloSayaci('h');
  // Yalnız sayım yapılan depoların rafları karta yazılmaz: kart bütün depolarda ortak, Zincir'in rafı Merkez'deki çalışanı yanıltır.
  const yalnizSayim = [...sayimDepolari()].sort((a, b) => a - b);
  const durumAnahtari = () => (goruntu.iz ? `${hSayac}|${kartNesil}|${goruntu.iz.raf}|${alan}|${cfg.rafAdresi?.tumDepolar !== false}|${d}|${yalnizSayim.join(',')}` : null);
  if (sonRafYazDurumu && sonRafYazDurumu === durumAnahtari() && vegaDurum.rafAdresi && !vegaDurum.rafAdresi.hata) return vegaDurum.rafAdresi;
  // Alanın sahibi artık program: önceden karttan okunmuş zimmetler programdan yönetilir.
  if (db.get("SELECT 1 AS x FROM product_home WHERE source='VEGA' LIMIT 1")) db.run("UPDATE product_home SET source='ADMIN' WHERE source='VEGA'");
  const uz = (await veriKaynagi.kartAlanUzunluk(cfg, alan)) || 50;
  const tum = cfg.rafAdresi?.tumDepolar !== false;
  const raflar = new Map();
  const disla = yalnizSayim.length ? ` AND depo NOT IN (${yalnizSayim.join(',')})` : '';
  const zimmetSatirlari = tum
    ? db.all(`SELECT DISTINCT product_id, shelf FROM product_home WHERE 1=1${disla} ORDER BY shelf`)
    : db.all(`SELECT product_id, shelf FROM product_home WHERE depo=?${disla} ORDER BY shelf`, d);
  for (const z of zimmetSatirlari) {
    if (!raflar.has(z.product_id)) raflar.set(z.product_id, []);
    raflar.get(z.product_id).push(z.shelf);
  }
  const kayit = new Map(db.all('SELECT product_id, yazilan FROM vega_alan WHERE alan=?', alan).map((r) => [r.product_id, r.yazilan]));
  const yazilacak = [];
  const sigmayan = [];
  let elle = 0;
  for (const p of goruntu.products) {
    let deger = '';
    let liste = raflar.get(p.id) || [];
    // Hepsi sığmıyorsa malın durduğu raflar öne alınır; boş duran eski liste adresi, sayılan ya da mal konan rafı karttan düşürmesin.
    if (liste.length > 1 && liste.join(', ').length > uz) {
      const dolu = new Set(db.all(`SELECT DISTINCT shelf FROM location WHERE product_id=? AND qty>?${tum ? disla : ` AND depo=${d}`}`, p.id, EPS).map((x) => x.shelf));
      liste = [...liste.filter((r) => dolu.has(r)), ...liste.filter((r) => !dolu.has(r))];
    }
    for (const r of liste) {
      const s = deger ? `${deger}, ${r}` : r;
      if (s.length > uz) {
        sigmayan.push(p.code);
        break;
      }
      deger = s;
    }
    const mevcut = p.raf || '';
    if (mevcut === deger) continue;
    // Program yazdıktan sonra Vega'da değiştirilmiş.
    if (kayit.has(p.id) && kayit.get(p.id) !== null && kayit.get(p.id) !== mevcut) elle++;
    yazilacak.push({ id: p.id, deger, mevcut });
  }
  // Önce ilk değer saklanır; yazma yarıda kalsa da eski bilgi kaybolmaz.
  db.tx(() => {
    for (const s of yazilacak) {
      db.run('INSERT INTO vega_alan(alan, product_id, eski, yazilan, updated_at) VALUES(?,?,?,NULL,?) ON CONFLICT(alan, product_id) DO NOTHING', alan, s.id, s.mevcut, now());
    }
  });
  // Yazmadan önceki raf adresi izi bildiğimizle aynıysa, yazdıktan sonraki iz "bilinen" olur: sonraki Vega okuması kendi
  // yazdığımızı değişiklik sanıp alanı yeniden okumaz. Aynı değilse (Vega'da elle değişmiş) dokunulmaz; sonraki okuma alanı okur.
  const izOnce = yazilacak.length && goruntu.iz ? await veriKaynagi.rafIzi(cfg).catch(() => null) : null;
  await veriKaynagi.kartAlanYaz(cfg, alan, yazilacak, (parca) => {
    db.tx(() => {
      for (const s of parca) {
        db.run('UPDATE vega_alan SET yazilan=?, updated_at=? WHERE alan=? AND product_id=?', s.deger, now(), alan, s.id);
        const p = urunIndex.get(s.id);
        if (p) {
          if (s.deger) p.raf = s.deger;
          else delete p.raf;
        }
      }
    });
  });
  if (izOnce !== null && goruntu.iz && goruntu.iz.raf === izOnce) {
    const izSonra = await veriKaynagi.rafIzi(cfg).catch(() => null);
    if (izSonra !== null) {
      goruntu.iz.raf = izSonra;
      // Karttaki yeni raf adresleri önbelleğe de geçsin (açılışta eski adresle karşılaştırıp boşuna yazmasın).
      try {
        goruntuKaydet(goruntu, `${sonKartOzet}|raf`);
      } catch (e) {
        log.hata('Vega önbelleği yazılamadı', e);
      }
    }
  }
  const toplam = tum
    ? db.get(`SELECT COUNT(DISTINCT product_id || shelf) AS n, COUNT(DISTINCT product_id) AS u FROM product_home WHERE 1=1${disla}`)
    : db.get(`SELECT COUNT(*) AS n, COUNT(DISTINCT product_id) AS u FROM product_home WHERE depo=?${disla}`, d);
  if (yazilacak.length) log.bilgi(`Raf adresleri Vega'ya yazıldı (${alan}): ${yazilacak.length} kart${elle ? `, ${elle} kartta Vega'daki elle değişiklik ezildi` : ''}`);
  // Aynı uyarı her yazmada yinelenmez (günlük şişmesin); sayı değişince yeniden yazılır.
  if (sigmayan.length && sigmayan.length !== sonSigmayan) log.uyari(`${alan} alanına sığmayan raf adresi: ${sigmayan.length} kart (ör. ${sigmayan.slice(0, 3).join(', ')}); önce malın durduğu raflar yazıldı`);
  sonSigmayan = sigmayan.length;
  const kullanilmiyor = !tum && !depolar().some((x) => x.ind === d);
  // tumDepolar kapalıysa kartta yalnız raf deposunun zimmetleri olur; başka depodakiler sayılıp görünür kılınır.
  const baska = tum ? { n: 0 } : db.get('SELECT COUNT(*) AS n, COUNT(DISTINCT product_id) AS u FROM product_home WHERE depo<>?', d);
  vegaDurum.rafAdresi = {
    alan,
    depo: d,
    depoAd: tum ? 'bütün depolar' : depoAdi(d),
    tumDepolar: tum,
    yaz: true,
    adres: toplam.n,
    urun: toplam.u,
    baskaDepo: baska.n,
    yazilan: yazilacak.length,
    elle,
    sigmayan: sigmayan.length,
    sigmayanListe: sigmayan.slice(0, 20),
    uzunluk: uz,
    at: now(),
    sureMs: now() - bas,
    kullanilmiyor,
  };
  sonRafYazDurumu = durumAnahtari();
  if (yazilacak.length) degisti();
  return vegaDurum.rafAdresi;
}

/**
 * Yönetici: ürünü bir raftan diğerine taşır (qty boşsa raftakinin hepsi). Mal konan raf ürünün adresi olur, boşalan rafın
 * adresi kalkar. `zimmetTasi`: adres yeni rafa kaynağıyla (elle, Excel) geçer; rafta mal yokken yalnız adresi taşımak için de gerekir.
 */
function tasi(depo, productId, from, to, qty = null, { zimmetTasi = false, kim = 'yönetici' } = {}) {
  const pid = String(productId);
  const a = rafKodu(from);
  const b = rafKodu(to);
  if (!a || !b) throw new Ret('Kaynak ve hedef raf gerekli');
  if (a === b) throw new Ret('Kaynak ve hedef raf aynı');
  if (!RAF_DESEN.test(b)) throw new Ret(`Raf kodu uygun değil: ${b}`);
  const mevcut = miktar(depo, pid, a);
  const q = qty === null || qty === undefined || qty === '' ? mevcut : Number(qty);
  if (!Number.isFinite(q) || q < 0) throw new Ret('Miktar geçersiz');
  if (q - mevcut > EPS) throw new Ret(`${a} rafında ${mevcut} var; ${q} taşınamaz`);
  const zimmet = db.get('SELECT source FROM product_home WHERE depo=? AND product_id=? AND shelf=?', depo, pid, a);
  if (q <= EPS && !(zimmetTasi && zimmet)) throw new Ret(`${a} rafında bu ürün yok`);
  const h = { ts: now(), user: kim, device: 'PC' };
  db.tx(() => {
    if (!rafVarMi(depo, b)) rafEkle(depo, b);
    if (q > EPS) {
      miktarEkle(depo, pid, a, -q, { ...h, kind: 'TRANSFER_OUT', ref: b });
      miktarEkle(depo, pid, b, q, { ...h, kind: 'TRANSFER_IN', ref: a });
    }
    // Vega'dan gelen zimmet kartta durduğu sürece kalır; yeni raf elle zimmetlenir.
    if (zimmetTasi && zimmet) {
      zimmetEkle(depo, pid, b, zimmet.source === 'VEGA' ? 'ADMIN' : zimmet.source);
      if (zimmet.source !== 'VEGA' && mevcut - q <= EPS) adresSil(depo, pid, a);
    }
    if (q > EPS) {
      rafAdresiUydur(depo, pid, a);
      rafAdresiUydur(depo, pid, b);
    }
  });
  return { tasinan: yuvarla(q) };
}

/** Yönetici ekranından raf miktarı düzeltme (0 = raftan kalkar); ürünün raf adresi de uyar. */
function miktarDuzelt(depo, productId, shelf, qty, not = '') {
  const c = rafKodu(shelf);
  db.tx(() => {
    miktarAyarla(depo, productId, c, qty, { kind: 'ADJUST', ref: String(not || 'Yönetici düzeltmesi').slice(0, 100), user: 'yönetici', device: 'PC' });
    rafAdresiUydur(depo, productId, c);
  });
}

/** Raftaki bütün ürünleri ve programdan verilmiş zimmetleri hedef rafa aktarır (raf silinmeden önce). */
function rafBosalt(depo, code, hedef) {
  const a = rafKodu(code);
  const b = rafKodu(hedef);
  if (!b) throw new Ret('Hedef raf gerekli');
  if (a === b) throw new Ret('Kaynak ve hedef raf aynı');
  let urun = 0;
  let zimmet = 0;
  db.tx(() => {
    const pids = new Set(db.all('SELECT product_id FROM location WHERE depo=? AND shelf=? AND qty>0', depo, a).map((r) => r.product_id));
    for (const r of db.all("SELECT product_id FROM product_home WHERE depo=? AND shelf=? AND source<>'VEGA'", depo, a)) pids.add(r.product_id);
    for (const pid of pids) {
      const z = Boolean(db.get("SELECT 1 FROM product_home WHERE depo=? AND product_id=? AND shelf=? AND source<>'VEGA'", depo, pid, a));
      if (miktar(depo, pid, a) > EPS) urun++;
      if (z) zimmet++;
      tasi(depo, pid, a, b, null, { zimmetTasi: z });
    }
  });
  return { urun, zimmet };
}

/**
 * Yönetici: terminalden yapılan rafa kaldırmayı geri alır (yanlış raf, ürün ya da miktar). Raf stoku düşülür; belge satırına bağlıysa
 * belgede kalan miktar geri gelir (terminalde yeniden rafa kaldırılabilir); raf boşalırsa terminalden verilmiş raf adresi de kalkar.
 * Vega'ya yazılmış bir fiş olmadığından Vega'ya dokunulmaz (raf adresi yazımı açıksa kartın raf alanı güncellenir).
 * Rafta o miktar kalmadıysa (sonradan raftan alındı, taşındı) geri alınmaz. Her hareket bir kez geri alınır.
 */
function rafaKaldirmaGeriAl(hareketId, kim = 'yönetici', not = '') {
  const m = db.get('SELECT * FROM movement WHERE id=?', Number(hareketId));
  if (!m) throw new Ret('Hareket bulunamadı');
  if (m.kind !== 'PUTAWAY') throw new Ret('Yalnız rafa kaldırma geri alınabilir');
  if (m.geri_at) throw new Ret('Bu rafa kaldırma zaten geri alındı');
  const q = yuvarla(m.delta);
  if (q <= EPS) throw new Ret('Geri alınacak miktar yok');
  const kayit = m.op_id ? db.get('SELECT payload FROM op WHERE id=?', m.op_id) : null;
  let p = {};
  try {
    p = kayit ? JSON.parse(kayit.payload) : {};
  } catch {
    p = {};
  }
  const satirId = p.lineId ? String(p.lineId) : null;
  // Belgeye bağlı olup işlem kaydı kalmamış eski satır: raf düşülür ama belgede "rafa kalktı" görünür kalırdı.
  if (!kayit && m.ref) throw new Ret('Bu eski kayıt geri alınamaz (işlem kaydı yok); Raflar sayfasından düzeltin');
  // Sanal bekleme deposunda yapılmış eski kayıt: raf kaydı artık malın durduğu depoda.
  const d = depoCoz(m.depo);
  // Özel rafta (SIPARIS SATIS) stok tutulmaz: geri almada düşülecek raf stoku yoktur, yalnız hareket ve belge satırı geri alınır.
  const ozel = ozelRafMi(m.shelf);
  const mevcut = ozel ? q : miktar(d, m.product_id, m.shelf);
  if (q - mevcut > EPS) {
    throw new Ret(`${m.shelf} rafında şu an ${yuvarla(mevcut)} var; ${q} geri alınamaz (sonradan raftan alınmış, taşınmış ya da sayılmış). Önce Raflar sayfasından düzeltin`);
  }
  const notu = String(not || '').trim().slice(0, 300) || null;
  db.tx(() => {
    const geri = { ts: now(), user: kim, device: 'PC', kind: 'PUTAWAY_GERI', ref: m.ref || null };
    if (ozel) ozelHareket(d, m.product_id, m.shelf, -q, geri);
    else miktarEkle(d, m.product_id, m.shelf, -q, geri);
    if (satirId) {
      db.run('UPDATE receipt_shelved SET shelved = MAX(shelved - ?, 0), updated_at=? WHERE line_id=?', q, now(), satirId);
      bekleme.mahsupGeri(satirId, q);
    }
    if (!ozel && miktar(d, m.product_id, m.shelf) <= EPS) terminalZimmetBosalt(d, m.product_id, m.shelf);
    db.run('UPDATE movement SET geri_at=?, geri_user=?, geri_not=? WHERE id=?', now(), kim, notu, m.id);
  });
  log.bilgi(`Rafa kaldırma geri alındı: ${m.shelf} · ürün ${m.product_id} · ${q} (${depoAdi(d)}) · ${kim}${notu ? ` · ${notu}` : ''}`);
  degisti();
  // Gizlenen grup içi belge (bekleme.js) yeniden açılmaz; terminalde bekleyen bir satırı yok.
  return { geriAlinan: q, raf: m.shelf, belgeSatiri: Boolean(satirId && (!p.receiptId || receiptById(String(p.receiptId)))) };
}

/** İşlemi yapan kullanıcının yetki nesnesi; kayıtlı değilse (silinmiş, bilinmeyen ad) null = sınırsız. */
function yetkiBaglam(kullanici) {
  const ad = String(kullanici || '').trim().toLowerCase();
  if (!ad) return null;
  return yetki.baglam(db.get('SELECT username, perms, depots, shelves FROM app_user WHERE username=?', ad), depoAdi);
}

/**
 * Terminal saatindeki bir anı sunucu saatine çevirir. `saatFarki` = sunucu saati − terminal saati (gönderimdeki `sentAt`'ten);
 * bilinmiyorsa (eski terminal) null döner. Gelecekteki an sunucunun şimdisine kırpılır.
 */
function terminalAni(t, saatFarki) {
  const x = Number(t);
  if (saatFarki === null || saatFarki === undefined || !Number.isFinite(x) || x <= 0) return null;
  return Math.min(now(), Math.round(x + saatFarki));
}

function islemUygula(op, cihaz, kullanici, { saatFarki = null } = {}) {
  const p = op.payload || {};
  const user = String(p.user || kullanici || '');
  const device = String(p.device || cihaz || '');
  const ts = Number(op.createdAt) || now();
  // `fiili`: işin terminalde yapıldığı an (sunucu saatiyle). Terminal çevrimdışı kaldıysa iş sunucuya geç gelir; canlı sayım
  // "sayıldıktan sonra rafa ne oldu" sorusunu bu ana göre sorar. Saat farkı bilinmiyorsa işlendiği an.
  const h = { ts: now(), fiili: terminalAni(op.createdAt, saatFarki) ?? now(), user, device, opId: op.id, saatFarki };
  // Terminal ürünleri ana veriden alır; tanınmayan kimlik (demo verisi, başka kurulum) raf stokuna girmesin.
  const bilinen = (pid) => {
    if (goruntu && !urun(pid)) throw new Ret(`Ürün Vega'da bulunamadı (${pid})`);
  };
  // Kullanıcı yetkisi (yetki.js): izin, çalışabileceği depo ve raf sınırı. Kayıtlı olmayan kullanıcı sınırsız sayılır.
  const yk = yetkiBaglam(user);
  const yetkiDenetle = (izin, depoNo = null, raf = null) => {
    const m = yk && yk.denetle(izin, depoNo, raf);
    if (m) {
      log.uyari(`Yetkisiz işlem ${op.type} ${op.id}: ${m} · ${device}`);
      throw new Ret(m, 'YETKI');
    }
  };
  for (const izin of yetki.islemIzinleri(op.type, p)) yetkiDenetle(izin);

  switch (op.type) {
    case 'PUTAWAY': {
      const qty = sayi(p.qty, 'Miktar');
      if (qty <= 0) throw new Ret('Miktar sıfırdan büyük olmalı');
      const pid = String(p.productId || '');
      if (!pid) throw new Ret('Ürün yok');
      bilinen(pid);
      const shelf = rafKodu(p.shelf);
      if (!shelf) throw new Ret('Raf yok');
      // Belge depo bazlı: mal belgenin deposunda rafa kalkar.
      // Ürün bazlı bekleyen listeden (BEK-) gelen kaldırma belgesiz kaydedilir; bekleyen miktar hareketlerden hesaplanır (bekleyenUrunler).
      const bekSatir = String(p.lineId || '').startsWith('BEK-') || String(p.receiptId || '').startsWith('BEK-');
      const belge = p.receiptId && !bekSatir ? receiptById(String(p.receiptId)) : null;
      // Terminal eşitlemeden önce gizlenmiş grup içi belge (bekleme.js): mal yine rafa kondu, miktar açık fatura satırına yazılır.
      const gizli = p.receiptId && !belge && !bekSatir && goruntu ? goruntu.receipts.find((r) => r.id === String(p.receiptId)) : null;
      const depo = belge ? belge.depo : depoCoz(p.depot);
      const ref = belge ? belge.docNo : gizli ? gizli.docNo : bekSatir ? null : p.receiptId || null;
      if (ozelRafMi(shelf)) {
        // Özel raf (SIPARIS SATIS): rafa bekleyen düşer; rafta stok yok, ürüne adres verilmez, Vega'ya bir şey yazılmaz. Raf sınırı uygulanmaz.
        yetkiDenetle(null, depo);
        ozelHareket(depo, pid, shelf, qty, { ...h, kind: 'PUTAWAY', ref });
      } else {
        yetkiDenetle(null, depo, shelf);
        // Mal fiziken rafa kondu; raf tanımı sonradan silinmiş olsa bile kayıt kaybolmasın.
        if (!rafVarMi(depo, shelf)) rafEkle(depo, shelf, { source: 'TERMINAL', note: 'Terminalden geldi' });
        miktarEkle(depo, pid, shelf, qty, { ...h, kind: 'PUTAWAY', ref });
        terminalZimmet(depo, pid, shelf);
      }
      if (p.lineId && !bekSatir) {
        db.run(
          `INSERT INTO receipt_shelved(line_id, receipt_id, product_id, shelved, updated_at) VALUES(?,?,?,?,?)
           ON CONFLICT(line_id) DO UPDATE SET shelved = shelved + excluded.shelved, updated_at = excluded.updated_at`,
          String(p.lineId),
          String(p.receiptId || ''),
          pid,
          qty,
          now(),
        );
        if (gizli) bekleme.gecikmisKayit(String(p.lineId), pid, qty);
      }
      return;
    }
    case 'TRANSFER': {
      const qty = sayi(p.qty, 'Miktar');
      if (qty <= 0) throw new Ret('Miktar sıfırdan büyük olmalı');
      const pid = String(p.productId || '');
      const from = rafKodu(p.from);
      const to = rafKodu(p.to);
      if (!pid || !from || !to) throw new Ret('Eksik bilgi');
      ozelRafReddet(from, to);
      bilinen(pid);
      const depo = depoCoz(p.depot);
      yetkiDenetle(null, depo, from);
      yetkiDenetle(null, depo, to);
      if (from === to) throw new Ret('Kaynak ve hedef raf aynı');
      if (!rafVarMi(depo, to)) rafEkle(depo, to, { source: 'TERMINAL', note: 'Terminalden geldi' });
      // Sunucudaki miktar terminalin gördüğünden azsa eksiye düşmez; fazlası hareket kaydında görünür.
      const once = miktar(depo, pid, from);
      miktarEkle(depo, pid, from, -qty, { ...h, kind: 'TRANSFER_OUT', ref: to });
      miktarEkle(depo, pid, to, qty, { ...h, kind: 'TRANSFER_IN', ref: from });
      if (miktar(depo, pid, from) <= EPS) rafBosaldi(depo, pid, from, once);
      terminalZimmet(depo, pid, to);
      return;
    }
    case 'PICK': {
      // Raftan alma (sevkiyat, üretim, satış için çıkan mal): raf stoku azalır, Vega'ya bir şey yazılmaz.
      const qty = sayi(p.qty, 'Miktar');
      if (qty <= 0) throw new Ret('Miktar sıfırdan büyük olmalı');
      const pid = String(p.productId || '');
      const shelf = rafKodu(p.shelf);
      if (!pid || !shelf) throw new Ret('Eksik bilgi');
      ozelRafReddet(shelf);
      bilinen(pid);
      const depo = depoCoz(p.depot);
      yetkiDenetle(null, depo, shelf);
      // Sunucuda raftaki miktar terminalin gördüğünden azsa eksiye düşmez (miktarAyarla sıfırda keser).
      const once = miktar(depo, pid, shelf);
      miktarEkle(depo, pid, shelf, -qty, { ...h, kind: 'PICK', ref: String(p.note || '').slice(0, 120) || null });
      if (miktar(depo, pid, shelf) <= EPS) rafBosaldi(depo, pid, shelf, once);
      return;
    }
    case 'HOME_REMOVE': {
      // Terminalden yalnız ürünün raf adresi (zimmet) silinir; raf ve raftaki miktar değişmez. Adres yoksa sessizce geçer.
      const pid = String(p.productId || '');
      const shelf = rafKodu(p.shelf);
      if (!pid || !shelf) throw new Ret('Eksik bilgi');
      bilinen(pid);
      const d = depoCoz(p.depot);
      yetkiDenetle(null, d, shelf);
      const s = adresSil(d, pid, shelf);
      if (s.ok || s.kopya) log.bilgi(`Raf adresi silindi: ${shelf} · ürün ${pid} (${depoAdi(d)}${s.kopya ? ` + ${s.kopya} depodaki liste kopyası` : ''}) · ${device} · ${user}`);
      return;
    }
    case 'SINGLE_SHELF_SKIP': {
      // Rafa Kaldır'da "tek rafa düşürülecek" uyarısı verilen ürün tek rafa indirilemiyorsa çalışan bunu bildirir (tekraf.js).
      // Ürün listede yoksa (yönetici kaydı kaldırmış) sessizce geçer; işlem kuyrukta takılı kalmasın.
      const pid = String(p.productId || '');
      if (!pid) throw new Ret('Eksik bilgi');
      const d = depoCoz(p.depot);
      yetkiDenetle(null, d);
      if (require('./tekraf').tekillestirilemez(pid, { depo: d, neden: p.reason, kim: user, cihaz: device, zaman: h.fiili })) {
        log.bilgi(`Tek rafa düşürülemiyor: ürün ${pid} (${depoAdi(d)}) · ${String(p.reason || '').slice(0, 80)} · ${device} · ${user}`);
      }
      return;
    }
    case 'COUNT_SUBMIT':
      sayimKaydet(op, p, { ...h, ts: now() }, ts, yetkiDenetle);
      if (p.finish) sayimPersonelBitti(String(p.sessionId || ''), user);
      return;
    case 'COUNT_FINISH': {
      // Personel bazlı sayımda sayacak bir şeyi kalmayan kişi, sayım göndermeden bitirir.
      const s = db.get('SELECT * FROM count_session WHERE id=?', String(p.sessionId || ''));
      if (!s) {
        sayimSilinmisse(String(p.sessionId || ''));
        throw new Ret('Sayım sunucuda bulunamadı');
      }
      yetkiDenetle(null, s.depo);
      sayimPersonelDenetle(s, user);
      sayimPersonelBitti(s.id, user);
      return;
    }
    case 'SHELF_ARRANGE':
      rafDuzenle(p, { ...h, ts: now() }, ts, yetkiDenetle);
      return;
    case 'SHELF_ADD': {
      // Terminalde okutulan tanımsız raf etiketi orada raf olarak eklenir.
      const kod = rafKodu(p.code);
      if (!rafKoduGecerli(kod)) throw new Ret(`Geçersiz raf kodu: ${kod}`);
      // Özel raf zaten her terminalde tanımlıdır (ana veride specialShelves); raf kaydı açılmaz.
      if (ozelRafMi(kod)) return;
      const d = depoCoz(p.depot);
      yetkiDenetle(null, d, kod);
      if (!rafVarMi(d, kod)) {
        rafEkle(d, kod, { source: 'TERMINAL', note: `${device} · ${user}` });
        log.bilgi(`Terminalden raf eklendi: ${kod} (${depoAdi(d)}) · ${device} · ${user}`);
      }
      return;
    }
    case 'ORDER_PICK':
      // v3 sipariş hazırlama (siparis.js): toplanan mal raftan düşer, satırın toplananı artar, eksik kararı yazılır.
      require('./siparis').uygula(op, p, h, { Ret, bilinen, yetkiDenetle });
      return;
    case 'TRANSFER_SEND':
    case 'TRANSFER_RECEIVE':
      // Depolar arası transfer: raf stoku burada, Vega'ya 128/129 fişi arka planda yazılır (transfer.js).
      // Gönderimde gönderen (çıkış) depo, kabulde alan depo kullanıcının çalışabileceği depo olmalı.
      require('./transfer').uygula(op, p, h, { Ret, bilinen, yetkiDenetle, rafIzinli: (raf) => !yk || yk.rafVar(raf) });
      return;
    default:
      throw new Ret(`Bilinmeyen işlem türü: ${op.type}`);
  }
}

const saatYaz = (t) => new Date(t).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Sayımın notuna (yönetici ekranında görünür) bir satır ekler ve günlüğe yazar. */
function sayimNotEkle(sid, metin) {
  const s = db.get('SELECT no, note FROM count_session WHERE id=?', sid);
  if (!s) return;
  if (!String(s.note || '').includes(metin)) db.run('UPDATE count_session SET note=? WHERE id=?', [s.note, metin].filter(Boolean).join(' · ').slice(-2000), sid);
  log.uyari(`Sayım ${s.no}: ${metin}`);
}

/** Terminal saydıktan sonra Vega'dan kalkan kartın satırı işlenemez; sayılan sessizce düşmesin diye kart no, raf ve adet nota yazılır. */
function sayimBilinmeyenNot(sid, p, h) {
  const l = (Array.isArray(p.lines) ? p.lines : []).filter((x) => Number(x.counted) > 0 && goruntu && !urun(String(x.productId)));
  if (!l.length) return;
  const liste = l.slice(0, 20).map((x) => `kart ${x.productId}${p.shelfless ? '' : ` ${rafKodu(x.shelf)}`} ${yuvarla(x.counted)} adet`).join(', ');
  sayimNotEkle(sid, `${h.user} (${h.device}): Vega'da bulunamayan ${l.length} ürün alınmadı (${liste}${l.length > 20 ? ', …' : ''})`);
}

/** Rafı aynı sayımda `an`dan sonra başka kişi/terminal saydıysa { user, device, at }; yoksa ya da zamanı bilinmiyorsa null. */
function dahaYeniSayim(sid, raf, an, h) {
  if (!an) return null;
  const r = db.get('SELECT user, device, submitted_at FROM count_shelf WHERE session_id=? AND shelf=?', sid, raf);
  if (!r || (String(r.user || '') === h.user && String(r.device || '') === h.device)) return null;
  const l = db.get('SELECT COUNT(*) AS n, MAX(ref_ts) AS t FROM count_line WHERE session_id=? AND shelf=?', sid, raf);
  // Boş sayılan rafın satırı yoktur: gönderildiği an. Satırı olup zamanı olmayan (eski terminal) karşılaştırılamaz.
  const at = l.n ? l.t : r.submitted_at;
  return at && at > an ? { user: r.user, device: r.device, at } : null;
}

/**
 * Gönderimdeki son okutma anı (sunucu saatiyle); zaman bilgisi yoksa `yoksa`. Sayım, döneme gönderildiği değil sayıldığı anla girer:
 * yeni dönem açılmadan önce okutulan raf sonradan gönderilse de yeni dönemde sayılmış görünmez.
 */
function sonOkutmaAni(p, h, yoksa) {
  const z = sayimZamanlari(p, rafGonderimi(p).satirlar, h.saatFarki);
  return z ? Math.min(yoksa, Math.max(...[...z.raf.values()].map((x) => x.end), ...z.satir.values())) : yoksa;
}

/**
 * Onaylanmış raf sayımına çevrimdışı kalmış terminalden gelen gönderim: onaylanmış sayım değişmez, gelen sayım onay bekleyen ayrı bir
 * sayım olur. Olması gereken stok bütün rafların toplamı olduğundan fark doğru çıkar.
 */
function gecGelenSayim(s, h, op, p) {
  const id = `${s.id}~${op.id}`;
  db.run(
    `INSERT INTO count_session(id, no, title, blind, kind, status, source, note, created_at, closed_at, depo, scope)
     VALUES(?,?,?,?,?,'CLOSED','TERMINAL',?,?,?,?,?)`,
    id, sayimNo(), `${s.title} · geç gelen`.slice(0, 80), s.blind, s.kind, `${s.no} onaylandıktan sonra geldi: ${h.user} (${h.device})`, sonOkutmaAni(p, h, h.fiili), now(), s.depo, s.scope || '',
  );
  db.run('INSERT INTO count_product(session_id, product_id) SELECT ?, product_id FROM count_product WHERE session_id=?', id, s.id);
  log.uyari(`Onaylanmış ${s.no} sayımına geç gelen gönderim ayrı sayım olarak açıldı: ${h.user} (${h.device})`);
  return db.get('SELECT * FROM count_session WHERE id=?', id);
}

/** Silinmiş sayıma gelen gönderim işlenmez; terminalin Kuyruk'unda nedeniyle durur, okutulanlar orada görünür. */
function sayimSilinmisse(sid) {
  const x = db.get('SELECT no FROM silinen_sayim WHERE id=?', sid);
  if (x) throw new Ret(`${x.no} yönetici programında silindi`);
}

function sayimKaydet(op, p, h, olusturma, yetkiDenetle = () => {}) {
  let sid = String(p.sessionId || '');
  if (!sid) throw new Ret('Sayım kimliği yok');
  let s = db.get('SELECT * FROM count_session WHERE id=?', sid);
  if (!s) {
    sayimSilinmisse(sid);
    if (!sid.startsWith('LOCAL-')) throw new Ret('Sayım sunucuda bulunamadı');
    // Terminalde başlatılmış serbest sayım: yönetici incelesin diye kapalı olarak açılır.
    db.run(
      `INSERT INTO count_session(id, no, title, blind, kind, status, source, note, created_at, closed_at, depo)
       VALUES(?,?,?,?, 'RAF', 'CLOSED', 'TERMINAL', ?, ?, ?, ?)`,
      sid,
      String(p.no || sid),
      String(p.title || 'Serbest sayım'),
      p.blind === true ? 1 : 0,
      `${h.device} · ${h.user}`,
      sonOkutmaAni(p, h, olusturma),
      now(),
      depoCoz(p.depot),
    );
    s = db.get('SELECT * FROM count_session WHERE id=?', sid);
  }
  // Kapatılmış (onay bekleyen) sayıma geç gelen gönderim alınır; iptal ya da onaylanmış sayım raf miktarını değiştirmez.
  if (s.status === 'CANCELLED') throw new Ret(`${s.no} yönetici programında iptal edildi`);
  const depo = s.depo;
  yetkiDenetle(null, depo);
  sayimPersonelDenetle(s, h.user);
  if (s.kind === 'RAFSIZ') {
    // Rafsızda fark terminallerin toplamından çıkar; geç gelen parça tek başına ayrı sayım olsa ürünü eksik gösterirdi.
    if (s.status === 'APPROVED') throw new Ret(`${s.no} onaylandı. Saydıklarınız Kuyruk'ta duruyor: yönetici onayı geri alınca "Yeniden dene"ye basın`);
    return rafsizSayimKaydet(s, p, h);
  }
  const ref = s.no;
  const { raflar: tumRaflar, satirlar: tumSatirlar } = rafGonderimi(p);
  // Ürün bazlı sayım: yalnız sayımın ürünleri işlenir (terminal zaten filtreler; eski/yanlış terminal için sunucuda da).
  const urunSinir = sayimUrunleri(sid);
  const satirlar = urunSinir ? tumSatirlar.filter((l) => urunSinir.has(String(l.productId))) : tumSatirlar;
  // Kullanıcının raf sınırı dışındaki raf gönderimde varsa hiçbiri uygulanmaz (işlem tek SQLite işleminde geri alınır).
  for (const raf of tumRaflar) yetkiDenetle(null, depo, raf);
  // Canlı sayım (2.2.0+ terminal): rafın açıldığı ve ürünün son okutulduğu an. Yoksa (eski terminal) raf okutulana eşitlenir.
  const zaman = sayimZamanlari(p, satirlar, h.saatFarki);
  const gonderim = now();
  sayimBilinmeyenNot(sid, p, h);
  // Çevrimdışı kalan terminalin sayımı saatler sonra gelebilir: raf bu arada başkasınca yeniden sayıldıysa yeni sayım geçerli kalır.
  const raflar = tumRaflar.filter((raf) => {
    const y = zaman && dahaYeniSayim(sid, raf, zaman.raf.get(raf)?.end, h);
    if (!y) return true;
    sayimNotEkle(sid, `${raf}: ${h.user} (${h.device}) ${saatYaz(zaman.raf.get(raf).end)} sayımı geç geldi, ${y.user || y.device} ${saatYaz(y.at)} sayımı geçerli`);
    return false;
  });
  if (s.status === 'APPROVED') {
    if (!raflar.length) return;
    s = gecGelenSayim(s, h, op, p);
    sid = s.id;
  }
  // Ürün bazlı sayımda rafta aranan ürünler: raf sayılıp ürün okutulmadıysa "rafta yok" (0) diye yazılır. Stok kaydı olmadığından terminal
  // satır göndermez; yazılmasa ürün "sayılmadı" görünür ve yeniden saydırılırdı.
  const aranan = new Map();
  for (const [pid, l] of Object.entries((urunSinir && sayimUrunRaflari(String(p.sessionId))) || {})) {
    for (const raf of l.split(',')) aranan.set(rafKodu(raf), [...(aranan.get(rafKodu(raf)) || []), pid]);
  }
  // Ürün başına sayımın fiziksel zaman aralığı: ilk = ürünün sayıldığı rafın en erken açılışı, son = en geç okutulduğu an.
  const urunAraligi = new Map();
  const baskaSayimda = new Set();
  for (const raf of raflar) {
    if (!rafVarMi(depo, raf)) rafEkle(depo, raf, { source: 'TERMINAL', note: 'Sayımdan geldi' });
    db.run(
      `INSERT INTO count_shelf(session_id, shelf, user, device, submitted_at) VALUES(?,?,?,?,?)
       ON CONFLICT(session_id, shelf) DO UPDATE SET user=excluded.user, device=excluded.device, submitted_at=excluded.submitted_at`,
      sid,
      raf,
      h.user,
      h.device,
      gonderim,
    );
    const rz = zaman && zaman.raf.get(raf);
    const canli = rz ? { acilis: rz.start, satirAni: zaman.satir, opId: h.opId, sid } : null;
    rafiOkutulanaCek(depo, raf, satirlar, olusturma, { ...h, kind: 'COUNT', ref }, (pid, x, once, k1) => {
      db.run(
        `INSERT INTO count_line(session_id, shelf, product_id, terminal_system, server_before, counted, user, device, submitted_at,
           ref_ts, hareket_sonra, hareket_arada)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(session_id, shelf, product_id) DO UPDATE SET terminal_system=excluded.terminal_system,
           server_before=excluded.server_before, counted=excluded.counted, user=excluded.user, device=excluded.device,
           submitted_at=excluded.submitted_at, ref_ts=excluded.ref_ts, hareket_sonra=excluded.hareket_sonra, hareket_arada=excluded.hareket_arada`,
        sid,
        raf,
        pid,
        x.system,
        once,
        x.counted,
        h.user,
        h.device,
        gonderim,
        k1 ? k1.ref : null,
        k1 ? k1.sonra : 0,
        k1 ? k1.arada : 0,
      );
      if (k1?.baskaSayim) baskaSayimda.add(raf);
      const a = urunAraligi.get(pid) || { ilk: Infinity, son: -Infinity, zamanli: true };
      if (k1) {
        a.ilk = Math.min(a.ilk, canli.acilis);
        a.son = Math.max(a.son, k1.ref);
      } else {
        a.zamanli = false;
        a.ilk = Math.min(a.ilk, gonderim);
        a.son = Math.max(a.son, gonderim);
      }
      urunAraligi.set(pid, a);
    }, { canli, urunSinir, aranan: aranan.get(raf) });
  }
  if (baskaSayimda.size) sayimNotEkle(sid, `${[...baskaSayimda].join(', ')}: ${h.user} (${h.device}) sayımından sonra başka bir sayımda sayıldı, raf miktarı yeni sayımdaki gibi kaldı`);
  // Vega farkı sonraki Vega okumasında dondurulur (sayimDondur); ürün aynı sayımda yeniden gönderilirse aralık genişler.
  for (const [pid, a] of urunAraligi) {
    db.run(
      `INSERT INTO count_urun(session_id, product_id, ilk_ts, son_ts, gonderim_at, zamanli, durum) VALUES(?,?,?,?,?,?,'BEKLIYOR')
       ON CONFLICT(session_id, product_id) DO UPDATE SET ilk_ts=MIN(ilk_ts, excluded.ilk_ts), son_ts=MAX(son_ts, excluded.son_ts),
         gonderim_at=excluded.gonderim_at, zamanli=MIN(zamanli, excluded.zamanli), durum='BEKLIYOR'`,
      sid,
      pid,
      a.ilk,
      a.son,
      gonderim,
      a.zamanli ? 1 : 0,
    );
  }
  if (urunAraligi.size) sayimDondurmaIste();
}

// ---- Personel bazlı sayım (2026-12-24) ------------------------------------------------------------
// Sayım açılırken kullanıcı seçilirse yalnız onların terminalinde görünür ve yalnız onlardan gönderim alınır. Her biri terminalden
// bitirince (gönderimde `finish` ya da COUNT_FINISH) sayım kapanır, onay bekleyene düşer. Seçim yoksa sayım herkese açıktır.

const sayimPersonelAdi = (x) => String(x || '').trim().toLowerCase();

/** Sayımın verildiği kullanıcılar: [{ username, name, aktif, bittiAt }]; herkese açık sayımda boş. */
function sayimPersoneli(sid) {
  return db
    .all('SELECT c.username, c.bitti_at, u.name, u.active FROM count_user c LEFT JOIN app_user u ON u.username=c.username WHERE c.session_id=? ORDER BY c.username', sid)
    .map((r) => ({ username: r.username, name: r.name || r.username, aktif: Boolean(r.active), bittiAt: r.bitti_at || null }));
}

/** Seçilen kullanıcıları doğrular (açık kullanıcı, sayım izni, deponun yetkisi); kullanıcı adlarını döner. */
function sayimPersonelDogrula(depoNo, liste) {
  const hata = (m) => Object.assign(new Error(m), { status: 400 });
  const adlar = [...new Set((Array.isArray(liste) ? liste : []).map(sayimPersonelAdi).filter(Boolean))];
  for (const ad of adlar) {
    const u = db.get('SELECT username, active, perms, depots, shelves FROM app_user WHERE username=?', ad);
    if (!u || !u.active) throw hata(`Kullanıcı yok ya da kapalı: ${ad}`);
    const red = yetki.baglam(u, depoAdi).denetle('count', depoNo);
    if (red) throw hata(red);
  }
  return adlar;
}

function sayimPersonelYaz(sid, adlar) {
  for (const ad of adlar) db.run('INSERT OR IGNORE INTO count_user(session_id, username) VALUES(?,?)', sid, ad);
}

function sayimPersonelDenetle(s, user) {
  const l = sayimPersoneli(s.id);
  if (l.length && !l.some((x) => x.username === sayimPersonelAdi(user))) {
    throw new Ret(`${s.no} yalnız şu kişilere verildi: ${l.map((x) => x.name).join(', ')}`);
  }
}

/** Kullanıcı sayımını bitirdi. Kapatılmış ya da silinmiş kullanıcı beklenmez; bekleyen kalmadıysa sayım kapanır. */
function sayimPersonelBitti(sid, user) {
  db.run('UPDATE count_user SET bitti_at=? WHERE session_id=? AND username=?', now(), sid, sayimPersonelAdi(user));
  const l = sayimPersoneli(sid);
  if (!l.length || l.some((x) => x.aktif && !x.bittiAt)) return;
  if (!db.get("SELECT 1 FROM count_session WHERE id=? AND status='OPEN'", sid)) return;
  db.run("UPDATE count_session SET status='CLOSED', closed_at=? WHERE id=?", now(), sid);
  log.bilgi(`Sayım terminalden kapatıldı: ${sid} (${l.map((x) => x.username).join(', ')})`);
}

/** Sayım yeniden açıldı: herkes yeniden bitirecek. */
function sayimPersonelSifirla(sid) {
  db.run('UPDATE count_user SET bitti_at=NULL WHERE session_id=?', sid);
}

/** Ürün bazlı sayımın ürün kimlikleri (Set); sayım tüm ürünleri kapsıyorsa null. */
function sayimUrunleri(sid) {
  const l = db.all('SELECT product_id FROM count_product WHERE session_id=?', sid);
  return l.length ? new Set(l.map((r) => String(r.product_id))) : null;
}

/**
 * Ürün bazlı sayıma en çok bu kadar ürün girer. 300'dü; Ortaş birleşik listeden 500'den fazlasını yeniden saydırıyor (İsmail, 2026-12-31).
 * Kalan sınır yalnız yanlışlıkla bütün kataloğun verilmesine karşıdır.
 */
const SAYIM_URUN_SINIR = 20000;

/** Sayımın ürünlerini ve biliniyorsa ürünün sayılacağı rafları (Map: ürün → [raf]) yazar. */
function sayimUrunYaz(sid, pidler, urunRafi = new Map()) {
  for (const pid of pidler) db.run('INSERT OR IGNORE INTO count_product(session_id, product_id, shelves) VALUES(?,?,?)', sid, pid, (urunRafi.get(pid) || []).join(','));
}

/** Ürün bazlı sayımda ürünün sayılacağı raflar: { ürün: 'A-01,A-02' }; hiçbiri bilinmiyorsa null. */
function sayimUrunRaflari(sid) {
  const l = db.all("SELECT product_id, shelves FROM count_product WHERE session_id=? AND shelves<>''", sid);
  return l.length ? Object.fromEntries(l.map((r) => [String(r.product_id), r.shelves])) : null;
}

const rafBolgesi = (raf) => String(raf || '').split('-')[0];

/**
 * Ürünün bu depodaki raf adreslerini veren işlev: (pid) → [raf]. Rafında stok görünmese de adres sayım sırasında bakılacak yerdir
 * (İsmail, 2027-01-02: "ürünün 2 raf adresi var, 1. rafa gitti baktı yok, 2. rafı göstermiyor").
 * Paketle gelen liste (IMPORT) ve Vega kartı depodan bağımsızdır, her depoya kopyalanır: Toybelen'de Merkez'in KAT rafları da adres
 * görünür. Bunlardan yalnız bölgesi (TK2, KAT …) gerçekten bu depoda kullanılanlar alınır; bölge, stokun ve terminalden/elle verilmiş
 * adreslerin en çok olduğu deponundur.
 */
function adresBulucu(depo) {
  const sayac = new Map();
  for (const x of db.all(
    `SELECT depo, shelf, COUNT(*) AS n FROM (SELECT depo, shelf FROM location WHERE qty>0
       UNION ALL SELECT depo, shelf FROM product_home WHERE source NOT IN ('IMPORT','VEGA')) GROUP BY depo, shelf`,
  )) {
    const b = rafBolgesi(x.shelf);
    if (!sayac.has(b)) sayac.set(b, new Map());
    sayac.get(b).set(x.depo, (sayac.get(b).get(x.depo) || 0) + x.n);
  }
  const bizim = (raf) => {
    const m = sayac.get(rafBolgesi(raf));
    return Boolean(m?.get(depo)) && m.get(depo) >= Math.max(...m.values());
  };
  return (pid) =>
    db.all('SELECT shelf, source FROM product_home WHERE depo=? AND product_id=? ORDER BY shelf', depo, pid)
      .filter((x) => !ozelRafMi(x.shelf) && rafVarMi(depo, x.shelf) && (!['IMPORT', 'VEGA'].includes(x.source) || bizim(x.shelf)))
      .map((x) => x.shelf);
}

/** Raflı sayıma giren ürünlerin raflarına, stok görünmeyen öteki raf adreslerini ekler (rafı hiç bulunmayan ürüne dokunmaz). */
function adresleriEkle(depo, urunRafi) {
  const adresler = adresBulucu(depo);
  for (const [pid, l] of urunRafi) urunRafi.set(pid, [...new Set([...l, ...adresler(pid)])]);
}

/** Rafsız sayımda bir terminalin gönderimi count_line'da bu anahtarla (raf sütununda) durur. */
const RAFSIZ_ONEK = '#';
const rafsizAnahtar = (device) => RAFSIZ_ONEK + String(device || '?');

/**
 * Rafsız (envanter) sayım (Ortaş İsmail, 2026-11-23: Zincir ve Ramazan'da bütün depolar). Raf okutulmaz, raf stoku değişmez;
 * ürün başına sayılan toplam Vega stokuyla karşılaştırılır. Her terminal kendi sayısını gönderir ve her gönderim o terminalin
 * önceki gönderiminin yerine geçer (terminal bütün listesini yeniden gönderir); ürün toplamı terminallerin toplamıdır.
 */
function rafsizSayimKaydet(s, p, h) {
  // Raf okutan eski terminal rafsız sayıma raf stoku yazardı: reddedilir, kuyrukta hata olarak görünür.
  if (!p.shelfless) throw new Ret(`${s.no} rafsız sayım; terminali güncelleyin (2.5.0 ve sonrası)`);
  const sid = s.id;
  const anahtar = rafsizAnahtar(h.device);
  const gonderim = now();
  const saatFarki = h.saatFarki;
  const sayilan = new Map();
  // Ürün bazlı rafsız sayım (yeniden sayım): yalnız sayımın ürünleri alınır; terminal zaten filtreler, eski terminal için sunucuda da.
  const urunSinir = sayimUrunleri(sid);
  for (const l of Array.isArray(p.lines) ? p.lines : []) {
    const pid = String(l.productId || '');
    if (!pid || (goruntu && !urun(pid)) || (urunSinir && !urunSinir.has(pid))) continue;
    const x = sayilan.get(pid) || { q: 0, at: null };
    x.q += Math.max(0, sayi(l.counted, 'Sayılan'));
    const at = saatFarki === null || saatFarki === undefined ? null : terminalAni(l.at, saatFarki);
    if (at !== null) x.at = Math.max(x.at ?? at, at);
    sayilan.set(pid, x);
  }
  // Kuyrukta hata almış eski gönderim, aynı terminalin sonraki gönderiminden sonra yeniden denenirse yenisinin yerine geçmesin.
  const enYeni = Math.max(0, ...[...sayilan.values()].map((x) => x.at || 0));
  const kayitli = Number(db.get('SELECT MAX(ref_ts) AS t FROM count_line WHERE session_id=? AND shelf=?', sid, anahtar)?.t || 0);
  if (enYeni && kayitli > enYeni) {
    const varOlan = new Set(db.all('SELECT product_id FROM count_line WHERE session_id=? AND shelf=?', sid, anahtar).map((r) => r.product_id));
    const eksik = [...sayilan.keys()].filter((pid) => !varOlan.has(pid)).length;
    sayimNotEkle(sid, `${h.device}: ${saatYaz(enYeni)} gönderimi geç geldi, ${saatYaz(kayitli)} gönderimi geçerli${eksik ? ` (eskisinde olup yenisinde olmayan ${eksik} ürün var, kontrol edin)` : ''}`);
    return;
  }
  sayimBilinmeyenNot(sid, p, h);
  const eski = db.all('SELECT product_id FROM count_line WHERE session_id=? AND shelf=?', sid, anahtar).map((r) => r.product_id);
  db.run('DELETE FROM count_line WHERE session_id=? AND shelf=?', sid, anahtar);
  for (const [pid, x] of sayilan) {
    db.run(
      `INSERT INTO count_line(session_id, shelf, product_id, terminal_system, server_before, counted, user, device, submitted_at, ref_ts)
       VALUES(?,?,?,0,0,?,?,?,?,?)`,
      sid, anahtar, pid, yuvarla(x.q), h.user, h.device, gonderim, x.at,
    );
    // Vega farkı ürünün sayıldığı anda dondurulur; terminaller farklı saatlerde saydıysa aralık genişler.
    const ilk = x.at ?? gonderim;
    db.run(
      `INSERT INTO count_urun(session_id, product_id, ilk_ts, son_ts, gonderim_at, zamanli, durum) VALUES(?,?,?,?,?,?,'BEKLIYOR')
       ON CONFLICT(session_id, product_id) DO UPDATE SET ilk_ts=MIN(ilk_ts, excluded.ilk_ts), son_ts=MAX(son_ts, excluded.son_ts),
         gonderim_at=excluded.gonderim_at, zamanli=MIN(zamanli, excluded.zamanli), durum='BEKLIYOR'`,
      sid, pid, ilk, ilk, gonderim, x.at === null ? 0 : 1,
    );
  }
  // Bu terminalin önceki gönderiminde olup artık olmayan ürünün toplamı değişti: farkı yeniden dondurulur.
  for (const pid of eski) {
    if (!sayilan.has(pid)) db.run("UPDATE count_urun SET gonderim_at=?, durum='BEKLIYOR' WHERE session_id=? AND product_id=?", gonderim, sid, pid);
  }
  if (sayilan.size || eski.length) sayimDondurmaIste();
}

// ---- Sayımda çakışma uyarısı (2.5.0) -------------------------------------------------------------
// Aynı rafı ya da (rafsız sayımda) aynı ürünü iki terminal sayarsa terminal sorar. Terminal rafı açınca / ürünü ilk okutunca
// bildirir; cevapta öbür terminallerin o rafı/ürünü saymaya başladığı ya da gönderdiği görünür. Uyarıdır, işlemi engellemez.
// Bildirimler bellekte durur (yönetici yeniden başlarsa yalnız gönderilmiş sayımlar görünür).
const sayimIzleri = new Map(); // oturum → Map(anahtar → Map(cihaz → { user, at }))
const IZ_OMUR_MS = 24 * 3600 * 1000;
// İzler bellekte: terminal bu değer değişince (program yeniden başladı) saydıklarını yeniden bildirir.
const ACILIS = Date.now();

/** Bu sayımda raf açmış / ürün okutmuş ama henüz göndermemiş terminaller: [{ user, device, at, raflar }]. Bilgidir. */
function sayimGondermeyen(sid, rafsiz) {
  const out = new Map();
  const son = new Map();
  const t = rafsiz ? 'count_line' : 'count_shelf';
  for (const r of db.all(`SELECT device, user, MAX(submitted_at) AS at FROM ${t} WHERE session_id=? GROUP BY device, user`, sid)) son.set(`${r.device}|${r.user || ''}`, r.at);
  for (const [anahtar, m] of sayimIzleri.get(sid) || []) {
    for (const [device, x] of m) {
      const k = `${device}|${x.user || ''}`;
      if (now() - x.at > IZ_OMUR_MS || (son.get(k) || 0) >= x.at) continue;
      if (!out.has(k)) out.set(k, { user: x.user || '', device, at: x.at, raflar: [] });
      const o = out.get(k);
      o.at = Math.max(o.at, x.at);
      if (!rafsiz) o.raflar.push(anahtar.replace(/^R:/, ''));
    }
  }
  return [...out.values()].map((o) => ({ ...o, raflar: o.raflar.sort() }));
}

/**
 * { sessionId, shelf | productId, user, device } → { baska: [{ device, user, at, durum: 'SAYIYOR' | 'GONDERDI', adet? }] }.
 * Raf sayımında anahtar raf, rafsız sayımda ürün. Kendi cihazının kaydı dönmez.
 */
function sayimIzle({ sessionId, shelf, productId, depot, qty, user = '', device = '' }) {
  const sid = String(sessionId || '');
  const s = sid ? db.get('SELECT id, kind, status, depo, kaynak, donem FROM count_session WHERE id=?', sid) : null;
  // Raflı sayımda ürün okutuldu (raf + ürün birlikte gelir): başka rafta sayan var mı.
  if (productId && shelf && s?.kind !== 'RAFSIZ') return { baska: [], acilis: ACILIS, raflar: sayimUrunIzle(sid, s, { shelf, productId, depot, qty, user, device }) };
  if (!s) return { baska: [] };
  const rafsiz = s.kind === 'RAFSIZ';
  const raf = rafsiz ? null : rafKodu(shelf);
  const pid = rafsiz ? String(productId || '') : null;
  const anahtar = rafsiz ? (pid ? `U:${pid}` : null) : raf ? `R:${raf}` : null;
  if (!anahtar) return { baska: [] };
  const ben = String(device || '');
  const t = now();
  for (const [k, m] of sayimIzleri) {
    for (const [a, c] of m) {
      for (const [d, x] of c) if (t - x.at > IZ_OMUR_MS) c.delete(d);
      if (!c.size) m.delete(a);
    }
    if (!m.size) sayimIzleri.delete(k);
  }
  if (!sayimIzleri.has(sid)) sayimIzleri.set(sid, new Map());
  const m = sayimIzleri.get(sid);
  if (!m.has(anahtar)) m.set(anahtar, new Map());
  const c = m.get(anahtar);
  const baska = new Map();
  // Gönderilmiş sayım: raf sayımında count_shelf, rafsızda o ürünün cihaz satırı (miktarıyla).
  const gonderilen = rafsiz
    ? db.all('SELECT device, user, submitted_at AS at, counted FROM count_line WHERE session_id=? AND product_id=?', sid, pid)
    : db.all('SELECT device, user, submitted_at AS at FROM count_shelf WHERE session_id=? AND shelf=?', sid, raf);
  for (const g of gonderilen) {
    if (String(g.device) === ben) continue;
    baska.set(String(g.device), { device: g.device, user: g.user || '', at: g.at, durum: 'GONDERDI', ...(rafsiz ? { adet: yuvarla(g.counted) } : {}) });
  }
  for (const [d, x] of c) {
    if (d === ben || baska.has(d)) continue;
    baska.set(d, { device: d, user: x.user, at: x.at, durum: 'SAYIYOR' });
  }
  c.set(ben, { user: String(user || '').slice(0, 60), at: t });
  return { baska: [...baska.values()].sort((a, b) => a.at - b.at) };
}

// Raflı sayımda ürün izi (Ortaş İsmail, 2026-12-25: "KAT-3'te sayıldı, başkası aynı ürünü KAT-2'de okutursa haber versin").
// Terminal ürünü bir rafta ilk okutunca bildirir. Aynı anda ayrı sayımlar da sürebildiği için (kişi başına sayım, terminalde başlatılan
// serbest sayım) iz sayıma değil depoya göredir. Adet değiştikçe yeniden bildirir: terminal raflardaki toplamı gösterir ("30 yukarıda,
// 49 burada = 79; sistemde 80, 1 eksik"), öteki kişinin sayımını göndermesi beklenmez. Adet 0 ise iz silinir (okuttuğunu sildi).
const urunIzleri = new Map(); // "depo|ürün" → Map("sayım|raf|cihaz|kişi" → { sid, raf, device, user, at, adet })
let urunIzTemizlik = 0;

/** Silinen sayımların "şu an sayılıyor" izleri de kalkar; yeni sayımda eski okutma başka rafta sayılmış gibi görünmesin. */
function sayimIzTemizle(idler) {
  for (const id of idler) sayimIzleri.delete(id);
  for (const [k, m] of urunIzleri) {
    for (const [a, x] of m) if (idler.has(x.sid)) m.delete(a);
    if (!m.size) urunIzleri.delete(k);
  }
}

/**
 * Ürünün aynı depoda bitmemiş (açık ya da onay bekleyen) raf sayımlarında sayıldığı öteki raflar:
 * [{ shelf, device, user, at, durum: 'SAYIYOR' | 'GONDERDI', adet?, sayimNo? }], en yenisi önce. `sayimNo` yalnız başka sayımsa;
 * başka sayımın 24 saatten eski kaydı alınmaz (o günden beri mal hareket etmiştir, toplama katılırsa yanıltır).
 */
function sayimUrunIzle(sid, s, { shelf, productId, depot, qty, user, device }) {
  // Terminalde başlatılan serbest sayım gönderilene kadar sunucuda yoktur; deposunu terminal söyler.
  if (!s && !(sid.startsWith('LOCAL-') && depot)) return [];
  const depo = s ? s.depo : depoCoz(depot);
  const raf = rafKodu(shelf);
  const pid = String(productId);
  if (!raf) return [];
  const ben = String(device || '');
  const kisi = String(user || '').slice(0, 60);
  const t = now();
  if (t - urunIzTemizlik > 10 * 60000) {
    urunIzTemizlik = t;
    for (const [k, m] of urunIzleri) {
      for (const [a, x] of m) if (t - x.at > IZ_OMUR_MS) m.delete(a);
      if (!m.size) urunIzleri.delete(k);
    }
  }
  // Yeniden sayımda ürünün kaynak sayımda sayılmış olması beklenen durumdur; uyarı olmaz.
  const kaynaklar = sayimAtalari(s?.id);
  // Aynı sayımda aynı rafı raf uyarısı söyler; kendi göndermediği raflarını terminal kendisi bilir. Kendi gönderdiği alınır:
  // sayım kapanıp yeniden açıldıysa terminalde o satırlar artık yoktur, toplam eksik çıkardı.
  const ilgili = (x, gonderildi) => !kaynaklar.has(x.sid) && !(x.sid === sid && x.raf === raf) && (x.sid === sid || t - x.at <= IZ_OMUR_MS)
    && !(String(x.device) === ben && String(x.user || '') === kisi && !gonderildi);
  const anahtar = (x) => `${x.sid}|${x.raf}|${x.device}|${x.user || ''}`;
  const bulunan = new Map();
  // Yalnız aynı sayım dönemi: eski dönemde sayılan raf yeni sayımın toplamına girmez.
  const donem = s ? s.donem : db.get('SELECT id FROM sayim_donem WHERE depo=? AND bit IS NULL', depo)?.id || '';
  const gonderilen = db.all(
    `SELECT s.id AS sid, s.no AS no, l.shelf AS raf, l.device, l.user, l.submitted_at AS at, l.counted FROM count_session s JOIN count_line l ON l.session_id=s.id
     WHERE s.depo=? AND s.kind<>'RAFSIZ' AND s.status IN ('OPEN','CLOSED') AND s.donem=? AND l.product_id=? AND l.counted>0`,
    depo, donem, pid,
  );
  for (const x of gonderilen) if (ilgili(x, true)) bulunan.set(anahtar(x), { ...x, durum: 'GONDERDI', adet: yuvarla(x.counted) });
  const urunAnahtar = `${depo}|${pid}`;
  if (!urunIzleri.has(urunAnahtar)) urunIzleri.set(urunAnahtar, new Map());
  const izler = urunIzleri.get(urunAnahtar);
  for (const x of izler.values()) {
    if (t - x.at > IZ_OMUR_MS || !ilgili(x, false)) continue;
    const o = db.get('SELECT no, status FROM count_session WHERE id=?', x.sid);
    if (o && !['OPEN', 'CLOSED'].includes(o.status)) continue;
    // O raf okutmadan sonra gönderildiyse geçerli olan gönderimdir: üründe satır yoksa kişi okuttuğunu silmiştir.
    if (db.get('SELECT 1 FROM count_shelf WHERE session_id=? AND shelf=? AND submitted_at>=?', x.sid, x.raf, x.at)) continue;
    bulunan.set(anahtar(x), { ...x, no: o ? o.no : '', durum: 'SAYIYOR' });
  }
  const adet = Number(qty);
  const bu = { sid, raf, device: ben, user: kisi, at: t, ...(qty !== undefined && qty !== null && Number.isFinite(adet) ? { adet: yuvarla(adet) } : {}) };
  if (bu.adet <= 0) izler.delete(anahtar(bu));
  else izler.set(anahtar(bu), bu);
  return [...bulunan.values()].sort((a, b) => b.at - a.at).slice(0, 50).map((x) => ({
    shelf: x.raf, device: x.device, user: x.user || '', at: x.at, durum: x.durum,
    ...(x.adet === undefined ? {} : { adet: x.adet }),
    ...(x.sid !== sid && x.no ? { sayimNo: x.no } : {}),
  }));
}

/**
 * Terminalin gönderdiği sayım zamanları sunucu saatiyle: `raf` raf → { start, end } (rafın ilk açıldığı / son okutulduğu an),
 * `satir` "raf|ürün" → ürünün o rafta son okutulduğu an. Saat farkı ya da zaman bilgisi yoksa null (eski terminal).
 */
function sayimZamanlari(p, satirlar, saatFarki) {
  if (saatFarki === null || saatFarki === undefined || !Array.isArray(p.shelfTimes)) return null;
  const raf = new Map();
  for (const t of p.shelfTimes) {
    const kod = rafKodu(t && t.shelf);
    const start = terminalAni(t && t.start, saatFarki);
    if (!kod || start === null) continue;
    raf.set(kod, { start, end: terminalAni(t.end, saatFarki) ?? start });
  }
  const satir = new Map();
  for (const l of satirlar) {
    const at = terminalAni(l.at, saatFarki);
    if (at !== null) satir.set(`${rafKodu(l.shelf)}|${String(l.productId)}`, at);
  }
  // Satırı zamanlı olup açılışı gelmeyen raf: açılış en erken okutma; okutma açılıştan önce görünüyorsa açılış ona çekilir.
  for (const [k, at] of satir) {
    const r = k.slice(0, k.lastIndexOf('|'));
    const x = raf.get(r);
    if (!x) raf.set(r, { start: at, end: at });
    else if (at < x.start) x.start = at;
  }
  return raf.size ? { raf, satir } : null;
}

/**
 * Rafta `alt` anından sonra (ve verilirse `ust`e kadar) yapılan net hareket; sayım hareketleri ve bu işlemin kendi hareketi
 * hariç. Anlar fiili (terminalde yapıldığı) zamandır.
 */
function rafNetHareket(depo, raf, pid, alt, ust = null, opId = null) {
  const r = db.get(
    `SELECT SUM(delta) AS q FROM movement WHERE depo=? AND shelf=? AND product_id=? AND fiili_ts > ? AND (? IS NULL OR fiili_ts <= ?)
       AND kind <> 'COUNT' AND (? IS NULL OR op_id IS NULL OR op_id <> ?)`,
    depo,
    raf,
    String(pid),
    alt,
    ust,
    ust,
    opId,
    opId,
  );
  return yuvarla(r?.q || 0);
}

/**
 * Terminalin sayım / raf düzenleme gönderimindeki raflar ve satırlar. Vega'da olmayan ürün satırı (demo verisi) yok
 * sayılır; gönderimin geri kalanı geçerli. Satırı olup `shelves`'te yazmayan raf da gönderilmiş sayılır.
 */
function rafGonderimi(p) {
  const raflar = [...new Set((p.shelves || []).map(rafKodu).filter(Boolean))];
  const satirlar = (Array.isArray(p.lines) ? p.lines : []).filter((l) => !goruntu || urun(String(l.productId)));
  for (const l of satirlar) {
    const raf = rafKodu(l.shelf);
    if (raf && !raflar.includes(raf)) raflar.push(raf);
  }
  // Özel rafta stok tutulmadığından sayılamaz ve düzenlenemez.
  ozelRafReddet(...raflar);
  return { raflar, satirlar };
}

/** Ürün bu rafta `an`dan sonra başka bir (iptal edilmemiş) raf sayımında sayıldı mı; raf orada tümüyle sayılıp ürün çıkmadıysa da sayılmıştır. */
function baskaSayimdaYeni(depo, raf, pid, an, sid) {
  return Boolean(
    db.get(
      `SELECT 1 FROM count_line l JOIN count_session s ON s.id=l.session_id
       WHERE l.shelf=? AND l.session_id<>? AND s.depo=? AND s.status<>'CANCELLED' AND l.ref_ts>?
         AND (l.product_id=? OR NOT EXISTS(SELECT 1 FROM count_product p WHERE p.session_id=s.id)) LIMIT 1`,
      raf, sid, depo, an, String(pid),
    ),
  );
}

/**
 * Rafın içeriğini terminalde okutulan değere çeker (sayım ve raf düzenleme ortak). `kaydet(pid, {counted, system}, once)`
 * her ürün için çağrılır (sayım satır kaydını burada tutar).
 */
function rafiOkutulanaCek(depo, raf, satirlar, olusturma, hareket, kaydet = null, { okutulmayaniDokunma = false, farkEkle = false, canli = null, urunSinir = null, aranan = null } = {}) {
  const sayilan = new Map();
  // `urunSinir` (ürün bazlı sayım): yalnız bu ürünlere bakılır; rafta duran öteki ürünler okutulmadı sayılıp sıfırlanmaz.
  const kapsamda = (pid) => !urunSinir || urunSinir.has(String(pid));
  const rafSatirlari = satirlar.filter((x) => rafKodu(x.shelf) === raf && kapsamda(x.productId));
  for (const l of rafSatirlari) {
    const pid = String(l.productId);
    sayilan.set(pid, { counted: Math.max(0, sayi(l.counted, 'Sayılan')), system: Number(l.system) || 0 });
  }
  // Rafta sunucuya göre olup terminalin bilmediği ürün: gönderimden önce yerleştiyse okutulmadı = 0 demektir;
  // sonra yerleştiyse (başka terminal) dokunulmaz. Raf düzenlemenin "okutulmayana dokunma" modunda okutulmayan ürün raftan
  // çıkmaz; yalnız rafı hiç ürün okutmadan "boş" bildirilmişse (satırı yok) bütün içerik çıkar.
  if (canli) {
    // Canlı sayım: rafta sunucuya göre olup okutulmayan her ürün 0 sayılmıştır; raf açıldıktan sonra rafa konan kısmı aşağıda geri eklenir.
    for (const loc of db.all('SELECT product_id FROM location WHERE depo=? AND shelf=?', depo, raf)) {
      if (kapsamda(loc.product_id) && !sayilan.has(loc.product_id)) sayilan.set(loc.product_id, { counted: 0, system: 0 });
    }
  } else if (!okutulmayaniDokunma || !rafSatirlari.length) {
    for (const loc of db.all('SELECT product_id, qty, updated_at FROM location WHERE depo=? AND shelf=?', depo, raf)) {
      if (kapsamda(loc.product_id) && !sayilan.has(loc.product_id) && loc.updated_at <= olusturma) sayilan.set(loc.product_id, { counted: 0, system: 0 });
    }
  }
  // Sayımda bu rafta aranan, ama ne okutulan ne de stoku görünen ürün: rafta yok. Liste adresi korunur (bkz. rafBosaldi).
  const yok = new Set((aranan || []).filter((pid) => !sayilan.has(pid) && !(miktar(depo, pid, raf) > EPS)));
  for (const pid of yok) sayilan.set(pid, { counted: 0, system: 0 });
  for (const [pid, x] of sayilan) {
    const once = miktar(depo, pid, raf);
    // `farkEkle` (Raf Düzenle, relative): terminal raftaki miktarı kendi görüntüsüne (`system`) göre yazdı; aynı raf aynı anda başka
    // bir terminalce düzenlenmiş ya da rafa kaldırılmış olabilir. Mutlak yazılırsa o değişiklik ezilir (12'yi gören iki terminal
    // +2 ve +3 eklerse 17 yerine 15 kalırdı): terminalin eklediği fark sunucudaki güncel miktara eklenir. 0 "rafta yok" demektir, mutlak kalır.
    let hedef = farkEkle && x.counted > EPS ? Math.max(0, once + x.counted - x.system) : x.counted;
    // Canlı sayım: ürün rafta son okutulduktan (okutulmadıysa raf açıldıktan) sonra rafa konan/alınan mal sayılana eklenir; sayarken
    // yapılan rafa kaldırma ya da raftan alma sayımca silinmez. Açılışla son okutma arasındaki hareket sayılanın içindedir (bilgi).
    let k1 = null;
    if (canli) {
      const ref = canli.satirAni.get(`${raf}|${pid}`) ?? canli.acilis;
      const sonra = rafNetHareket(depo, raf, pid, ref, null, canli.opId);
      const arada = ref > canli.acilis ? rafNetHareket(depo, raf, pid, canli.acilis, ref, canli.opId) : 0;
      hedef = Math.max(0, x.counted + sonra);
      k1 = { ref, sonra, arada };
      // Geç gelen (çevrimdışı) sayım: ürün bu rafta sonradan başka bir sayımda sayıldıysa raf stoku yeni sayımınki kalır; bu sayımın
      // satırı kayıtta durur.
      if (canli.sid && baskaSayimdaYeni(depo, raf, pid, ref, canli.sid)) {
        hedef = once;
        k1 = { ref, sonra: 0, arada, baskaSayim: Math.abs(x.counted - once) > EPS };
      }
    }
    miktarAyarla(depo, pid, raf, hedef, hareket);
    // Rafta bulunan ürünün adresi, başka adresi olsa da o raf olur (rafa kaldırma gibi) ve Vega kartına yazılır; rafta kalmayan ürünün
    // o raftaki adresi kalkar. 3.5.0'a kadar sayım yalnız hiç adresi olmayan ürüne adres veriyordu.
    if (yok.has(pid)) rafBosaldi(depo, pid, raf, once);
    else rafAdresiUydur(depo, pid, raf);
    if (kaydet) kaydet(pid, x, once, k1);
  }
}

/**
 * Raf düzenleme (terminalde "Raf Düzenle"): firma sıfırdan başlamıyor, rafta duran mal rafa tanımlanır. Raf stoku okutulan
 * değere çekilir (rafta olup okutulmayan ürün raftan çıkar), okutulan ürünün adresi o raf olur. Sayımdan farkı: sayım
 * oturumu açılmaz, yönetici onayı beklenmez, Vega'ya hiçbir şey yazılmaz (yalnız raf stoku ve KOD10 raf adresi).
 */
function rafDuzenle(p, h, olusturma, yetkiDenetle) {
  const depo = depoCoz(p.depot);
  yetkiDenetle(null, depo);
  const { raflar, satirlar } = rafGonderimi(p);
  if (!raflar.length) throw new Ret('Düzenlenecek raf yok');
  const gecersiz = raflar.find((r) => !rafKoduGecerli(r));
  if (gecersiz) throw new Ret(`Geçersiz raf kodu: ${gecersiz}`);
  for (const raf of raflar) yetkiDenetle(null, depo, raf);
  const ref = String(p.no || 'Raf düzenleme').slice(0, 60);
  // `keepOthers` (1.12.0+ terminal): okutulmayan ürüne dokunulmaz. Alan yoksa (eski terminal) raf okutulana eşitlenir.
  const dokunma = p.keepOthers === true || p.keepOthers === 1 || p.keepOthers === 'true';
  // `relative` (2.1.3+ terminal, yalnız okutulmayana dokunma kipinde): satırdaki `system` terminalin gördüğü miktardır, fark eklenir.
  const goreli = p.relative === true || p.relative === 1 || p.relative === 'true';
  for (const raf of raflar) {
    if (!rafVarMi(depo, raf)) rafEkle(depo, raf, { source: 'TERMINAL', note: 'Raf düzenlemeden geldi' });
    rafiOkutulanaCek(depo, raf, satirlar, olusturma, { ...h, kind: 'ARRANGE', ref }, null, { okutulmayaniDokunma: dokunma, farkEkle: dokunma && goreli });
  }
}

/**
 * Bir kez (2.2.2 ilk açılışı): Raf Düzenle eskiden ürünün başka adresi varsa rafı adres yapmıyordu (Toybelen'de B2B liste kopyası
 * her ürüne adres verdiği için hiç yapmıyordu) ve Vega kartının raf alanına yazılmıyordu. Düzenlenip hâlâ rafta duran ve adresi
 * olmayan ürünler adreslenir. Aynı ürün-rafta terminalden adres silinmişse (HOME_REMOVE) bilinçli karar sayılır, dokunulmaz.
 */
function rafDuzenleAdresleri() {
  return eksikAdresler('rafDuzenleAdres', ['ARRANGE'], 'Raf Düzenle');
}

/**
 * Bir kez (3.6.0 ilk açılışı): sayım, yönetici düzeltmesi/taşıması ve Excel miktar aktarımı eskiden başka adresi olan ürüne raf adresi
 * vermiyordu; Vega kartında malın durduğu raf görünmüyordu. Hâlâ rafta duran ürünler adreslenir.
 */
function sayimAdresleri() {
  return eksikAdresler('sayimAdres', ['COUNT', 'ADJUST', 'TRANSFER_IN', 'IMPORT'], 'Sayım, düzeltme ve taşıma');
}

/**
 * Bir kez (3.8.2 ilk açılışı): yıl devri satırı sayımdan sonraki satış sanılıp farka düşülmüştü. 2027'de dondurulmuş ve sonradan Vega
 * hareketi düşülmüş süren sayımların farkı yeniden dondurulur (sayım anına göre hesaplandığı için gerçek satış yine düşülür).
 */
function devirFarklariniTazele() {
  if (db.meta('devirFarkTazele')) return 0;
  const alt = new Date(2027, 0, 1).getTime();
  const t = now();
  let n = 0;
  db.tx(() => {
    for (const r of db.all(
      "SELECT u.session_id, u.product_id, u.detay FROM count_urun u JOIN count_session s ON s.id=u.session_id WHERE s.status IN ('OPEN','CLOSED') AND u.durum='TAMAM' AND u.dondu_at >= ?", alt)) {
      let d = null;
      try {
        d = JSON.parse(r.detay);
      } catch {}
      if (!d || !(Math.abs(d.vegaSonra || 0) > EPS || Math.abs(d.vegaArada || 0) > EPS)) continue;
      n += Number(db.run("UPDATE count_urun SET durum='BEKLIYOR', gonderim_at=? WHERE session_id=? AND product_id=?", t, r.session_id, r.product_id).changes);
    }
    db.set('devirFarkTazele', String(t));
  });
  if (n) {
    log.bilgi(`Yıl devri düzeltmesi: ${n} ürünün sayım farkı yeniden hesaplanacak`);
    sayimDondurmaIste();
  }
  return n;
}

function eksikAdresler(anahtar, turler, ad) {
  if (db.meta(anahtar)) return 0;
  let n = 0;
  db.tx(() => {
    const silinen = new Set();
    for (const o of db.all("SELECT payload FROM op WHERE type='HOME_REMOVE' AND ok=1")) {
      try {
        const p = JSON.parse(o.payload);
        const s = rafKodu(p.shelf);
        if (p.productId && s) silinen.add(`${String(p.productId)}|${s}`);
      } catch {
        // bozuk kayıt: yok say
      }
    }
    const adaylar = db.all(
      `SELECT DISTINCT m.depo, m.product_id, m.shelf FROM movement m
       JOIN location l ON l.depo=m.depo AND l.product_id=m.product_id AND l.shelf=m.shelf AND l.qty > ?
       WHERE m.kind IN (${turler.map((t) => `'${t}'`).join(',')})
         AND NOT EXISTS (SELECT 1 FROM product_home h WHERE h.depo=m.depo AND h.product_id=m.product_id AND h.shelf=m.shelf)`,
      EPS,
    );
    for (const a of adaylar) {
      if (silinen.has(`${a.product_id}|${a.shelf}`) || ozelRafMi(a.shelf)) continue;
      terminalZimmet(a.depo, a.product_id, a.shelf);
      n++;
    }
    db.set(anahtar, String(now()));
  });
  if (n) {
    log.bilgi(`${ad} ile rafa konan ürünlere raf adresi verildi: ${n} adres`);
    degisti();
  }
  return n;
}

/** Terminalden gelen işlemler. Aynı kimlik ikinci kez gelirse yeniden işlenmez (bkz. docs/API.md). */
/**
 * Terminalden gelen işlemler. `sentAt`: terminalin gönderdiği andaki saati (2.2.0+); saat farkı buradan bulunur. Ağ gecikmesi
 * (en çok birkaç saniye) farka girer; çok sapmış değer (saat ayarsız terminal değil, bozuk değer) yok sayılır.
 */
function islemler(cihaz, kullanici, ops, { sentAt = null } = {}) {
  const gonderim = Number(sentAt);
  const fark = Number.isFinite(gonderim) && gonderim > 0 ? now() - gonderim : null;
  const saatFarki = fark !== null && Math.abs(fark) < 400 * 86400000 ? fark : null;
  const sonuc = [];
  let degisiklik = false;
  let transferVar = false;
  for (const op of Array.isArray(ops) ? ops : []) {
    const id = String((op && op.id) || '');
    if (!id) continue;
    const eski = db.get('SELECT ok, error, code FROM op WHERE id=?', id);
    // Reddedilmiş sayım gönderimi yeniden gelirse ("Yeniden dene") saklanan ret değil, sayımın şimdiki durumu geçerlidir: yönetici onayı
    // geri aldıysa ya da izni verdiyse çalışanın saydığı boşa gitmez.
    const yenidenDene = eski && !eski.ok && (op.type === 'COUNT_SUBMIT' || op.type === 'COUNT_FINISH');
    if (eski && !yenidenDene) {
      sonuc.push({ id, ok: Boolean(eski.ok), ...(eski.ok ? {} : { error: eski.error, ...(eski.code ? { code: eski.code } : {}) }) });
      continue;
    }
    const kayit = (ok, error, code = null) =>
      db.run(
        'INSERT OR REPLACE INTO op(id, type, payload, device, user, created_at, received_at, ok, error, code) VALUES(?,?,?,?,?,?,?,?,?,?)',
        id,
        String(op.type || ''),
        JSON.stringify(op.payload || {}),
        String(op.payload?.device || cihaz || ''),
        String(op.payload?.user || kullanici || ''),
        Number(op.createdAt) || now(),
        now(),
        ok ? 1 : 0,
        error || null,
        code,
      );
    try {
      db.tx(() => {
        islemUygula(op, cihaz, kullanici, { saatFarki });
        kayit(true, null);
      });
      sonuc.push({ id, ok: true });
      degisiklik = true;
      if (op.type === 'TRANSFER_SEND' || op.type === 'TRANSFER_RECEIVE') transferVar = true;
    } catch (e) {
      if (e instanceof Ret) {
        kayit(false, e.message, e.code);
        sonuc.push({ id, ok: false, error: e.message, ...(e.code ? { code: e.code } : {}) });
        log.uyari(`İşlem reddedildi ${op.type} ${id}: ${e.message}`);
      } else {
        // Beklenmeyen hata kalıcı ret değildir; cevapta yer almayan işlem terminalde bekler, sonra yeniden gelir.
        log.hata(`İşlem işlenemedi ${op.type} ${id}`, e);
      }
    }
  }
  if (degisiklik) degisti();
  // Kabul edilen transfer işlemleri Vega'ya yazılmak üzere kuyrukta (transfer tablosu); yazıcı hemen çalışsın.
  if (transferVar) require('./transfer').yaziciTetikle();
  return sonuc;
}

// ---- Mal kabul -----------------------------------------------------------------------------

function kabulDurumu() {
  const shelved = new Map(db.all('SELECT line_id, shelved FROM receipt_shelved').map((r) => [r.line_id, r.shelved]));
  const kapali = new Map(db.all('SELECT receipt_id, closed, closed_at, note FROM receipt_state').map((r) => [r.receipt_id, r]));
  return { shelved, kapali };
}

function belgeler({ shelved, kapali } = kabulDurumu()) {
  if (!goruntu) return [];
  // Terminalden kabul edilip program tarafından yazılan 129 fişi (transfer.js): mal kabulde ikinci kez çıkmaz.
  const programKabul = require('./transfer').programKabulBelgeleri();
  // Terminalden kabul edilen transferler rafa kaldırılacak belge olarak da gelir (raf belirtmeden alınan mal burada bekler).
  const tumu = [...goruntu.belgeGorunum, ...require('./transfer').programKabulFisleri()].sort((a, b) => b.ts - a.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return tumu.map((r) => {
    const lines = r.lines.map((l) => ({ ...l, shelved: Number(shelved.get(l.id) || 0) }));
    const kalan = lines.reduce((t, l) => t + Math.max(0, l.accepted - l.shelved), 0);
    const st = kapali.get(r.id);
    const elleKapali = Boolean((st && st.closed) || programKabul.has(r.id));
    return {
      ...r,
      lines,
      kalemSayisi: lines.length,
      biten: lines.filter((l) => l.shelved >= l.accepted - EPS).length,
      kabul: lines.reduce((t, l) => t + l.accepted, 0),
      kalan: yuvarla(kalan),
      elleKapali,
      acik: !elleKapali && kalan > EPS,
    };
  });
}

/**
 * Rafa bekleyenden ürün bazlı düşen miktar, milattan beri: [{ depo, pid, q }] (depo malın durduğu depo, depo+ürün başına tek satır).
 *   - belgesiz (BEK- satırından ya da belge numarasız) rafa kaldırmalar,
 *   - depodan RAFSIZ gönderilen mal (terminal Depoya Gönder, raf stoku yokken): mal rafa konmadan gitti, bu depoda rafa
 *     kaldırılacak iş değil (alan depoda rafsız kabul edilirse orada rafa bekleyen olur). Bu düşülmeden Merkez'e alışla gelip
 *     rafa konmadan Toybelen'e giden malın alış satırı hiç kapanmıyordu: Ortaş'ta "Rafa kalkmış" alış belgesi hiç çıkmıyordu
 *     (2026-11-25). Geri alınan gönderim sayılmaz.
 */
function belgesizRafa() {
  const bas = new Date(`${config.kabulBaslangic(config.load())}T00:00:00`).getTime();
  const rafa = db.all(
    `SELECT m.depo AS depo, m.product_id AS pid, SUM(m.delta) AS q
       FROM movement m LEFT JOIN op o ON o.id = m.op_id
      WHERE m.kind = 'PUTAWAY' AND m.geri_at IS NULL AND m.ts >= ?
        AND ((o.payload IS NULL AND m.ref IS NULL)
          OR (o.payload IS NOT NULL AND (json_extract(o.payload, '$.lineId') IS NULL OR json_extract(o.payload, '$.lineId') LIKE 'BEK-%')))
      GROUP BY m.depo, m.product_id`,
    bas,
  );
  const rafsizGiden = db.all(
    `SELECT t.from_depo AS depo, l.product_id AS pid, SUM(l.qty) AS q
       FROM transfer t JOIN transfer_line l ON l.transfer_id = t.id
      WHERE t.kind = 'SEND' AND t.durum <> 'GERI' AND l.shelf = '' AND t.created_at >= ?
      GROUP BY t.from_depo, l.product_id`,
    bas,
  );
  const out = new Map();
  for (const r of [...rafa, ...rafsizGiden]) {
    const depo = depoCoz(r.depo);
    const k = `${depo}|${r.pid}`;
    const x = out.get(k) || { depo, pid: String(r.pid), q: 0 };
    x.q += Number(r.q) || 0;
    out.set(k, x);
  }
  return [...out.values()];
}

/**
 * Mal kabul belge listesi (yönetici ekranı): `belgeler()` + ürün bazlı rafa kaldırmalar en eski belgeden başlayarak
 * belge satırlarına dağıtılır. Terminal artık belgesiz (BEK-) kaldırdığı için bu olmadan hiçbir belge "rafa kalktı" olmaz.
 * Toplam kalan, bekleyenUrunler ile aynıdır.
 */
function belgelerDagitimli() {
  const liste = belgeler().map((r) => ({ ...r, lines: r.lines.map((l) => ({ ...l })) }));
  const kalanRafa = new Map(belgesizRafa().map((b) => [`${b.depo}|${b.pid}`, Number(b.q)]));
  // En eskiden yeniye: liste ts'ye göre yeniden eskiye sıralı geldiği için tersten gidilir.
  for (let i = liste.length - 1; i >= 0; i--) {
    const r = liste[i];
    if (r.elleKapali) continue;
    let degisti = false;
    for (const l of r.lines) {
      const k = `${r.depo}|${l.productId}`;
      const var_ = kalanRafa.get(k) || 0;
      const acik = l.accepted - l.shelved;
      if (var_ <= EPS || acik <= EPS) continue;
      const x = Math.min(var_, acik);
      l.shelved = yuvarla(l.shelved + x);
      kalanRafa.set(k, var_ - x);
      degisti = true;
    }
    if (!degisti) continue;
    const kalan = r.lines.reduce((t, l) => t + Math.max(0, l.accepted - l.shelved), 0);
    r.biten = r.lines.filter((l) => l.shelved >= l.accepted - EPS).length;
    r.kalan = yuvarla(kalan);
    r.acik = kalan > EPS;
  }
  return liste;
}

/**
 * Rafa bekleyen mal, ürün bazlı: belge eşleşmesi aranmaz (Ortaş malı belgeye göre ayırmıyor).
 * Depo + ürün başına:
 *   gelen    = milattan (Ayarlar › Mal kabul) beri Vega'da kabul edilen miktar; elle kapatılan belgeler sayılmaz
 *   rafa     = aynı ürün için rafa kaldırılan miktar: belge satırlarına yazılanlar + belgesiz rafa kaldırmalar (geri alınanlar hariç)
 *   bekleyen = max(0, gelen - rafa)
 * Önce raf sonra fatura gelse de, mal hangi belgenin adına kalkmış olursa olsun toplam doğru çıkar.
 */
function bekleyenUrunler() {
  const out = new Map();
  const anahtar = (d, pid) => `${d}|${pid}`;
  // Terminalin çalışabildiği depolar dışındaki belgeler (listede olmayan depo) rafa bekleyen sayılmaz.
  const kullanilan = new Set(depolar().map((d) => d.ind));
  for (const r of belgeler()) {
    if (r.elleKapali || (kullanilan.size && !kullanilan.has(r.depo))) continue;
    for (const l of r.lines) {
      const k = anahtar(r.depo, l.productId);
      let x = out.get(k);
      if (!x) out.set(k, (x = { depo: r.depo, productId: l.productId, gelen: 0, rafa: 0, enEski: r.ts, belgeler: new Set() }));
      x.gelen += l.accepted;
      x.rafa += l.shelved;
      x.enEski = Math.min(x.enEski, r.ts);
      x.belgeler.add(r.id);
    }
  }
  // Belgesiz rafa kaldırmalar (ve eski terminalin belge numarası olmayan kayıtları) ile rafsız gönderilen mal: ürün başına gelenden düşer.
  for (const b of belgesizRafa()) {
    const x = out.get(anahtar(b.depo, b.pid));
    if (x) x.rafa += Number(b.q);
  }
  for (const x of out.values()) {
    x.gelen = yuvarla(x.gelen);
    x.rafa = yuvarla(x.rafa);
    x.bekleyen = yuvarla(Math.max(0, x.gelen - x.rafa));
  }
  return out;
}

/**
 * Yönetici ekranı: rafa bekleyen ürünler. `depoNo` ve `metin` (stok kodu, ad, barkod) süzer; ozet süzgeçten bağımsız depo bazında toplamdır.
 * Dönen: { urunler: [{ depo, depoAd, productId, urunKod, urunAd, birim, gelen, rafa, bekleyen, enEski, belgeSayisi }], ozet: { urun, adet, depolar } }.
 */
/**
 * Bekleyen malın depoda durup durmadığı (İsmail 2026-12-04: "1800+ bekleyen var, hangisi gerçek iş?"). Rafta olmayan Vega stoku
 * = max(0, Vega stoku − raf stoku). Bekleyenin bu kadarı depoda durur, rafa kaldırılabilir (`isVar`); kalanı (`cikmis`) depoda yok:
 * rafa konmadan satılmış, başka yere gönderilmiş ya da hiç gelmemiş. Ürün bazlıdır: aynı ürün başka belgeden rafa kalkmadan
 * depoda duruyorsa ayırt edilmez.
 */
function bekleyenAyir(x, rafStok) {
  const vega = Math.max(0, vegaStok(x.productId, x.depo));
  const raf = Number(rafStok.get(`${x.depo}|${x.productId}`) || 0);
  const rafsiz = Math.max(0, yuvarla(vega - raf));
  const isVar = yuvarla(Math.min(x.bekleyen, rafsiz));
  return { vega: yuvarla(vega), raf: yuvarla(raf), isVar, cikmis: yuvarla(x.bekleyen - isVar) };
}

function rafStoklari() {
  const m = new Map();
  for (const r of db.all('SELECT depo, product_id, SUM(qty) AS q FROM location WHERE qty>0 GROUP BY depo, product_id')) {
    const k = `${depoCoz(r.depo)}|${r.product_id}`;
    m.set(k, (m.get(k) || 0) + Number(r.q));
  }
  return m;
}

const YAS = [['bugun', 0, 0], ['g1_3', 1, 3], ['g4_7', 4, 7], ['g8', 8, Infinity]];

/**
 * Mal kabul özeti (yönetici ekranı): depo başına bekleyen, depoda olan / olmayan ayrımı, depoda olanın yaşı;
 * kişi başına rafa kaldırma (bugün, dün, son 7 gün); depoda olup en uzun bekleyen ürünler.
 */
function kabulOzet({ depoNo = null, enEskiSayi = 30 } = {}) {
  const rafStok = rafStoklari();
  const gunBasi = new Date();
  gunBasi.setHours(0, 0, 0, 0);
  const bugun = gunBasi.getTime();
  const yasGun = (ts) => Math.max(0, Math.ceil((bugun - ts) / 86400000));
  const depolarM = new Map();
  const eskiler = [];
  for (const x of bekleyenUrunler().values()) {
    if (x.bekleyen <= EPS || (depoNo !== null && x.depo !== depoNo)) continue;
    const a = bekleyenAyir(x, rafStok);
    let d = depolarM.get(x.depo);
    if (!d) {
      depolarM.set(x.depo, (d = {
        depo: x.depo, depoAd: depoAdi(x.depo), bekleyen: { urun: 0, adet: 0 }, isVar: { urun: 0, adet: 0 }, cikmis: { urun: 0, adet: 0 },
        yas: Object.fromEntries(YAS.map(([k]) => [k, { urun: 0, adet: 0 }])),
      }));
    }
    const ekle = (o, q) => { o.urun++; o.adet = yuvarla(o.adet + q); };
    ekle(d.bekleyen, x.bekleyen);
    if (a.cikmis > EPS) ekle(d.cikmis, a.cikmis);
    if (a.isVar > EPS) {
      ekle(d.isVar, a.isVar);
      const g = yasGun(x.enEski);
      ekle(d.yas[YAS.find(([, en, ek]) => g >= en && g <= ek)[0]], a.isVar);
      eskiler.push({ x, a, g });
    }
  }
  eskiler.sort((p, q) => p.x.enEski - q.x.enEski || q.a.isVar - p.a.isVar);
  // Kişi başına rafa kaldırma (SIPARIS SATIS dahil, geri alınanlar hariç). Toybelen dahil bütün depolar; depo seçiliyse o depo.
  const kisiler = new Map();
  const dun = bugun - 86400000;
  const hafta = bugun - 6 * 86400000;
  for (const m of db.all(
    `SELECT depo, product_id, delta, user, ts FROM movement WHERE kind = 'PUTAWAY' AND geri_at IS NULL AND delta > 0 AND ts >= ?`,
    hafta,
  )) {
    if (depoNo !== null && depoCoz(m.depo) !== depoNo) continue;
    const ad = m.user || '?';
    let k = kisiler.get(ad);
    if (!k) kisiler.set(ad, (k = { user: ad, bugun: { adet: 0, urun: new Set() }, dun: { adet: 0, urun: new Set() }, hafta: { adet: 0, urun: new Set() }, son: 0 }));
    const yaz = (o) => { o.adet = yuvarla(o.adet + Number(m.delta)); o.urun.add(`${m.depo}|${m.product_id}`); };
    yaz(k.hafta);
    if (m.ts >= bugun) yaz(k.bugun);
    else if (m.ts >= dun) yaz(k.dun);
    k.son = Math.max(k.son, m.ts);
  }
  const duz = (o) => ({ adet: o.adet, urun: o.urun.size });
  return {
    depolar: [...depolarM.values()].sort((p, q) => p.depo - q.depo),
    kisiler: [...kisiler.values()].map((k) => ({ user: k.user, bugun: duz(k.bugun), dun: duz(k.dun), hafta: duz(k.hafta), son: k.son })).sort((p, q) => q.hafta.adet - p.hafta.adet),
    enEski: eskiler.slice(0, enEskiSayi).map(({ x, a, g }) => {
      const p = urun(x.productId);
      return { depo: x.depo, depoAd: depoAdi(x.depo), productId: x.productId, urunKod: p ? p.code : x.productId, urunAd: p ? p.name : '', birim: p?.unit || '', bekleyen: x.bekleyen, ...a, enEski: x.enEski, gun: g };
    }),
  };
}

function bekleyenListe({ depoNo = null, metin = '', limit = 1000 } = {}) {
  const rafStok = rafStoklari();
  const tum = [...bekleyenUrunler().values()].filter((x) => x.bekleyen > EPS);
  const depolar = new Map();
  for (const x of tum) {
    const d = depolar.get(x.depo) || { depo: x.depo, depoAd: depoAdi(x.depo), urun: 0, adet: 0 };
    d.urun++;
    d.adet = yuvarla(d.adet + x.bekleyen);
    depolar.set(x.depo, d);
  }
  const q = String(metin || '').trim().toLocaleLowerCase('tr');
  const liste = tum
    .filter((x) => depoNo === null || x.depo === depoNo)
    .map((x) => ({ x, p: urun(x.productId) }))
    .filter(({ x, p }) => !q || [p?.code, p?.name, x.productId, ...(goruntu?.barcodes[x.productId] || [])].some((s) => String(s || '').toLocaleLowerCase('tr').includes(q)))
    .sort((a, b) => a.x.enEski - b.x.enEski || String(a.p?.code || '').localeCompare(String(b.p?.code || '')))
    .slice(0, limit)
    .map(({ x, p }) => ({
      depo: x.depo, depoAd: depoAdi(x.depo), productId: x.productId, urunKod: p ? p.code : x.productId, urunAd: p ? p.name : '', birim: p?.unit || '',
      gelen: x.gelen, rafa: x.rafa, bekleyen: x.bekleyen, enEski: x.enEski, belgeSayisi: x.belgeler.size, ...bekleyenAyir(x, rafStok),
    }));
  return {
    urunler: liste,
    ozet: { urun: tum.length, adet: yuvarla(tum.reduce((t, x) => t + x.bekleyen, 0)), depolar: [...depolar.values()].sort((a, b) => a.depo - b.depo) },
  };
}

/**
 * Yönetici ekranı: rafa kaldırma durumu, ürün × depo (2026-12-20, Said: "hangi ürün kaldırılmış, hangisi kaldırılmamış, hangi depoda").
 * Milattan beri bir depoya kabul edilen her ürün için o depodaki durum: TAMAM (gelen mal rafa kalktı), KISMEN (bir kısmı kalktı),
 * YOK (hiç kalkmadı). Ürün başına depo hücreleri tek satırda; ürünün genel durumu en kötü depodakidir (YOK > KISMEN > TAMAM).
 * `durum`: '' hepsi | 'YOK' | 'KISMEN' | 'TAMAM' (ürünün genel durumuna göre). `depoNo` süzmez, yalnız o depoyu sayar.
 * Dönen: { urunler: [{ productId, urunKod, urunAd, birim, durum, depolar: [{ depo, depoAd, gelen, rafa, bekleyen, durum }] }],
 *          ozet: { urun, tamam, kismen, yok, depolar: [{ depo, depoAd, tamam, kismen, yok }] } }.
 */
const DURUM_SIRA = { TAMAM: 0, KISMEN: 1, YOK: 2 };
function kaldirmaDurumu({ depoNo = null, metin = '', durum = '', limit = 3000 } = {}) {
  const urunler = new Map();
  const depolarOzet = new Map();
  for (const x of bekleyenUrunler().values()) {
    if (x.gelen <= EPS || (depoNo !== null && x.depo !== depoNo)) continue;
    const d = x.bekleyen <= EPS ? 'TAMAM' : x.rafa > EPS ? 'KISMEN' : 'YOK';
    let u = urunler.get(x.productId);
    if (!u) urunler.set(x.productId, (u = { productId: x.productId, durum: 'TAMAM', depolar: [], enEski: x.enEski }));
    u.depolar.push({ depo: x.depo, depoAd: depoAdi(x.depo), gelen: x.gelen, rafa: x.rafa, bekleyen: x.bekleyen, durum: d, enEski: x.enEski });
    if (DURUM_SIRA[d] > DURUM_SIRA[u.durum]) u.durum = d;
    if (d !== 'TAMAM') u.enEski = Math.min(u.enEski, x.enEski);
    const o = depolarOzet.get(x.depo) || { depo: x.depo, depoAd: depoAdi(x.depo), tamam: 0, kismen: 0, yok: 0 };
    o[d.toLowerCase()]++;
    depolarOzet.set(x.depo, o);
  }
  const q = String(metin || '').trim().toLocaleLowerCase('tr');
  const hepsi = [...urunler.values()];
  const ozet = {
    urun: hepsi.length,
    tamam: hepsi.filter((u) => u.durum === 'TAMAM').length,
    kismen: hepsi.filter((u) => u.durum === 'KISMEN').length,
    yok: hepsi.filter((u) => u.durum === 'YOK').length,
    depolar: [...depolarOzet.values()].sort((a, b) => a.depo - b.depo),
  };
  const liste = hepsi
    .filter((u) => !durum || u.durum === durum)
    .map((u) => ({ u, p: urun(u.productId) }))
    .filter(({ u, p }) => !q || [p?.code, p?.name, u.productId, ...(goruntu?.barcodes[u.productId] || [])].some((s) => String(s || '').toLocaleLowerCase('tr').includes(q)))
    // En kötü durum üstte, aynı durumda en uzun bekleyen önce.
    .sort((a, b) => DURUM_SIRA[b.u.durum] - DURUM_SIRA[a.u.durum] || a.u.enEski - b.u.enEski || String(a.p?.code || '').localeCompare(String(b.p?.code || '')))
    .slice(0, limit)
    .map(({ u, p }) => ({
      productId: u.productId, urunKod: p ? p.code : u.productId, urunAd: p ? p.name : '', birim: p?.unit || '', durum: u.durum, enEski: u.enEski,
      depolar: u.depolar.sort((a, b) => a.depo - b.depo),
    }));
  return { urunler: liste, ozet };
}

/**
 * Yönetici ekranı: rafa kaldırılan ürünler (ürün bazlı, belgeye bakılmaz). `bas` (ms) ile bitişsiz aralık; verilmezse milat.
 * Rafa kaldırma (geri alınanlar hariç, SIPARIS SATIS dahil) ve aynı aralıkta depodan rafsız gönderilen mal depo + ürün başına.
 * Dönen: { urunler: [{ depo, depoAd, productId, urunKod, urunAd, birim, rafa, rafsizGiden, kayit, son, raflar, kisiler }], ozet }.
 */
function kaldirilanListe({ depoNo = null, metin = '', bas = null, limit = 2000 } = {}) {
  const milat = new Date(`${config.kabulBaslangic(config.load())}T00:00:00`).getTime();
  const b = Number.isFinite(Number(bas)) && Number(bas) > 0 ? Number(bas) : milat;
  const out = new Map();
  const al = (depo, pid) => {
    const d = depoCoz(depo);
    const k = `${d}|${pid}`;
    let x = out.get(k);
    if (!x) out.set(k, (x = { depo: d, productId: String(pid), rafa: 0, rafsizGiden: 0, kayit: 0, son: 0, raflar: new Set(), kisiler: new Set() }));
    return x;
  };
  for (const m of db.all(
    `SELECT depo, product_id, shelf, delta, user, ts FROM movement
      WHERE kind = 'PUTAWAY' AND geri_at IS NULL AND ts >= ? AND delta > 0`,
    b,
  )) {
    const x = al(m.depo, m.product_id);
    x.rafa += Number(m.delta);
    x.kayit++;
    x.son = Math.max(x.son, m.ts);
    if (m.shelf) x.raflar.add(m.shelf);
    if (m.user) x.kisiler.add(m.user);
  }
  for (const t of db.all(
    `SELECT t.from_depo AS depo, l.product_id, l.qty, t.user, t.created_at AS ts
       FROM transfer t JOIN transfer_line l ON l.transfer_id = t.id
      WHERE t.kind = 'SEND' AND t.durum <> 'GERI' AND l.shelf = '' AND t.created_at >= ?`,
    b,
  )) {
    const x = al(t.depo, t.product_id);
    x.rafsizGiden += Number(t.qty);
    x.son = Math.max(x.son, t.ts);
    if (t.user) x.kisiler.add(t.user);
  }
  const q = String(metin || '').trim().toLocaleLowerCase('tr');
  const tum = [...out.values()].filter((x) => depoNo === null || x.depo === depoNo);
  const liste = tum
    .map((x) => ({ x, p: urun(x.productId) }))
    .filter(({ x, p }) => !q || [p?.code, p?.name, x.productId, ...(goruntu?.barcodes[x.productId] || [])].some((s) => String(s || '').toLocaleLowerCase('tr').includes(q)))
    .sort((p1, p2) => p2.x.son - p1.x.son);
  const depolar = new Map();
  for (const x of tum) {
    const d = depolar.get(x.depo) || { depo: x.depo, depoAd: depoAdi(x.depo), urun: 0, rafa: 0, rafsizGiden: 0 };
    d.urun++;
    d.rafa = yuvarla(d.rafa + x.rafa);
    d.rafsizGiden = yuvarla(d.rafsizGiden + x.rafsizGiden);
    depolar.set(x.depo, d);
  }
  return {
    bas: b,
    milat,
    urunler: liste.slice(0, limit).map(({ x, p }) => ({
      depo: x.depo, depoAd: depoAdi(x.depo), productId: x.productId, urunKod: p ? p.code : x.productId, urunAd: p ? p.name : '', birim: p?.unit || '',
      rafa: yuvarla(x.rafa), rafsizGiden: yuvarla(x.rafsizGiden), kayit: x.kayit, son: x.son, raflar: [...x.raflar].sort(), kisiler: [...x.kisiler].sort(),
    })),
    ozet: {
      urun: liste.length,
      rafa: yuvarla(liste.reduce((t, { x }) => t + x.rafa, 0)),
      rafsizGiden: yuvarla(liste.reduce((t, { x }) => t + x.rafsizGiden, 0)),
      depolar: [...depolar.values()].sort((p1, p2) => p1.depo - p2.depo),
    },
  };
}

function receiptById(id) {
  if (!goruntu) return null;
  return goruntu.belgeGorunum.find((r) => r.id === id) || require('./transfer').programKabulFisleri().find((r) => r.id === id) || null;
}

/** Rafa kaldırılmayı bekleyen miktar, ürün başına (depo verilirse o depoda). Vega stoku bunu içerir. */
function bekleyenKabul(depo = null) {
  const out = new Map();
  for (const x of bekleyenUrunler().values()) {
    if (x.bekleyen <= EPS || (depo !== null && x.depo !== depo)) continue;
    out.set(x.productId, (out.get(x.productId) || 0) + x.bekleyen);
  }
  return out;
}

// ---- Ana veri (terminale) --------------------------------------------------------------------

/** Bekleyen ürünler, terminalin belge listesi biçiminde: depo başına tek belge, satır kimliği `BEK-<depo>-<ürün>` (PUTAWAY'de belgesiz sayılır). */
function bekleyenBelgeleri(bekleyenler, gonderilen) {
  const gruplar = new Map();
  for (const x of bekleyenler) {
    if (!gonderilen.has(x.productId)) continue;
    if (!gruplar.has(x.depo)) gruplar.set(x.depo, []);
    gruplar.get(x.depo).push({ id: `BEK-${x.depo}-${x.productId}`, productId: x.productId, accepted: x.bekleyen, shelved: 0 });
  }
  return [...gruplar.entries()]
    .sort((p, q) => p[0] - q[0])
    .map(([d, lines]) => ({
      id: `BEK-${d}`,
      docNo: 'Rafa bekleyen ürünler',
      supplier: '',
      date: '',
      depot: d,
      depotName: depoAdi(d),
      lines: lines.sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0)),
    }));
}

/**
 * Açık ürün bazlı sayımların ürünleri: stoku ve hareketi olmasa da terminale gider, yoksa sayılacak ürün terminalin listesinde çıkmaz.
 */
function sayimdakiUrunler() {
  return new Set(db.all("SELECT DISTINCT p.product_id AS pid FROM count_product p JOIN count_session s ON s.id=p.session_id WHERE s.status='OPEN'").map((r) => String(r.pid)));
}

/** Terminale giden ana verinin tamamı (nesne). `master()` tek parça, `masterParcalari()` kovalara bölünmüş verir. */
function masterGovde() {
  if (!goruntu) {
    const e = new Error('Vega verisi henüz alınamadı. Yönetici programında Vega bağlantısını kontrol edin.');
    e.status = 503;
    throw e;
  }
  const cfg = config.load();
  // Terminale belge değil ürün bazlı bekleyen liste gider: depo başına tek "Rafa bekleyen ürünler" belgesi (satır = ürün).
  const bekleyenler = [...bekleyenUrunler().values()].filter((x) => x.bekleyen > EPS);
  // Sıra sabit olmalı: Vega ürünleri her yenilemede farklı sırayla verebiliyor; sıra değişince ETag ve kova özetleri
  // de değişip terminaller (2 dakikada bir) değişmemiş veriyi baştan indiriyordu.
  const locations = db.all('SELECT depo, product_id, shelf, qty FROM location WHERE qty > 0 ORDER BY depo, product_id, shelf');
  const ref = new Set(locations.map((l) => l.product_id));
  for (const h of db.all('SELECT DISTINCT product_id FROM product_home')) ref.add(h.product_id);
  for (const x of bekleyenler) ref.add(x.productId);
  const sayimda = sayimdakiUrunler();
  for (const pid of sayimda) ref.add(pid);

  const tum = cfg.urun.kapsam === 'tum';
  // Pasif kart terminale gitmez; yalnız programda bir rafta duruyorsa (raf stoku görünsün, kaldırılabilsin) gider.
  const rafta = new Set(locations.map((l) => l.product_id));
  const products = [];
  const gonderilen = new Set();
  for (const p of goruntu.products) {
    const toplam = goruntu.stokToplam.get(p.id);
    if (p.pasif && !rafta.has(p.id) && !sayimda.has(p.id)) continue;
    if (!tum && !ref.has(p.id) && !toplam && !goruntu.movedSet.has(p.id)) continue;
    gonderilen.add(p.id);
    const stocks = {};
    for (const [d, m] of goruntu.stokDepo) {
      const q = m.get(p.id);
      if (q) stocks[d] = Number(q);
    }
    products.push({ id: p.id, code: p.code, name: p.name, unit: p.unit, ...(p.pasif ? { passive: true } : {}), vegaStock: Number(toplam || 0), stocks, barcodes: [...(goruntu.barcodes[p.id] || [])].sort() });
  }
  products.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const bas = masterBas(bekleyenler, gonderilen);
  // Alan sırası eskisiyle aynı (tek parça ana verinin ETag'i değişmesin).
  const { warehouse, defaultDepot, depots, specialShelves, ...kalan } = bas;
  return {
    warehouse,
    defaultDepot,
    depots,
    products,
    shelves: db.all('SELECT depo, code, zone FROM shelf ORDER BY depo, code').map((s) => ({ depot: s.depo, code: s.code, zone: s.zone })),
    specialShelves,
    locations: locations.map((l) => ({ depot: l.depo, productId: l.product_id, shelf: l.shelf, qty: l.qty })),
    // Ürünün zimmetli rafları (Excel, Vega kartı, yönetici): rafa kaldırmada önerilir, sayımda rafta beklenir.
    homes: db
      .all('SELECT depo, product_id, shelf FROM product_home ORDER BY depo, product_id, shelf')
      .filter((h) => gonderilen.has(h.product_id))
      .map((h) => ({ depot: h.depo, productId: h.product_id, shelf: h.shelf })),
    ...kalan,
  };
}

/**
 * Ana verinin "head" parçası: depolar, özel raflar, rafa bekleyen ürünler (belge biçiminde), açık sayımlar, kullanıcılar,
 * transfer görünümü, APK sürümü. `gonderilen.has(ürün)`: ürün terminale gidiyor mu.
 */
function masterBas(bekleyenler, gonderilen) {
  const depoListe = depolar();
  const vars = varsayilanDepo();
  const acikSayimlar = db
    .all("SELECT id, no, title, blind, depo, scope, kind FROM count_session WHERE status='OPEN' ORDER BY created_at")
    // shelfless: rafsız (envanter) sayım; 2.5.0+ terminal raf sormaz. Eski terminal alanı tanımaz, gönderimi sunucu reddeder.
    .map((c) => {
      // products: ürün bazlı sayım (raflı: 3.0.0+ terminal, rafsız: 3.1.0+); eski terminal alanı yok sayar, asıl denetim gönderimde sunucuda.
      const u = sayimUrunleri(c.id);
      // productShelves (3.7.0+ terminal): ürünler raf adresi sırasıyla dizilir.
      const ur = u && c.kind !== 'RAFSIZ' ? sayimUrunRaflari(c.id) : null;
      return { id: c.id, no: c.no, title: c.title, blind: Boolean(c.blind), depot: c.depo, scope: c.scope ? c.scope.split(',') : [], ...(c.kind === 'RAFSIZ' ? { shelfless: true } : {}), ...(u ? { products: [...u] } : {}), ...(ur ? { productShelves: ur } : {}) };
    });
  // Personele verilen sayım ayrı alanda gider: 3.3.0 öncesi terminal bu alanı tanımaz, sayımı kimseye göstermez. `users`: henüz
  // bitirmemiş kullanıcılar.
  const counts = [];
  const userCounts = [];
  for (const c of acikSayimlar) {
    const p = sayimPersoneli(c.id);
    if (p.length) userCounts.push({ ...c, users: p.filter((x) => x.aktif && !x.bittiAt).map((x) => x.username) });
    else counts.push(c);
  }
  // Yetki (yetki.js): perms / depots / shelves null = sınırsız. Eski terminal bu alanları yok sayar; asıl denetim sunucuda.
  const users = db
    .all('SELECT username, name, salt, pin_hash, role, perms, depots, shelves FROM app_user WHERE active=1 ORDER BY username')
    .map((u) => ({ username: u.username, name: u.name, salt: u.salt, pinHash: u.pin_hash, ...yetki.terminalGorunumu(u) }));
  const bas = {
    warehouse: depoAdi(vars),
    defaultDepot: vars,
    depots: depoListe.map((d) => ({ id: d.ind, name: d.ad })),
    // Özel raflar (SIPARIS SATIS): terminal bunları her depoda tanımlı sayar; stok tutulmaz, öneri/uyarı/raf sınırı uygulanmaz.
    specialShelves: ozelRaflar(),
    // Rafa Kaldır'ın belgeye bağlı olmadığı depolar: terminal belgede olmayan ürünü de okutur, Vega stoku sınırı uygulamaz.
    freePutAwayDepots: belgesizDepolar(),
    receipts: bekleyenBelgeleri(bekleyenler, gonderilen),
    counts,
    ...(userCounts.length ? { userCounts } : {}),
    // Kapanan sayımlar (3.4.0+ terminal): bu arada çevrimdışı kalan terminal göndermediği sayımı silmez, "gönderin" der.
    closedCounts: db.all("SELECT id FROM count_session WHERE status IN ('CLOSED','APPROVED') AND closed_at>=? ORDER BY id", now() - 60 * 86400000).map((r) => r.id),
    users,
    // Depolar arası transfer: açık gönderimler ve hedef depo listesi (kapalıyken { on: false }).
    transfer: require('./transfer').terminalGorunumu(),
    // v3 sipariş hazırlama: açık siparişler ve satırları (kapalıyken { on: false }); eski terminal alanı tanımaz.
    orders: require('./siparis').terminalGorunumu(),
    // v3 terminal kolaylıkları; eski terminal alanı tanımaz. Terminal alan yoksa hepsini açık sayar.
    terminal: terminalKolayliklari(),
  };
  // Tek rafa düşürülecek ürünler (tekraf.js): açık kayıt yoksa alan hiç gitmez.
  const tekRaf = require('./tekraf').terminalGorunumu();
  if (tekRaf) bas.tekRaf = tekRaf;
  const apk = require('./apk').bilgi();
  if (apk) bas.app = { versionName: apk.versionName, versionCode: apk.versionCode, path: '/apk' };
  return bas;
}

function ozet(json) {
  return crypto.createHash('sha1').update(json).digest('base64').slice(0, 27);
}

/** Ayarlar › Terminal kolaylıkları → terminal ana verisi (`terminal` nesnesi). Ayar yoksa hepsi açık. */
function terminalKolayliklari() {
  const t = config.load().terminal || {};
  return { recentShelves: t.sonRaflar !== false, scanFlash: t.cerceve !== false, looseCode: t.kodGevsek !== false };
}

/** Eski terminaller (1.2.1 ve öncesi): bütün ana veri tek JSON. */
function master() {
  if (masterCache && masterCache.surum === surum) return masterCache;
  const json = JSON.stringify(masterGovde());
  masterCache = { surum, json, etag: '"' + ozet(json) + '"', boyut: json.length };
  return masterCache;
}

// ---- Ana veri, parça parça (1.3.0+) -----------------------------------------------------------
//
// 130 bin ürünlük liste her işlemden sonra baştan inince eski terminaller donuyordu. Ürünler kimliklerinin
// özetine göre sabit KOVA_SAYISI kovaya bölünür; ürünün stokları, barkodları, raf konumları ve zimmetleri kendi
// kovasındadır. Terminal elindeki parçaların özetini yollar, yalnız değişenler gelir (bir rafa kaldırma = bir kova)
// ve her parça terminalde ayrı kısa bir işlemle yazılır. "head" (depo, belge, sayım, kullanıcı) ve "shelves" ayrı parça.

const KOVA_SAYISI = 64;

/** FNV-1a 32 bit, UTF-16 kod birimleri üzerinden. Terminaldeki `Buckets.of` ile aynı olmalı. */
function kova(id) {
  let h = 0x811c9dc5;
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % KOVA_SAYISI;
}

let parcaCache = null;

/**
 * Map: anahtar ("head", "shelves", "b0".."b63", v2'de ayrıca "q0".."q63") → { hash, json }. Sıra: head, shelves,
 * kovalar, stok parçaları.
 *
 * v2 (1.5.0+ terminal): Vega stoku (`vegaStock`, `stocks`) kovadan ayrılıp stok parçasına (q) konur. Vega'da satış
 * olunca stok her turda değişir; kovanın içinde olsa bütün kovalar (yüzlerce KB) yeniden inerdi. Artık kova yalnız
 * rafa kaldırma/transfer/zimmet ile değişir, stok parçası ~50 KB'dır. v1 (eski terminal) kovada stokla birlikte alır.
 */
function masterParcalariTam(v = 1) {
  if (!parcaCache || parcaCache.surum !== surum) parcaCache = { surum, v1: null, v2: null };
  const onbellek = v >= 2 ? 'v2' : 'v1';
  if (parcaCache[onbellek]) return parcaCache[onbellek];
  const g = masterGovde();
  const kovalar = Array.from({ length: KOVA_SAYISI }, () => ({ products: [], locations: [], homes: [] }));
  const stoklar = Array.from({ length: KOVA_SAYISI }, () => []);
  for (const p of g.products) {
    const k = kova(p.id);
    if (v >= 2) {
      const { vegaStock, stocks, ...govde } = p;
      kovalar[k].products.push(govde);
      if (vegaStock || Object.keys(stocks).length) stoklar[k].push({ id: p.id, vs: vegaStock, st: stocks });
    } else kovalar[k].products.push(p);
  }
  for (const l of g.locations) kovalar[kova(l.productId)].locations.push(l);
  for (const h of g.homes) kovalar[kova(h.productId)].homes.push(h);
  const { products, locations, homes, shelves, ...head } = g;
  const parcalar = new Map();
  const ekle = (k, x) => {
    const json = JSON.stringify(x);
    parcalar.set(k, { hash: ozet(json), json });
  };
  ekle('head', head);
  ekle('shelves', shelves);
  kovalar.forEach((x, i) => ekle('b' + i, x));
  if (v >= 2) stoklar.forEach((x, i) => ekle('q' + i, { items: x }));
  parcaCache[onbellek] = parcalar;
  return parcalar;
}

// ---- Ana veri, artımlı (1.5.0+ terminal: v2 ve v3) ----------------------------------------------
//
// Eskiden her değişiklikte (her rafa kaldırma, her Vega okuması) 130 bin ürünün tamamı baştan kurulup 30 MB JSON'a çevriliyor
// ve özetleniyordu (~1 sn; program tek iş parçacığında çalıştığından o sırada bütün terminaller ve yönetim ekranı bekliyordu).
// Artık parçalar bileşenlerinden saklanır, yalnız değişen bileşen yeniden kurulur:
//   - ürün kartı metinleri Vega'daki kartlar değişince,
//   - raf stoku ve raf adresi satırları yalnız değişen ürünün kovasında (db.js "Değişen ürün izi"),
//   - Vega stoku parçaları stok değişince,
//   - "head" her seferinde (küçük).
// v2 parçaları `masterParcalariTam(2)` ile bayt bayt aynıdır (test/anaveri.test.js); eski APK baştan indirmez.
// v3 (2.4.0+ terminal): kova üçe ayrılır: b = ürün kartları, l = raf stoku, h = raf adresleri. Bir rafa kaldırma artık
// ~450 KB'lık kovayı değil yalnız o kovanın raf stokunu (birkaç KB) indirir.

let av = null;

/** Ürünün raf stoku / raf adresi satırları bellekte: ürün → satırlar; kova → o kovada satırı olan ürünler. */
function aynaYeni() {
  return { urun: new Map(), kova: Array.from({ length: KOVA_SAYISI }, () => new Set()), kirli: new Set() };
}

function aynaKoy(ayna, pid, satirlar, k) {
  if (satirlar.length) {
    ayna.urun.set(pid, satirlar);
    ayna.kova[k].add(pid);
  } else {
    ayna.urun.delete(pid);
    ayna.kova[k].delete(pid);
  }
  ayna.kirli.add(k);
}

// Satırların JSON metni saklanmaz (190 bin raf adresi); kovanın dizisi kurulurken yazılır.
const konumSatiri = (pid, r) => ({ d: r.depo, s: r.shelf, q: r.qty });
const adresSatiri = (pid, r) => ({ d: r.depo, s: r.shelf });
const satirMetni = (x) => JSON.stringify(x.q === undefined ? { depot: x.d, productId: x.pid, shelf: x.s } : { depot: x.d, productId: x.pid, shelf: x.s, qty: x.q });
// `passive`: rafta durduğu için giden pasif kart; 3.3.1+ terminal okutulunca uyarır, eskisi alanı tanımaz.
const kartMetni = (p) => JSON.stringify({ id: p.id, code: p.code, name: p.name, unit: p.unit, ...(p.pasif ? { passive: true } : {}), barcodes: [...(goruntu.barcodes[p.id] || [])].sort() });
// Terminale ürün olarak gitmeyen pasif kart: yalnız okutulunca "barkodu tanımlı değil" yerine "pasif" densin diye (v3 kovasında `passives`).
const pasifMetni = (p) => JSON.stringify({ code: p.code, name: p.name, barcodes: [...(goruntu.barcodes[p.id] || [])].sort() });

function avKova(pid) {
  const e = av.kartIndex.get(pid);
  return e ? e.k : kova(pid);
}

/** Tabloyu baştan okur (ilk kurulum, çok satır değişince). */
function aynaYukle(tur) {
  const ayna = aynaYeni();
  const rows = tur === 'l'
    ? db.all('SELECT depo, product_id, shelf, qty FROM location WHERE qty > 0 ORDER BY product_id, depo, shelf')
    : db.all('SELECT depo, product_id, shelf FROM product_home ORDER BY product_id, depo, shelf');
  const satir = tur === 'l' ? konumSatiri : adresSatiri;
  let pid = null;
  let liste = null;
  for (const r of rows) {
    if (r.product_id !== pid) {
      if (liste) aynaKoy(ayna, pid, liste, avKova(pid));
      pid = r.product_id;
      liste = [];
    }
    liste.push(satir(pid, r));
  }
  if (liste) aynaKoy(ayna, pid, liste, avKova(pid));
  for (let k = 0; k < KOVA_SAYISI; k++) ayna.kirli.add(k);
  return ayna;
}

function aynaUrun(tur, pid) {
  if (tur === 'l') {
    aynaKoy(av.konum, pid, db.all('SELECT depo, shelf, qty FROM location WHERE product_id=? AND qty > 0 ORDER BY depo, shelf', pid).map((r) => konumSatiri(pid, r)), avKova(pid));
  } else {
    aynaKoy(av.adres, pid, db.all('SELECT depo, shelf FROM product_home WHERE product_id=? ORDER BY depo, shelf', pid).map((r) => adresSatiri(pid, r)), avKova(pid));
  }
}

/** Kovadaki satırlar eski sırayla (depo, ürün, raf) virgülle birleşik; `suz` verilirse yalnız o ürünler. */
function aynaDizi(ayna, k, suz = null) {
  const hepsi = [];
  for (const pid of ayna.kova[k]) {
    if (suz && !suz(pid)) continue;
    for (const r of ayna.urun.get(pid)) hepsi.push({ d: r.d, pid, s: r.s, q: r.q });
  }
  hepsi.sort((a, b) => a.d - b.d || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0) || (a.s < b.s ? -1 : a.s > b.s ? 1 : 0));
  return hepsi.map(satirMetni).join(',');
}

/** Aynı metin yeniden özetlenmez. */
function ozetli(onbellek, anahtar, json) {
  const e = onbellek.get(anahtar);
  if (e && e.json === json) return e;
  const y = { json, hash: ozet(json) };
  onbellek.set(anahtar, y);
  return y;
}

/** Bu değişiklik sayacındaki ana verinin bileşenleri (bkz. yukarıdaki açıklama). */
function anaVeriKur() {
  if (!goruntu) {
    const e = new Error('Vega verisi henüz alınamadı. Yönetici programında Vega bağlantısını kontrol edin.');
    e.status = 503;
    throw e;
  }
  if (av && av.acilis !== db.acilis()) av = null;
  if (!av) {
    av = {
      acilis: db.acilis(), surum: -1, kartNesil: -1, stokKaynak: null,
      kartIndex: new Map(), kovaUrun: [], uyeler: new Array(KOVA_SAYISI).fill(null),
      konum: null, adres: null, rafKirli: true,
      pDizi: new Array(KOVA_SAYISI).fill(''), pasDizi: new Array(KOVA_SAYISI).fill(''), lDizi: new Array(KOVA_SAYISI).fill(''), hDizi: new Array(KOVA_SAYISI).fill(''), qJson: new Array(KOVA_SAYISI).fill(''),
      head: null, shelves: null, ozetler: new Map(), haritalar: {},
      // Üyelik (hangi ürün terminale gidiyor) en son hangi girdilerle hesaplandı.
      uyeKart: -1, uyeTum: null, uyeStok: null, bekleyen: new Set(),
    };
  }
  if (av.surum === surum) return av;

  // 1. Ürün kartları: Vega'daki kartlar ya da barkodlar yeniden okunduysa metinleri baştan.
  let kartDegisti = false;
  if (av.kartNesil !== kartNesil) {
    kartDegisti = true;
    av.kartIndex = new Map();
    av.kovaUrun = Array.from({ length: KOVA_SAYISI }, () => []);
    for (const p of goruntu.products) {
      const e = { id: p.id, p, k: kova(p.id), dahil: false };
      av.kartIndex.set(p.id, e);
      av.kovaUrun[e.k].push(e);
    }
    for (const l of av.kovaUrun) l.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    av.uyeler.fill(null);
    av.kartNesil = kartNesil;
  }

  // 2. Raf stoku ve raf adresi aynaları: yalnız değişen ürünler yeniden okunur.
  const degisen = db.degisenAl();
  let aynaBastan = false;
  if (!av.konum || !av.adres || degisen.length > 20000) {
    av.konum = aynaYukle('l');
    av.adres = aynaYukle('h');
    av.rafKirli = true;
    aynaBastan = true;
  } else {
    for (const x of degisen) {
      if (x.t === 's') av.rafKirli = true;
      else aynaUrun(x.t, x.pid);
    }
  }

  // 3. Terminale giden ürünler (masterGovde ile aynı kural).
  const cfg = config.load();
  const tum = cfg.urun.kapsam === 'tum';
  const bekleyenler = [...bekleyenUrunler().values()].filter((x) => x.bekleyen > EPS);
  const bekleyen = new Set(bekleyenler.map((x) => x.productId));
  const sayimda = sayimdakiUrunler();
  const uyeDegisti = new Array(KOVA_SAYISI).fill(false);
  const dahilMi = (e) => {
    const rafta = av.konum.urun.has(e.id);
    // Pasif kart terminale gitmez; yalnız programda bir rafta duruyorsa (raf stoku görünsün, kaldırılabilsin) gider.
    return !(e.p.pasif && !rafta && !sayimda.has(e.id))
      && (tum || rafta || sayimda.has(e.id) || av.adres.urun.has(e.id) || bekleyen.has(e.id) || Boolean(goruntu.stokToplam.get(e.id)) || goruntu.movedSet.has(e.id));
  };
  // Kartlar, kapsam ayarı ya da Vega stoku değişmediyse 125 bin ürün baştan taranmaz: yalnız raf stoku / raf adresi değişen
  // ve rafa bekleyen listesine giren ya da çıkan ürünlere bakılır.
  const bakilacak = new Set();
  if (aynaBastan || av.uyeKart !== kartNesil || av.uyeTum !== tum || av.uyeStok !== goruntu.stokDepo) {
    for (let k = 0; k < KOVA_SAYISI; k++) {
      for (const e of av.kovaUrun[k]) e.dahil = dahilMi(e);
      bakilacak.add(k);
    }
  } else {
    const aday = new Set();
    for (const x of degisen) if (x.t !== 's') aday.add(x.pid);
    for (const id of bekleyen) if (!av.bekleyen.has(id)) aday.add(id);
    for (const id of av.bekleyen) if (!bekleyen.has(id)) aday.add(id);
    for (const id of sayimda) if (!av.sayimda.has(id)) aday.add(id);
    for (const id of av.sayimda) if (!sayimda.has(id)) aday.add(id);
    for (const id of aday) {
      const e = av.kartIndex.get(id);
      if (!e) continue;
      const d = dahilMi(e);
      if (d !== e.dahil) {
        e.dahil = d;
        bakilacak.add(e.k);
      }
    }
  }
  av.uyeKart = kartNesil;
  av.uyeTum = tum;
  av.uyeStok = goruntu.stokDepo;
  av.bekleyen = bekleyen;
  av.sayimda = sayimda;
  for (const k of bakilacak) {
    const yeni = av.kovaUrun[k].filter((e) => e.dahil);
    const eski = av.uyeler[k];
    let ayni = Boolean(eski) && eski.length === yeni.length;
    for (let i = 0; ayni && i < yeni.length; i++) if (eski[i] !== yeni[i]) ayni = false;
    if (!ayni) {
      av.uyeler[k] = yeni;
      uyeDegisti[k] = true;
      av.pDizi[k] = yeni.map((e) => kartMetni(e.p)).join(',');
      av.pasDizi[k] = av.kovaUrun[k].filter((e) => e.p.pasif && !e.dahil).map((e) => pasifMetni(e.p)).join(',');
    }
  }
  const gonderilen = { has: (id) => av.kartIndex.get(String(id))?.dahil === true };

  // 4. Kova bileşenleri.
  const stokDegisti = av.stokKaynak !== goruntu.stokDepo;
  for (let k = 0; k < KOVA_SAYISI; k++) {
    if (av.konum.kirli.has(k)) av.lDizi[k] = aynaDizi(av.konum, k);
    if (av.adres.kirli.has(k) || uyeDegisti[k]) av.hDizi[k] = aynaDizi(av.adres, k, gonderilen.has);
    if (stokDegisti || uyeDegisti[k]) {
      const items = [];
      for (const e of av.uyeler[k]) {
        const toplam = goruntu.stokToplam.get(e.id);
        const stocks = {};
        for (const [d, m] of goruntu.stokDepo) {
          const q = m.get(e.id);
          if (q) stocks[d] = Number(q);
        }
        const vegaStock = Number(toplam || 0);
        if (vegaStock || Object.keys(stocks).length) items.push({ id: e.id, vs: vegaStock, st: stocks });
      }
      av.qJson[k] = JSON.stringify({ items });
    }
  }
  av.konum.kirli.clear();
  av.adres.kirli.clear();
  av.stokKaynak = goruntu.stokDepo;

  // 5. head ve raflar.
  av.head = ozetli(av.ozetler, 'head', JSON.stringify(masterBas(bekleyenler, gonderilen)));
  if (av.rafKirli || !av.shelves) {
    av.shelves = ozetli(av.ozetler, 'shelves', JSON.stringify(db.all('SELECT depo, code, zone FROM shelf ORDER BY depo, code').map((s) => ({ depot: s.depo, code: s.code, zone: s.zone }))));
    av.rafKirli = false;
  }
  av.haritalar = {};
  av.surum = surum;
  return av;
}

/**
 * Map: anahtar → { hash, json }. v1: head, shelves, b0..b63 (kovada stokla; `masterParcalariTam`). v2: ayrıca q0..q63 (Vega
 * stoku ayrı). v3: b (ürün kartları; `passives`: gönderilmeyen pasif kartların kodu ve barkodları), l (raf stoku), h (raf adresleri), q.
 */
function masterParcalari(v = 1) {
  // İşlem içinden çağrılırsa (geri alınabilecek veri) aynalara dokunulmaz.
  if (v < 2 || db.txIcinde()) return masterParcalariTam(v);
  const a = anaVeriKur();
  const tur = v >= 3 ? 'v3' : 'v2';
  if (a.haritalar[tur]) return a.haritalar[tur];
  const m = new Map();
  m.set('head', a.head);
  m.set('shelves', a.shelves);
  // Bileşeni değişmemiş parça yeniden özetlenmez (kova ~450 KB). Parçanın metni saklanmaz (v2 ve v3 birlikte 60 MB tutardı):
  // bileşenleri saklıdır, `json` istenince birleştirilir.
  const parca = (anahtar, bilesenler, kur) => {
    const onceki = a.ozetler.get(anahtar);
    if (onceki && onceki.b.length === bilesenler.length && onceki.b.every((x, i) => x === bilesenler[i])) return onceki;
    const y = {
      hash: ozet(kur(bilesenler)),
      b: bilesenler,
      get json() {
        return kur(this.b);
      },
    };
    a.ozetler.set(anahtar, y);
    return y;
  };
  if (tur === 'v3') {
    for (let k = 0; k < KOVA_SAYISI; k++) m.set('b' + k, parca('3b' + k, [a.pDizi[k], a.pasDizi[k]], (b) => `{"products":[${b[0]}]${b[1] ? `,"passives":[${b[1]}]` : ''}}`));
    for (let k = 0; k < KOVA_SAYISI; k++) m.set('l' + k, parca('3l' + k, [a.lDizi[k]], (b) => `{"locations":[${b[0]}]}`));
    for (let k = 0; k < KOVA_SAYISI; k++) m.set('h' + k, parca('3h' + k, [a.hDizi[k]], (b) => `{"homes":[${b[0]}]}`));
  } else {
    for (let k = 0; k < KOVA_SAYISI; k++) {
      m.set('b' + k, parca('2b' + k, [a.pDizi[k], a.lDizi[k], a.hDizi[k]], (b) => `{"products":[${b[0]}],"locations":[${b[1]}],"homes":[${b[2]}]}`));
    }
  }
  for (let k = 0; k < KOVA_SAYISI; k++) m.set('q' + k, ozetli(a.ozetler, 'q' + k, a.qJson[k]));
  a.haritalar[tur] = m;
  return m;
}

/**
 * Terminalin bilmediği ya da değişmiş parçalar, en çok `en` kova. head, shelves ve stok parçaları sınırdan sayılmaz.
 * Dönen JSON metni: { buckets, surum, parts: [{ key, hash, data }], remaining }. `surum`: bu verinin değişiklik sayacı
 * (terminal `GET /api/changes?since=` ile bunu bekler).
 *
 * v2+'da stok parçası kovasına bağlıdır: kova bu cevapta geliyorsa (terminal yeni ürünün stokunu bilmez) ya da terminalde
 * güncel kova varsa gönderilir; kovası eski kalan terminale stok parçası gönderilmez. v3'te bir kovanın b, l, h parçaları
 * birlikte bir kova sayılır.
 */
function masterParcaCevabi(bilinen = {}, en = 8, v = 1) {
  const parcalar = masterParcalari(v);
  const giden = [];
  const stok = [];
  let kalan = 0;
  let kovaSayisi = 0;
  for (const k of ['head', 'shelves']) if (bilinen[k] !== parcalar.get(k).hash) giden.push(k);
  const turler = v >= 3 ? ['b', 'l', 'h'] : ['b'];
  for (let i = 0; i < KOVA_SAYISI; i++) {
    const eksik = turler.filter((t) => bilinen[t + i] !== parcalar.get(t + i).hash);
    if (eksik.length) {
      if (kovaSayisi >= en) {
        kalan++;
        continue;
      }
      kovaSayisi++;
      for (const t of eksik) giden.push(t + i);
    }
    if (v < 2) continue;
    if (!eksik.includes('b') && bilinen['q' + i] === parcalar.get('q' + i).hash) continue;
    stok.push('q' + i);
  }
  const govde = [...giden, ...stok]
    .map((k) => {
      const p = parcalar.get(k);
      return `{"key":${JSON.stringify(k)},"hash":${JSON.stringify(p.hash)},"data":${p.json}}`;
    })
    .join(',');
  return `{"buckets":${KOVA_SAYISI},"surum":${surum},"parts":[${govde}],"remaining":${kalan}}`;
}

// ---- Yönetici görünümleri -------------------------------------------------------------------

function rafToplamlari(depo = null) {
  const m = new Map();
  const rows =
    depo === null
      ? db.all('SELECT product_id, SUM(qty) AS q, COUNT(*) AS n FROM location WHERE qty>0 GROUP BY product_id')
      : db.all('SELECT product_id, SUM(qty) AS q, COUNT(*) AS n FROM location WHERE qty>0 AND depo=? GROUP BY product_id', depo);
  for (const r of rows) m.set(r.product_id, { q: r.q, n: r.n });
  return m;
}

/** Ürün → Türkçe ad sırasındaki yeri; kartlar yeniden okununca baştan kurulur. */
let adSira = { nesil: -1, sira: new Map() };
function adSirasi() {
  if (adSira.nesil !== kartNesil) {
    const sirali = [...goruntu.products].sort((a, b) => trSira.compare(a.name, b.name));
    adSira = { nesil: kartNesil, sira: new Map(sirali.map((p, i) => [p.id, i])) };
  }
  return adSira.sira;
}

/** Ürün listesi: Vega stoku, raflardaki toplam, bekleyen kabul ve yerleşmemiş fark (depo verilirse o depoda). */
/**
 * Ürün terminale gidiyor mu, gitmiyorsa neden (Ürünler ekranı). masterGovde ile aynı kural: pasif kart yalnız rafta
 * duruyorsa gider; "kullanılan kartlar" kapsamında stoklu, rafta, zimmetli, rafa bekleyen ya da son günlerde hareketli olmalı.
 * Kümeler ana veri sürümüyle önbelleğe alınır (her aramada 190 bin adres okunmasın).
 */
let terminalKumeOnbellek = null;
function terminalKumeleri() {
  if (terminalKumeOnbellek && terminalKumeOnbellek.surum === surum && terminalKumeOnbellek.goruntu === goruntu) return terminalKumeOnbellek;
  terminalKumeOnbellek = {
    surum,
    goruntu,
    rafta: new Set(db.all('SELECT DISTINCT product_id FROM location WHERE qty > 0').map((r) => r.product_id)),
    zimmet: new Set(db.all('SELECT DISTINCT product_id FROM product_home').map((r) => r.product_id)),
    bekleyen: new Set([...bekleyenUrunler().values()].filter((x) => x.bekleyen > EPS).map((x) => x.productId)),
  };
  return terminalKumeOnbellek;
}

function terminalDurumu(p, k = terminalKumeleri()) {
  const id = String(p.id);
  const rafta = k.rafta.has(id);
  const tum = config.load().urun.kapsam === 'tum';
  const stok = Boolean(goruntu && goruntu.stokToplam.get(id));
  const hareket = Boolean(goruntu && goruntu.movedSet.has(id));
  const kapsamda = tum || rafta || k.zimmet.has(id) || k.bekleyen.has(id) || stok || hareket;
  const pasifEngel = Boolean(p.pasif) && !rafta;
  const gun = config.load().urun.gun;
  const kontroller = [
    { ok: true, metin: "Kart Vega'da var" },
    pasifEngel
      ? { ok: false, baslik: 'Kart pasif.', metin: 'Terminale yalnız aktif kartlar gönderilir (rafta duran pasif kart istisna). Okutulunca terminal "kart pasif" der.' }
      : { ok: true, metin: p.pasif ? 'Kart pasif ama rafta duruyor, terminale gider' : 'Kart aktif' },
    kapsamda
      ? { ok: true, metin: tum ? 'Ürün listesi kapsamı: tüm kartlar' : `Ürün listesi kapsamında (${[stok && 'stoklu', rafta && 'rafta', k.zimmet.has(id) && 'rafa zimmetli', k.bekleyen.has(id) && 'rafa bekleyen', hareket && `son ${gun} günde hareketli`].filter(Boolean).join(', ')})` }
      : { ok: false, baslik: 'Ürün listesi kapsamında değil.', metin: `Stoğu yok, rafta değil, son ${gun} günde hareket görmemiş. Ayarlar › Veri kaynağı › Terminaldeki ürün listesi "Tüm kartlar" yapılırsa gider.` },
  ];
  const terminalde = !pasifEngel && kapsamda;
  let ipucu = null;
  if (pasifEngel) ipucu = "Vega'da kartı aktif yapınca bir sonraki eşitlemede terminalde görünür.";
  else if (!kapsamda) ipucu = 'Mal gelince (stok ya da rafa bekleyen) kart kendiliğinden terminale gider.';
  return { terminalde, kontroller, ipucu };
}

/**
 * Ürünlerin sayım durumu (Ürünler ekranı): iptal edilmemiş herhangi bir sayımda sayılan ürün "sayıldı"; stoklu raflarından biri hiç
 * sayılmadıysa (depoda açık sayım dönemi varsa yalnız o dönemin sayımları) ya da (bütün depolarda) stoku olan bir depoda sayılmadıysa "eksik"; hiç sayılmayan ürün haritada yoktur.
 * Rafsız sayım satırı ürünün o depodaki bütün stokunu sayar. Döner: Map(pid -> { durum, tarih, raflar: [sayılmayan raf] }).
 */
function sayimDurumlari(depo = null, pid = null) {
  const kos = [depo === null ? '' : ' AND s.depo=?', pid === null ? '' : ' AND l.product_id=?'].join('');
  const arg = [depo, pid].filter((x) => x !== null);
  const sayilan = new Map(); // pid -> Map(depo -> { raflar: Set, rafsiz, tarih })
  for (const l of db.all(`SELECT s.depo AS depo, l.product_id AS pid, l.shelf AS shelf, l.submitted_at AS ts FROM count_line l JOIN count_session s ON s.id=l.session_id WHERE s.status<>'CANCELLED'
    AND NOT EXISTS(SELECT 1 FROM sayim_donem d WHERE d.depo=s.depo AND d.bit IS NULL AND d.id<>s.donem)${kos}`, ...arg)) {
    let d = sayilan.get(l.pid);
    if (!d) sayilan.set(l.pid, (d = new Map()));
    let x = d.get(l.depo);
    if (!x) d.set(l.depo, (x = { raflar: new Set(), rafsiz: false, tarih: 0 }));
    if (l.shelf.startsWith(RAFSIZ_ONEK)) x.rafsiz = true;
    else x.raflar.add(l.shelf);
    x.tarih = Math.max(x.tarih, l.ts);
  }
  const rafKos = [depo === null ? '' : ' AND depo=?', pid === null ? '' : ' AND product_id=?'].join('');
  const stoklu = new Map(); // pid -> Map(depo -> [raf])
  for (const r of db.all(`SELECT depo, product_id AS pid, shelf FROM location WHERE qty>0${rafKos}`, ...arg)) {
    if (!sayilan.has(r.pid) || ozelRafMi(r.shelf)) continue;
    let d = stoklu.get(r.pid);
    if (!d) stoklu.set(r.pid, (d = new Map()));
    if (!d.has(r.depo)) d.set(r.depo, []);
    d.get(r.depo).push(r.shelf);
  }
  const sonuc = new Map();
  for (const [urunId, depolarda] of sayilan) {
    const raflari = stoklu.get(urunId) || new Map();
    const bakilan = new Set([...depolarda.keys(), ...raflari.keys()]);
    if (depo === null && goruntu) for (const [d, m] of goruntu.stokDepo) if (m.get(urunId)) bakilan.add(Number(d));
    const eksik = [];
    let tam = true;
    let tarih = 0;
    for (const d of bakilan) {
      const x = depolarda.get(d);
      if (!x) {
        tam = false;
        eksik.push(...(raflari.get(d) || []));
        continue;
      }
      tarih = Math.max(tarih, x.tarih);
      if (x.rafsiz) continue;
      const kalan = (raflari.get(d) || []).filter((r) => !x.raflar.has(r));
      if (kalan.length) tam = false;
      eksik.push(...kalan);
    }
    sonuc.set(urunId, { durum: tam ? 'sayildi' : 'eksik', tarih, raflar: eksik });
  }
  return sonuc;
}

/** Terminalde açık duran ürün bazlı sayımlardaki ürünler ("İş emrinde"). */
function isEmrindekiUrunler(depo = null) {
  return new Set(
    db.all(`SELECT DISTINCT p.product_id AS pid FROM count_product p JOIN count_session s ON s.id=p.session_id WHERE s.status='OPEN'${depo === null ? '' : ' AND s.depo=?'}`, ...(depo === null ? [] : [depo])).map((r) => r.pid),
  );
}

/**
 * Ürünler ekranından sayım iş emri: seçilen ürünler ürün bazlı sayım olarak deponun terminallerine verilir.
 * Raflı: ürünler stoklu oldukları ve bu depodaki öteki adresli raflar okutularak sayılır; rafı bilinmeyen ürün de aynı sayımdadır (bkz. sayimEmriYaz).
 * Rafsız: raf okutulmaz, toplam Vega stokuyla karşılaştırılır.
 */
function urunSayimiAc(depoNo, { urunler, rafsiz = false, title, blind, note, personel } = {}) {
  const hata = (m) => Object.assign(new Error(m), { status: 400 });
  const ids = [...new Set((Array.isArray(urunler) ? urunler : []).map((x) => String(x ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw hata('Sayılacak ürün seçilmedi');
  if (ids.length > SAYIM_URUN_SINIR) throw hata(`Bir iş emrine en çok ${SAYIM_URUN_SINIR} ürün girer`);
  const kisiler = sayimPersonelDogrula(depoNo, personel);
  if (ids.some((pid) => !urun(pid))) throw hata("Vega'da bulunamayan ürün var; listeyi yenileyin");
  const urunRafi = new Map();
  if (!rafsiz) {
    for (const pid of ids) {
      const r = db.all('SELECT shelf FROM location WHERE depo=? AND product_id=? AND qty>0', depoNo, pid).map((x) => x.shelf).filter((x) => !ozelRafMi(x));
      if (r.length) urunRafi.set(pid, r);
    }
    adresleriEkle(depoNo, urunRafi);
  }
  const r = sayimEmriYaz({ depoNo, baslik: String(title || 'Sayılmamış ürünler').trim() || 'Sayılmamış ürünler', blind, note, urunler: ids, urunRafi, rafsiz, kisiler });
  log.bilgi(`Sayım iş emri: ${emirMetni(r)}`);
  return r;
}

function urunListesi({ q = '', filtre = 'hepsi', limit = 300, depo = null, aktif = false } = {}) {
  const sayac = { sayilmis: 0, sayilmamis: 0 };
  if (!goruntu) return { toplam: 0, liste: [], sayac };
  const sayim = sayimDurumlari(depo);
  const emirde = isEmrindekiUrunler(depo);
  const raf = rafToplamlari(depo);
  const bek = bekleyenKabul(depo);
  // Yalnız "raf adresi yok" süzgecinde gerekir (190 bin adres her aramada okunmasın).
  const zimmetli = filtre !== 'adressiz' ? null : new Set(
    (depo === null ? db.all('SELECT DISTINCT product_id FROM product_home') : db.all('SELECT DISTINCT product_id FROM product_home WHERE depo=?', depo)).map((r) => r.product_id),
  );
  const ara = String(q || '').trim();
  if (ara) aramaKullanildi();
  const qt = fuzzy.tokens(ara);
  const compact = qt.join('');
  const bc = goruntu.barcodes;
  const out = [];
  let toplam = 0;
  for (const p of goruntu.products) {
    if (aktif && p.pasif) continue;
    const vs = vegaStok(p.id, depo);
    const r = raf.get(p.id);
    const rq = r ? r.q : 0;
    const b = bek.get(p.id) || 0;
    const fark = yuvarla(vs - rq - b);
    let skor = 0;
    if (ara) {
      skor = (bc[p.id] || []).includes(ara) ? 100 : fuzzy.puan(qt, compact, arama(p));
      if (!skor) continue;
    }
    // Sayılmış/sayılmamış sayaçları süzgeçten bağımsız: stoklu, rafta, bekleyen ya da sayılmış ürünler (ararken bulunanların hepsi).
    const s = sayim.get(p.id) || null;
    const sayildi = s?.durum === 'sayildi';
    const kumede = Boolean(ara || vs || r || b || s);
    if (kumede) sayac[sayildi ? 'sayilmis' : 'sayilmamis']++;
    if ((filtre === 'sayilmis' && !(kumede && sayildi)) || (filtre === 'sayilmamis' && !(kumede && !sayildi))) continue;
    // Sahada aranacak mal: Vega'da var, hiçbir rafta yok, hiç sayılmamış (İsmail, 2026-12-31).
    if (filtre === 'sayilmamis-rafsiz' && !(!s && vs > EPS && !(rq > EPS))) continue;
    if (filtre === 'rafta' && !r) continue;
    if (filtre === 'yerlesmemis' && !(fark > EPS)) continue;
    if (filtre === 'fazla' && !(fark < -EPS)) continue;
    if (filtre === 'bekleyen' && !(b > EPS)) continue;
    if (filtre === 'adressiz' && !(vs > EPS && !r && !zimmetli.has(p.id))) continue;
    // Ararken stoksuz kartlar da bulunur (isimle aranan ürün henüz depoda olmayabilir).
    if (filtre === 'hepsi' && !ara && !vs && !r && !b) continue;
    toplam++;
    const isEmri = emirde.has(p.id);
    // Sayılmayan üstte; iş emrine verilmiş olan onların altında, sayılan en altta.
    out.push({ p, vs, rq, n: r ? r.n : 0, b, fark, skor, s, isEmri, sira: sayildi ? 2 : isEmri ? 1 : 0 });
  }
  // Ad sırası kartlar değişmedikçe aynıdır: 60 bin satır her seferinde Türkçe karşılaştırmayla sıralanmaz.
  const sira = adSirasi();
  out.sort((a, b) => b.skor - a.skor || a.sira - b.sira || sira.get(a.p.id) - sira.get(b.p.id));
  return {
    toplam,
    liste: out.slice(0, limit).map((x) => ({ ...x.p, vegaStock: x.vs, raf: x.rq, rafSayisi: x.n, bekleyen: yuvarla(x.b), fark: x.fark, skor: x.skor, terminalde: terminalDurumu(x.p).terminalde, sayim: x.s, isEmri: x.isEmri })),
    sayac,
  };
}

function urunDetay(id, depo = null) {
  const p = urun(id);
  const pid = String(id);
  const konumlar = db
    .all('SELECT depo, shelf, qty, updated_at FROM location WHERE product_id=? AND qty>0 ORDER BY depo, qty DESC', pid)
    .map((k) => ({ ...k, depoAd: depoAdi(k.depo) }));
  const hareketler = db
    .all('SELECT * FROM movement WHERE product_id=? ORDER BY ts DESC, id DESC LIMIT 200', pid)
    .map((h) => ({ ...h, depoAd: depoAdi(h.depo) }));
  const kabul = belgelerDagitimli()
    .filter((r) => r.lines.some((l) => l.productId === pid))
    .slice(0, 30)
    .map((r) => {
      const l = r.lines.find((x) => x.productId === pid);
      return { id: r.id, docNo: r.docNo, tur: r.tur, date: r.date, supplier: r.supplier, depo: r.depo, depoAd: r.depoAd, accepted: l.accepted, shelved: l.shelved, acik: r.acik };
    });
  // Depo depo özet: Vega stoku, raflar, bekleyen, yerleşmemiş.
  const depoSet = new Set(konumlar.map((k) => k.depo));
  if (goruntu) for (const [d, m] of goruntu.stokDepo) if (m.get(pid)) depoSet.add(d);
  for (const r of kabul) if (r.acik) depoSet.add(r.depo);
  const depolarOzet = [...depoSet]
    .filter((d) => d !== undefined)
    .sort((a, b) => a - b)
    .map((d) => {
      const vs = vegaStok(pid, d);
      const raf = konumlar.filter((k) => k.depo === d).reduce((t, k) => t + k.qty, 0);
      const bek = bekleyenKabul(d).get(pid) || 0;
      return { depo: d, depoAd: depoAdi(d), vegaStock: vs, raf: yuvarla(raf), bekleyen: yuvarla(bek), fark: yuvarla(vs - raf - bek) };
    });
  const vs = vegaStok(pid);
  const raf = konumlar.reduce((t, k) => t + k.qty, 0);
  const bek = bekleyenKabul().get(pid) || 0;
  return {
    urun: p ? { ...p, barcodes: goruntu.barcodes[pid] || [] } : { id: pid, code: '?', name: "Vega'da bulunamayan kart", unit: '' },
    // Ürünler ekranının sağ bölmesi: terminalde mi, değilse hangi koşul tutmuyor. Vega'da olmayan kart (silinmiş) burada görünmez.
    terminal: p ? terminalDurumu(p) : { terminalde: false, kontroller: [{ ok: false, baslik: "Kart Vega'da yok.", metin: 'Silinmiş (DELETED) ya da başka firmanın kartı olabilir; "Neden terminalde yok?" ile Vega\'dan canlı bakın.' }], ipucu: null },
    vegaStock: vs,
    raf: yuvarla(raf),
    bekleyen: yuvarla(bek),
    fark: yuvarla(vs - raf - bek),
    depolar: depolarOzet,
    asilRaflar: db
      .all('SELECT depo, shelf, source FROM product_home WHERE product_id=? ORDER BY depo, shelf', pid)
      .map((h) => ({ ...h, depoAd: depoAdi(h.depo), qty: yuvarla(miktar(h.depo, pid, h.shelf)) })),
    rafAdresi: p && p.raf ? p.raf : '',
    sayim: sayimDurumlari(depo, pid).get(pid) || null,
    konumlar,
    hareketler,
    kabul,
  };
}

/**
 * "Vega'da var, terminalde neden yok?": kartın Vega'daki (canlı okunan) depo envanteri belge belge ve her girişin
 * terminaldeki durumu. Belgeye girmeyen stok ("belgesiz") terminalde Rafa Kaldır › ürün okutarak kaldırılır.
 */
async function stokTani(ara) {
  const cfg = config.load();
  const v = await veriKaynagi.stokTani(cfg, ara);
  // Sanal bekleme depoları da kullanılan depodur; yalnız terminalde ayrı depo olarak görünmez.
  const kullanilan = new Set([...depolar().map((d) => d.ind), ...(goruntu?.depolar || []).map((d) => Number(d.ind))]);
  const bek0 = bekleme.ayar();
  const yalnizSayim = sayimDepolari();
  const secili = new Set((cfg.kabul.izahat || []).map(String));
  const bas = cfg.kabul.baslangic || '';
  const blg = new Map(belgelerDagitimli().map((r) => [r.id, r]));
  const vegaDepoAd = new Map(v.depolar.map((d) => [Number(d.ind), d.ad]));
  const ad = (d) => vegaDepoAd.get(d) || depoAdi(d);
  const kartlar = v.kartlar.map((k) => {
    const p = urun(k.id);
    const rafta = db.all('SELECT depo, SUM(qty) AS q FROM location WHERE product_id=? AND qty>0 GROUP BY depo', k.id);
    const rafQ = new Map(rafta.map((r) => [r.depo, r.q]));
    const kartNeden = k.suzgec.length ? k.suzgec.join(', ') : !p ? "Program bu kartı Vega görüntüsünde bulamadı (Vega'yı yenileyin)" : k.pasif && !rafQ.size ? "Kart Vega'da pasif: terminale yalnız bir rafta duruyorsa gider, okutulunca \"pasif\" uyarısı çıkar" : null;
    const girisler = k.girisler.map((g) => {
      const anahtar = DEPO_BELGE_TIP.has(g.tip) ? `D${g.tip}` : String(g.tip);
      const sonuc = (durum, neden) => ({ ...g, depoAd: ad(g.depo), anahtar, durum, neden });
      if (kartNeden) return sonuc('yok', kartNeden);
      if (g.acilis) return sonuc('bilgi', 'Yıl devri açılış fişi: eski yıldan gelen stok, yeni mal değil');
      if (!kullanilan.has(g.depo)) return sonuc('yok', 'Depo kullanılan depolar arasında değil (Ayarlar › Vega)');
      const fiz = bekleme.fiziksel(g.depo, bek0);
      if (yalnizSayim.has(fiz)) return sonuc('yok', `${ad(fiz)} yalnız sayım deposu: mal kabul işi üretmez (Ayarlar › Vega › Yalnız sayım yapılan depolar)`);
      if (g.tip === 93) return sonuc('bilgi', 'Sayım fişi: sayılan mal zaten rafta sayılmıştır');
      if (!secili.has(anahtar)) return sonuc('yok', `Belge türü seçili değil (Ayarlar › Mal kabul: ${anahtar})`);
      if (bas && g.gun && g.gun < bas) return sonuc('yok', `Mal kabul başlangıç tarihinden (${bas}) eski`);
      if (g.iade) return sonuc('yok', 'İade satırı');
      if (g.iptal) return sonuc('yok', 'Belge iptal');
      const r = blg.get(`${anahtar}-${g.belgeInd}-${g.depo}`);
      if (!r) {
        const ham = bek0 && goruntu?.receipts.find((x) => x.id === `${anahtar}-${g.belgeInd}-${g.depo}`);
        if (ham && bekleme.grupIci(ham, bek0)) return sonuc('bilgi', 'Bekleme deposundan geçiş: mal yer değiştirmedi, fatura belgesinden rafa kalkar');
        if (ham) return sonuc('bilgi', 'Bekleme deposundan başka depoya giden malla mahsup edildi: rafa kaldırılacak miktar kalmadı');
        const okuma = goruntu?.at ? ` (son Vega okuması ${new Date(goruntu.at).toLocaleString('tr-TR')})` : '';
        return sonuc('yok', `Programdaki Vega görüntüsünde yok${okuma}: Vega'yı yenileyin; yenilendiyse bildirin`);
      }
      if (r.elleKapali) return sonuc('tamam', 'Belge yönetici programında elle kapatıldı');
      const l = r.lines.find((x) => x.productId === k.id);
      if (!l) return sonuc('yok', 'Belgede bu kalem yok');
      if (l.shelved >= l.accepted - EPS) return sonuc('tamam', `Rafa kaldırıldı (${yuvarla(l.shelved)}/${yuvarla(l.accepted)})`);
      return sonuc('terminalde', `Terminalde açık: ${r.docNo}, ${yuvarla(l.accepted - l.shelved)} rafa kaldırılacak`);
    });
    const stokGrup = bekleme.birlestir(k.stok, bek0);
    const depoSet = new Set([...Object.keys(stokGrup).map(Number), ...rafQ.keys()]);
    const depoOzet = [...depoSet].sort((a, b) => a - b).map((d) => {
      const vs = Number(stokGrup[String(d)] || 0);
      const raf = Number(rafQ.get(d) || 0);
      const bek = kullanilan.has(d) ? bekleyenKabul(d).get(k.id) || 0 : 0;
      return { depo: d, depoAd: ad(d), kullaniliyor: kullanilan.has(d), vegaStock: yuvarla(vs), raf: yuvarla(raf), bekleyen: yuvarla(bek), belgesiz: yuvarla(vs - raf - bek) };
    });
    return { id: k.id, kod: k.kod, ad: k.ad, kartNeden, depolar: depoOzet, girisler, cikislar: k.cikislar.map((c) => ({ ...c, depoAd: ad(c.depo) })) };
  });
  return { ara: String(ara || '').trim(), baslangic: bas, kartlar };
}

// Raf listesi (Ortaş'ta 70 bin raf) yalnız raf, raf stoku ya da raf adresi değişince yeniden kurulur.
const rafListeOnbellek = new Map();
// Raflar ekranı kapalıyken liste (15 MB) bellekte tutulmaz.
const rafListeKullanildi = bostaBirak(3 * 60 * 1000, () => rafListeOnbellek.clear());
function raflar(depo = null) {
  rafListeKullanildi();
  ozelRaflar();
  const anahtar = `${db.acilis()}|${db.tabloSayaci('l')}|${db.tabloSayaci('h')}|${db.tabloSayaci('s')}|${goruntu ? goruntu.at : 0}`;
  const e = rafListeOnbellek.get(depo);
  if (e && e.anahtar === anahtar && e.ozel === ozelKaynak) return e.liste;
  const liste = raflarKur(depo);
  rafListeOnbellek.set(depo, { anahtar, ozel: ozelKaynak, liste, json: null, etag: null });
  return liste;
}

/** Raf listesinin hazır JSON metni ve ETag'i: liste değişmediyse yönetim ekranına 304 döner, 15 MB yeniden gönderilmez. */
function raflarJson(depo = null) {
  raflar(depo);
  const e = rafListeOnbellek.get(depo);
  if (!e.json) {
    e.json = JSON.stringify(e.liste);
    e.etag = `"${ozet(e.json)}"`;
  }
  return e;
}

function raflarKur(depo) {
  const ozet = new Map(
    db.all('SELECT depo, shelf, COUNT(*) AS n, SUM(qty) AS q, MAX(updated_at) AS u FROM location WHERE qty>0 GROUP BY depo, shelf').map((r) => [`${r.depo}|${r.shelf}`, r]),
  );
  // Zimmetli ürün sayısı ve bunlardan rafta hiç olmayanlar (sayılmayı bekleyen).
  const zim = new Map(
    db
      .all(
        `SELECT h.depo, h.shelf, COUNT(*) AS n, SUM(CASE WHEN l.qty IS NULL OR l.qty<=0 THEN 1 ELSE 0 END) AS bos
         FROM product_home h LEFT JOIN location l ON l.depo=h.depo AND l.product_id=h.product_id AND l.shelf=h.shelf
         GROUP BY h.depo, h.shelf`,
      )
      .map((r) => [`${r.depo}|${r.shelf}`, r]),
  );
  const rows = depo === null ? db.all('SELECT * FROM shelf ORDER BY depo, code') : db.all('SELECT * FROM shelf WHERE depo=? ORDER BY code', depo);
  return rows.map((s) => {
    const o = ozet.get(`${s.depo}|${s.code}`);
    const z = zim.get(`${s.depo}|${s.code}`);
    return { ...s, ozel: ozelRafMi(s.code), depoAd: depoAdi(s.depo), cesit: o ? o.n : 0, miktar: o ? yuvarla(o.q) : 0, sonHareket: o ? o.u : null, zimmet: z ? z.n : 0, bekleyen: z ? z.bos : 0 };
  });
}

function rafDetay(depo, code) {
  const c = rafKodu(code);
  const s = db.get('SELECT * FROM shelf WHERE depo=? AND code=?', depo, c);
  // Raftakiler + rafa zimmetli olup rafta olmayanlar (qty 0, sayılmayı bekliyor).
  const zim = new Map(db.all('SELECT product_id, source FROM product_home WHERE depo=? AND shelf=?', depo, c).map((z) => [z.product_id, z.source]));
  const satir = (pid, qty, updated_at) => {
    const p = urun(pid);
    return { productId: pid, code: p ? p.code : '?', name: p ? p.name : "Vega'da bulunamayan kart", unit: p ? p.unit : '', qty, updated_at, zimmet: zim.get(pid) || null };
  };
  const icerik = db.all('SELECT product_id, qty, updated_at FROM location WHERE depo=? AND shelf=? AND qty>0', depo, c).map((l) => satir(l.product_id, l.qty, l.updated_at));
  const rafta = new Set(icerik.map((x) => x.productId));
  for (const pid of zim.keys()) if (!rafta.has(pid)) icerik.push(satir(pid, 0, null));
  icerik.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const hareketler = db.all('SELECT * FROM movement WHERE depo=? AND shelf=? ORDER BY ts DESC, id DESC LIMIT 100', depo, c);
  return { raf: s ? { ...s, depoAd: depoAdi(s.depo) } : null, depo, depoAd: depoAdi(depo), icerik, hareketler: hareketler.map((h) => ({ ...h, ...urunAdi(h.product_id) })) };
}

function urunAdi(id) {
  const p = urun(id);
  return { urunKod: p ? p.code : String(id), urunAd: p ? p.name : '' };
}

// ---- Sayım -------------------------------------------------------------------------------------

// ---- Canlı sayım: Vega farkının dondurulması ----------------------------------------------------
// Ortaş sayımı satış durmadan yapıyor. Onay anındaki Vega stoğuyla hesaplanan fark, sayım ile onay arasındaki satışı da
// içerirdi (satılan 3 adet raf kaydında kalır → +3 sayım giriş fişi). Bu yüzden ürün başına fark sayım gönderildikten sonraki
// ilk Vega okumasında hesaplanıp saklanır ve onayda o yazılır.
//
//   q = raf toplamı + rafa bekleyen − Vega stoku (o okumadaki tutarlı durum); bekleyenin ne kadarının sayıldığı: sayimFarki
// Rafa kaldırma (bekleyen↔raf) ve mal kabul (Vega↔bekleyen) q'yu değiştirmez. Değiştiren: raf kaydına işlemeyen Vega hareketi
// (raftan alınmadan kesilen satış) ve Vega'ya işlemeyen raf hareketi. Ürünün son sayıldığı andan sonraki bu hareketler q'dan
// geri alınır (düzeltme): fark = q + (sonraki Vega hareketi − sonraki raf hareketi). Vega'da saat yok; an → envanter IND'i
// eşlemesi her Vega okumasında kaydedilen filigranla yapılır (vega_filigran).
// Ürün birden çok rafta farklı saatlerde sayıldıysa arada olan böyle bir hareketin hangi raftan olduğu bilinemez: "belirsiz",
// yönetici bakar (yeniden saydırır ya da bilerek yazar).

/**
 * Sayım farkı. Rafa bekleyen kayıt, mal Rafa Kaldır'dan geçmeden rafa konmuş ya da satılmışsa kapanmaz; olduğu gibi eklenirse
 * sayılan = Vega iken sahte fazla çıkar (İsmail 2026-12-24: 16 = 16, fark +31). Bu yüzden bekleyenin yalnız Vega stokunun raftakini
 * aşan kısmı hesaba girer (`sayilan`; bekleyenAyir ile aynı kural): bekleyen eksiği kapatabilir, tek başına fazla üretemez.
 * Bekleyenin bir kısmı girip bir kısmı girmediyse kaydın bütünü doğru değildir, kapattığı fark gerçek olabilir: `supheli`, elle bakılır.
 * `duzeltme`: sayımdan sonraki hareketlerin düzeltmesi (dondurmada), yoksa 0.
 */
function sayimFarki({ raf, sevk = 0, bekleyen = 0, vega, duzeltme = 0 }) {
  const rafFarki = yuvarla(raf + sevk - vega + duzeltme);
  const sayilan = yuvarla(Math.min(Math.max(0, bekleyen), Math.max(0, -rafFarki)));
  return { sayilan, fark: yuvarla(rafFarki + sayilan), supheli: sayilan > EPS && bekleyen - sayilan > EPS };
}

const FILIGRAN_ESKI_MS = 10 * 60 * 1000;
const NOTR_RAF = new Set(['PUTAWAY', 'PUTAWAY_GERI', 'COUNT']);

/**
 * 3.8.0'dan eski sürüm yeni yıla geçmişse o yılın kayıtlarını yıl eklenmemiş numarayla yazmıştır; yeni numaraya çevrilir, yoksa eski
 * yılın aynı numaralı kaydıyla karışır. Filigranda yıl geçişi, numaranın başa dönmesinden (yarıdan aza düşmesinden) anlaşılır.
 */
function yilGecisi(g) {
  if (db.get('SELECT 1 FROM vega_filigran WHERE ind >= 1e10 LIMIT 1')) return;
  const tepe = db.get('SELECT at, ind FROM vega_filigran ORDER BY ind DESC LIMIT 1');
  const ek = siraNo(g.yil, 0);
  const fd = `F${String(g.firma).padStart(4, '0')}D${String(g.donem).padStart(4, '0')}`;
  db.tx(() => {
    if (tepe) db.run('UPDATE vega_filigran SET ind = ind + ? WHERE at > ? AND ind * 2 < ?', ek, tepe.at, tepe.ind);
    db.run('UPDATE transfer SET vega_ind = vega_ind + ? WHERE firma_donem = ? AND vega_ind < 1e10', ek, fd);
  });
}

function filigranKaydet(g) {
  if (!g || !Number(g.filigran) || !Number(g.filigranAt)) return;
  if (siraCoz(g.filigran).yil) yilGecisi(g);
  db.run('INSERT OR REPLACE INTO vega_filigran(at, ind) VALUES(?,?)', Number(g.filigranAt), Number(g.filigran));
  if (Math.random() < 0.01) db.run('DELETE FROM vega_filigran WHERE at < ?', now() - 120 * 86400000);
}

/** `t` anında Vega envanterinde hangi kayda kadar vardı: o andan önceki son okumanın filigranı (çok eskiyse null). */
function filigranAni(t) {
  const r = db.get('SELECT at, ind FROM vega_filigran WHERE at <= ? ORDER BY at DESC LIMIT 1', t);
  if (!r || t - r.at > FILIGRAN_ESKI_MS) return null;
  return r;
}

/** `t` anının iki yanındaki Vega okumaları (ne kadar uzakta olursa olsun): { once, sonra }; yoksa null. */
function filigranYani(t) {
  return {
    once: db.get('SELECT at, ind FROM vega_filigran WHERE at <= ? ORDER BY at DESC LIMIT 1', t) || null,
    sonra: db.get('SELECT at, ind FROM vega_filigran WHERE at >= ? ORDER BY at LIMIT 1', t) || null,
  };
}

/** Vega kaydının programca ilk görüldüğü an (en geç bu anda Vega'daydı). */
const hareketAni = (ind) => db.get('SELECT MIN(at) AS at FROM vega_filigran WHERE ind >= ?', ind)?.at ?? null;

/** Mal kabul olarak rafa bekleyene giren Vega belge türleri (artı satırları q'yu değiştirmez). */
function notrVegaTurleri() {
  const t = new Set();
  for (const x of config.load().kabul?.izahat || ['20', '26']) {
    const k = String(x);
    if (/^\d+$/.test(k)) t.add(Number(k));
    else if (k === 'D37') t.add(37);
  }
  return t;
}

function rafHareketToplam(depo, pid, alt, ust) {
  const r = db.get(
    `SELECT SUM(delta) AS q FROM movement WHERE depo=? AND product_id=? AND fiili_ts > ? AND fiili_ts <= ?
       AND kind NOT IN (${[...NOTR_RAF].map((k) => `'${k}'`).join(',')})`,
    depo,
    String(pid),
    alt,
    ust,
  );
  return yuvarla(r?.q || 0);
}

/** Ürünün sayılmayan raflarında sayım anında (`son`) duran kayıt: şimdiki miktardan sonraki hareketler geri alınır. */
function sayilmayanKayit(depo, pid, sayilan, son, zamanli) {
  const m = new Map(db.all('SELECT shelf, qty FROM location WHERE depo=? AND product_id=? AND qty>0', depo, pid).map((r) => [r.shelf, r.qty]));
  for (const r of db.all(
    `SELECT shelf, SUM(delta) AS q FROM movement WHERE depo=? AND product_id=? AND fiili_ts > ? AND kind ${zamanli ? "<>'COUNT'" : "IN ('PUTAWAY','PUTAWAY_GERI')"} GROUP BY shelf`, depo, pid, son)) {
    m.set(r.shelf, (m.get(r.shelf) || 0) - r.q);
  }
  let t = 0;
  for (const [raf, q] of m) if (raf && !sayilan.has(raf) && !ozelRafMi(raf)) t += Math.max(0, q);
  return yuvarla(t);
}

/** Bu sayımda sayılmış raflar (boş sayılanlar dahil). */
const sayimRaflari = (sid) => new Set(db.all('SELECT shelf FROM count_line WHERE session_id=? UNION SELECT shelf FROM count_shelf WHERE session_id=?', sid, sid).map((r) => r.shelf));

let dondurmaZaman = null;
/** Sayım gönderildi: Vega kısa süre sonra okunsun, fark dondurulsun (zamanlayıcıyı beklemeden). */
function sayimDondurmaIste() {
  if (dondurmaZaman) return;
  dondurmaZaman = setTimeout(() => {
    dondurmaZaman = null;
    vegaYenile('sayım').catch(() => {});
  }, 1500);
  dondurmaZaman.unref?.();
}

let donduruluyor = null;
/**
 * Bekleyen (BEKLIYOR) sayım ürünlerinin farkını dondurur. Yalnız gönderimden sonra okunmuş Vega görüntüsüyle çalışır.
 * Vega hareketleri okunamazsa satırlar beklemede kalır, sonraki okumada yeniden denenir.
 */
async function sayimDondur() {
  if (donduruluyor) return donduruluyor;
  donduruluyor = sayimDondurAsil().finally(() => {
    donduruluyor = null;
  });
  return donduruluyor;
}

async function sayimDondurAsil() {
  if (!goruntu || !Number(goruntu.filigran) || !Number(goruntu.filigranAt)) return 0;
  const ust = Number(goruntu.filigran);
  const ustAt = Number(goruntu.filigranAt);
  const satirlar = db.all("SELECT * FROM count_urun WHERE durum='BEKLIYOR' AND gonderim_at <= ?", ustAt);
  if (!satirlar.length) {
    // Okuma gönderimden önce başlamıştı: bir okuma daha.
    if (db.get("SELECT 1 FROM count_urun WHERE durum='BEKLIYOR' LIMIT 1")) sayimDondurmaIste();
    return 0;
  }
  const oturumlar = new Map();
  for (const r of satirlar) {
    if (!oturumlar.has(r.session_id)) oturumlar.set(r.session_id, []);
    oturumlar.get(r.session_id).push(r);
  }
  const notr = notrVegaTurleri();
  let n = 0;
  for (const [sid, liste] of oturumlar) {
    const s = db.get('SELECT * FROM count_session WHERE id=?', sid);
    if (!s || s.status === 'CANCELLED' || s.status === 'APPROVED') {
      db.run("UPDATE count_urun SET durum='ATLANDI' WHERE session_id=? AND durum='BEKLIYOR'", sid);
      continue;
    }
    const depo = s.depo;
    // Rafsız sayımda olması gereken stok, terminallerin saydığı toplamdır; raf, bekleyen ve raf hareketi işe karışmaz.
    const rafsiz = s.kind === 'RAFSIZ';
    // q, Vega okumasıyla aynı anda (await öncesi) hesaplanır: raf, bekleyen ve Vega aynı durumu göstersin.
    const qAt = now();
    const bek = rafsiz ? new Map() : bekleyenKabul(depo);
    // Sevk bekleyen: siparişe toplanmış, raftan düşmüş, Vega'da henüz faturası/çıkış fişi kesilmemiş mal (bkz. siparis.sevkBekleyen).
    const sevk = rafsiz ? new Map() : require('./siparis').sevkBekleyen(depo);
    const sayilanRaf = rafsiz ? null : sayimRaflari(sid);
    const hesap = [];
    for (const r of liste) {
      if (!urun(r.product_id) || !/^\d+$/.test(r.product_id)) {
        db.run("UPDATE count_urun SET durum='YOK', dondu_at=? WHERE session_id=? AND product_id=?", qAt, sid, r.product_id);
        continue;
      }
      const raf = rafsiz
        ? Number(db.get('SELECT SUM(counted) AS q FROM count_line WHERE session_id=? AND product_id=?', sid, r.product_id)?.q || 0)
        : Number(db.get('SELECT SUM(qty) AS q FROM location WHERE depo=? AND product_id=? AND qty>0', depo, r.product_id)?.q || 0);
      const vs = vegaStok(r.product_id, depo);
      const b = bek.get(r.product_id) || 0;
      const sv = sevk.get(r.product_id) || 0;
      const zamanli = Boolean(r.zamanli);
      // Sayım anından önceki son okuma ne kadar eski olursa olsun kullanılır: o okuma ile sonraki okuma arasındaki hareket "belirsiz"dir.
      // Ürünün o arada hareketi yoksa fark kesindir (Vega'nın kısa süre okunamaması ürünü "elle bak" yapmaz).
      const yan = filigranYani(r.son_ts);
      const wSon = yan.once;
      const wIlk = zamanli && wSon ? filigranYani(r.ilk_ts).once || wSon : wSon;
      const boslukUst = wSon && r.son_ts - wSon.at > FILIGRAN_ESKI_MS ? yan.sonra?.ind ?? ust : null;
      const sayilmayan = rafsiz ? 0 : sayilmayanKayit(depo, r.product_id, sayilanRaf, r.son_ts, Boolean(wSon));
      hesap.push({ r, raf, sayilmayan, vs, b, sv, zamanli, wIlk, wSon, boslukUst, imza: `${r.ilk_ts}|${r.son_ts}|${r.gonderim_at}` });
    }
    const altlar = hesap.map((x) => (x.wIlk || x.wSon)?.ind).filter((x) => Number.isFinite(x));
    let vegaSatir = [];
    if (altlar.length) {
      vegaSatir = await veriKaynagi.sayimHareketleri(config.load(), {
        depo: bekleme.grupDepolari(depo),
        stoknolar: [...new Set(hesap.filter((x) => x.wSon).map((x) => x.r.product_id))],
        altInd: Math.min(...altlar),
        ustInd: ust,
      });
    }
    const vegaUrun = new Map();
    for (const v of vegaSatir) {
      if (!vegaUrun.has(v.stokno)) vegaUrun.set(v.stokno, []);
      vegaUrun.get(v.stokno).push(v);
    }
    db.tx(() => {
      for (const x of hesap) {
        // Await sırasında aynı ürün yeniden gönderildiyse bu hesap eskidir; satır beklemede kalır.
        const guncel = db.get('SELECT ilk_ts, son_ts, gonderim_at, durum FROM count_urun WHERE session_id=? AND product_id=?', sid, x.r.product_id);
        if (!guncel || guncel.durum !== 'BEKLIYOR' || `${guncel.ilk_ts}|${guncel.son_ts}|${guncel.gonderim_at}` !== x.imza) continue;
        const pid = x.r.product_id;
        const tur = { arada: {}, sonra: {} };
        let vegaArada = 0;
        let vegaSonra = 0;
        // Sayımdan önce mi sonra mı olduğu kesin bilinmeyen hareketler (canlifark.js).
        const belirsizler = [];
        const gec = [];
        for (const v of vegaUrun.get(pid) || []) {
          // Raflı sayımda mal kabul girişi "rafa bekleyen" olarak hedefe de girdiğinden fark doğurmaz; rafsız sayımda hedef yalnız
          // sayılandır, sayımdan sonra gelen mal da Vega'dan düşülür.
          if (!rafsiz && v.miktar > 0 && notr.has(v.tip)) continue;
          // Sayım fişi (93/94) mal hareketi değil, Vega'yı sayılana çeken düzeltmedir. Hareket sayılırsa düzeltmeden sonra gelen rafla
          // (çevrimdışı terminal) aynı fark ikinci kez doğar.
          if (v.tip === 93 || v.tip === 94) continue;
          if (x.wSon && v.ind > x.wSon.ind && !(x.boslukUst !== null && v.ind <= x.boslukUst)) {
            vegaSonra += v.miktar;
            tur.sonra[v.tip] = yuvarla((tur.sonra[v.tip] || 0) + v.miktar);
            if (Math.abs(v.miktar) > EPS && (hareketAni(v.ind) ?? Infinity) - x.r.son_ts <= canlifark.GECIKME_MS) gec.push(-v.miktar);
          } else if (x.wIlk && x.wSon && v.ind > x.wIlk.ind) {
            vegaArada += v.miktar;
            tur.arada[v.tip] = yuvarla((tur.arada[v.tip] || 0) + v.miktar);
            belirsizler.push(v.miktar);
          }
        }
        const rafSonra = rafsiz ? 0 : rafHareketToplam(depo, pid, x.r.son_ts, qAt);
        const rafArada = !rafsiz && x.zamanli && x.r.ilk_ts < x.r.son_ts ? rafHareketToplam(depo, pid, x.r.ilk_ts, x.r.son_ts) : 0;
        // Sayımdan önce hiç Vega okuması yoksa düzeltme yapılamaz; yönetici bakar.
        const olagan = x.wSon ? yuvarla(vegaSonra - rafSonra) : 0;
        // Raf kaydına da işlenmiş hareketin yeri ve saati bellidir: yalnız Vega'da fazla kalan kısmı belirsizdir.
        const adaylar = rafArada ? [yuvarla(vegaArada - rafArada)] : belirsizler;
        const gecAdaylar = rafSonra ? [] : gec;
        // Fark Vega'ya göredir: sayılmayan raftaki kayıt ve rafa bekleyen var sayılmaz.
        const net = yuvarla(x.raf + x.sv - x.sayilmayan - x.vs + olagan);
        const k = x.wSon ? canlifark.karar(net, { belirsiz: adaylar, gec: gecAdaylar }) : { ek: 0, aciklandi: false, aralik: null };
        const duzeltme = yuvarla(olagan + k.ek);
        const belirsiz = !x.wSon ? (x.zamanli ? null : 0) : k.aralik ? yuvarla(adaylar.reduce((t, m) => t + m, 0)) : 0;
        const f = sayimFarki({ raf: x.raf, sevk: x.sv, bekleyen: x.b, vega: x.vs, duzeltme });
        const detay = {
          raf: yuvarla(x.raf), sayilmayan: x.sayilmayan, bekleyen: yuvarla(x.b), bekleyenSayilan: f.sayilan, supheli: f.supheli, sevk: yuvarla(x.sv), vega: yuvarla(x.vs), qAt, filigran: ust,
          vegaSonra: yuvarla(vegaSonra), rafSonra, vegaArada: yuvarla(vegaArada), rafArada, tur,
          ...(k.ek ? { ek: k.ek } : {}),
          ...(k.aciklandi ? { aciklandi: true } : {}),
          ...(k.aralik ? { aralik: k.aralik } : {}),
          // Birleştir: ürün başka sayımda da sayıldıysa karar bütün sayımlarla yeniden verilir (sayimbirlestir.js).
          ...(gecAdaylar.length ? { gec: gecAdaylar } : {}),
          ...(x.wSon ? {} : { neden: 'Sayım saatine ait Vega okuması yok (Vega o sırada okunamıyordu)' }),
        };
        db.run(
          "UPDATE count_urun SET durum='TAMAM', q=?, duzeltme=?, belirsiz=?, fark=?, detay=?, dondu_at=? WHERE session_id=? AND product_id=?",
          yuvarla(f.fark - duzeltme),
          duzeltme,
          belirsiz,
          f.fark,
          JSON.stringify(detay),
          now(),
          sid,
          pid,
        );
        n++;
      }
    });
  }
  if (n) degisti();
  return n;
}

/**
 * Ürünün Vega stoku sayım fişiyle değişti (stoğu düzelt, onay, geri alma): aynı üründe duran öteki açık sayımların farkı yeniden
 * dondurulur. Yoksa eski farkları kapanmış farkı bir daha yazardı (iki sayımda da duran üründe Vega 79 yerine 69 oluyordu).
 * Dondurma sayım anına göre hesapladığından yeniden dondurmak sayımdan sonraki satışı farka katmaz.
 * `sonra`: yalnız bu andan sonra dondurulmuş olanlar (geri almada: fiş varken dondurulanlar).
 * Bekleyenlerin gönderim anı da ilerler: fişten önce okunmuş Vega ile dondurulmasınlar.
 */
function sayimFarkiTazele(depo, urunler, { haric = [], sonra = 0 } = {}) {
  const atla = new Set(haric.map(String));
  const t = now();
  let n = 0;
  const acik = db.all("SELECT id FROM count_session WHERE depo=? AND status IN ('OPEN','CLOSED')", depo).map((r) => r.id).filter((sid) => !atla.has(String(sid)));
  const pidler = JSON.stringify([...new Set(urunler.map(String))]);
  db.tx(() => {
    for (const sid of acik) {
      n += Number(db.run(
        `UPDATE count_urun SET durum='BEKLIYOR', gonderim_at=? WHERE session_id=? AND product_id IN (SELECT value FROM json_each(?))
           AND (durum='BEKLIYOR' OR (durum='TAMAM' AND COALESCE(dondu_at,0) >= ?))`,
        t, sid, pidler, sonra,
      ).changes);
    }
  });
  if (n) sayimDondurmaIste();
  return n;
}

const fisUrunleri = (sonuc) => (sonuc?.lines || []).map((l) => String(l.stokno));

function sayimNo() {
  const son = Number(db.meta('sayimNo', 0)) + 1;
  db.set('sayimNo', son);
  return 'SAY-' + String(son).padStart(4, '0');
}

/** Yeniden sayımın doğrudan kaynak sayımları (kimlik). Birleştir'den açılanın birden çok kaynağı olur; elle açılmış sayımda boş. */
function sayimKaynaklari(id) {
  const ilk = db.get('SELECT kaynak FROM count_session WHERE id=?', String(id ?? ''))?.kaynak;
  if (!ilk) return [];
  return [...new Set([ilk, ...db.all('SELECT kaynak FROM count_kaynak WHERE session_id=? ORDER BY rowid', id).map((r) => r.kaynak)])];
}

/** Verilen sayımlarda ürünlerin sayıldığı raflar: Map(ürün → Set(raf)). Sayım başına tek sorgu (ürün başına sorgu bütün sayımı tarar). */
function sayildigiRaflar(ids) {
  const out = new Map();
  for (const id of ids) {
    for (const r of db.all('SELECT product_id, shelf FROM count_line WHERE session_id=?', id)) {
      if (!out.has(r.product_id)) out.set(r.product_id, new Set());
      out.get(r.product_id).add(r.shelf);
    }
  }
  return out;
}

/** Kaynak zinciri: yeniden sayım → asıl sayım(lar) … (Set, sayımın kendisi hariç). */
function sayimAtalari(id) {
  const out = new Set();
  const sira = id ? sayimKaynaklari(id) : [];
  while (sira.length) {
    const k = sira.shift();
    if (out.has(k) || k === id) continue;
    out.add(k);
    sira.push(...sayimKaynaklari(k));
  }
  return out;
}

/**
 * Yeniden sayım (Said, 2026-12-21): biten (ya da süren) bir sayımdan seçilen ürünler yeni bir ürün bazlı sayım olarak terminale verilir
 * ("iş emri"); komple sayımı geri çevirmek gerekmez. Kaynak sayıma dokunulmaz.
 *  - Raflı/genel kaynak: yeni sayım RAF türündedir; kapsamı, ürünlerin kaynak sayımda sayıldığı raflar (sıfır sayılan raf dahil) ile
 *    şimdi stoklu olduğu raflar ve bu depodaki öteki raf adresleridir (bkz. adresBulucu); sayıldığı ya da stoklu raf bulunamazsa daha eski kaynak sayımlardaki rafı, o da yoksa raf adresi. Hiç rafı olmayan ürün
 *    de aynı sayıma girer, bulunduğu raf okutularak sayılır (bkz. sayimEmriYaz).
 *  - Rafsız kaynak: yeni sayım RAFSIZ türündedir (raf yok), yalnız seçilen ürünler sayılır.
 * `kaynakId` dizi olabilir (Birleştir, İsmail 2026-12-25): seçilen ürünlerin sayıldığı bütün raflar tek yeni sayımda toplanır. Sayımlar aynı
 * depoda ve aynı türde olmalıdır (sayimbirlestir.js denetler).
 * Dönen: { id, no, urun, raf, rafsiz, rafiYok } (bkz. sayimEmriYaz).
 */
function yenidenSayimAc(kaynakId, { urunler, title, blind, note, personel } = {}) {
  const hata = (m, status = 400) => Object.assign(new Error(m), { status });
  const kaynaklar = [...new Set((Array.isArray(kaynakId) ? kaynakId : [kaynakId]).map((x) => String(x || '')))].map((x) => db.get('SELECT * FROM count_session WHERE id=?', x));
  if (!kaynaklar.length || kaynaklar.some((x) => !x)) throw hata('Sayım bulunamadı', 404);
  if (kaynaklar.some((x) => x.status === 'CANCELLED')) throw hata('İptal edilmiş sayımdan yeniden sayım açılamaz');
  const k = kaynaklar[0];
  const ids = [...new Set((Array.isArray(urunler) ? urunler : []).map((x) => String(x ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw hata('Yeniden sayılacak ürün seçilmedi');
  if (ids.length > SAYIM_URUN_SINIR) throw hata(`Bir seferde en çok ${SAYIM_URUN_SINIR} ürün yeniden sayılabilir`);
  const kisiler = sayimPersonelDogrula(k.depo, personel);
  const bilinmeyen = goruntu ? ids.filter((pid) => !urun(pid)) : [];
  if (bilinmeyen.length) throw hata(`Vega'da bulunamayan ürün: ${bilinmeyen.slice(0, 5).join(', ')}`);
  const rafsiz = k.kind === 'RAFSIZ';
  const urunRafi = new Map();
  if (!rafsiz) {
    const uygun = (raflar) => [...new Set(raflar || [])].filter((x) => x && !x.startsWith(RAFSIZ_ONEK) && !ozelRafMi(x) && rafVarMi(k.depo, x));
    const kaynakKimlik = kaynaklar.map((x) => x.id);
    // Ürünün verilen sayımlardaki rafları: sayıldığı raflar ve (sayım ürün bazlıysa) sayılması istenen raflar.
    const sayimRaflari = (idler) => {
      const m = sayildigiRaflar(idler);
      for (const id of idler) {
        for (const [pid, l] of Object.entries(sayimUrunRaflari(id) || {})) {
          if (!m.has(pid)) m.set(pid, new Set());
          for (const x of l.split(',')) m.get(pid).add(x);
        }
      }
      return m;
    };
    const kaynakRaf = sayimRaflari(kaynakKimlik);
    for (const pid of ids) {
      const r = uygun([...(kaynakRaf.get(pid) || []), ...db.all('SELECT shelf FROM location WHERE depo=? AND product_id=? AND qty>0', k.depo, pid).map((x) => x.shelf)]);
      if (r.length) urunRafi.set(pid, r);
    }
    // Kaynakta okutulmamış, rafında stok da görünmeyen ürün: rafı daha eski sayımda (kaynağın kaynağında 0 sayılmış) ya da raf
    // adresinde durur. Aranmadığında ürün sayıma hiç girmiyordu (İsmail 2026-12-31: 142 üründen 85'i gitti).
    let kalan = ids.filter((pid) => !urunRafi.has(pid));
    for (const ata of kalan.length ? [...new Set(kaynakKimlik.flatMap((x) => [...sayimAtalari(x)]))] : []) {
      if (!kalan.length) break;
      const m = sayimRaflari([ata]);
      for (const pid of kalan) {
        const r = uygun(m.get(pid));
        if (r.length) urunRafi.set(pid, r);
      }
      kalan = kalan.filter((pid) => !urunRafi.has(pid));
    }
    // Excel'den gelen adres kullanılmaz: liste her depoya kopyalanmıştı, ürün o depoda o rafta olmayabilir (rafı bilinmiyor sayılır).
    for (const pid of kalan) {
      const r = uygun(db.all("SELECT shelf FROM product_home WHERE depo=? AND product_id=? AND source<>'IMPORT'", k.depo, pid).map((x) => x.shelf));
      if (r.length) urunRafi.set(pid, r);
    }
    adresleriEkle(k.depo, urunRafi);
  }
  const baslik = kaynaklar.length > 1 ? 'Birleşik yeniden sayım' : `${k.no} yeniden sayım`;
  const r = sayimEmriYaz({ depoNo: k.depo, baslik: String(title || baslik).trim() || baslik, blind, note, urunler: ids, urunRafi, rafsiz, kisiler, kaynaklar });
  log.bilgi(`Yeniden sayım açıldı: ${emirMetni(r)} (${kaynaklar.map((x) => x.no).join(', ')})`);
  return r;
}

/**
 * Ürün bazlı sayımı yazar: seçilen bütün ürünler tek sayımdadır ve raf okutularak sayılır. Eskiden rafı bilinmeyenler yanında açılan
 * ikinci (rafsız) sayıma giriyordu: liste bölününce "ürünler eksik" görünüyor, o ürünler rafa da yazılmıyordu (İsmail, 2027-01-02).
 * Rafı bilinmeyen ürün (`urunRafi`da yok) bulunduğu raf okutularak sayılır; o raf ürünün rafı ve adresi olur. Böyle ürün varsa kapsam boş
 * kalır, yoksa terminal o rafı kabul etmezdi; ürün sınırı raftaki öteki mala zaten dokunmaz.
 * `rafsiz` istenmişse ya da depoda hiç raf tanımlı değilse raf okutulmaz.
 * Dönen: { id, no, urun, raf, rafsiz, rafiYok }: `raf` bilinen raf sayısı, `rafiYok` rafı bilinmeyen ürün sayısı.
 */
function sayimEmriYaz({ depoNo, baslik, blind, note = '', urunler, urunRafi, rafsiz = false, kisiler, kaynaklar = [] }) {
  const rafOkutulmaz = rafsiz || !db.all('SELECT code FROM shelf WHERE depo=?', depoNo).some((r) => !ozelRafMi(r.code));
  const rafiYok = rafOkutulmaz ? 0 : urunler.filter((pid) => !urunRafi.has(pid)).length;
  const raflar = rafOkutulmaz ? [] : [...new Set([...urunRafi.values()].flat())].map((x) => x.toLocaleUpperCase('tr-TR')).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  const r = db.tx(() => {
    const id = 'C' + crypto.randomBytes(5).toString('hex');
    const no = sayimNo();
    db.run(
      'INSERT INTO count_session(id, no, title, blind, kind, status, source, note, created_at, depo, scope, kaynak) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      id, no, baslik.slice(0, 60), blind === false ? 0 : 1, rafOkutulmaz ? 'RAFSIZ' : 'RAF', 'OPEN', 'ADMIN', String(note || '').slice(0, 300), now(), depoNo, rafiYok ? '' : raflar.join(','), kaynaklar[0]?.id || '',
    );
    sayimUrunYaz(id, urunler, rafOkutulmaz ? undefined : urunRafi);
    if (kaynaklar.length > 1) for (const ks of kaynaklar) db.run('INSERT OR IGNORE INTO count_kaynak(session_id, kaynak) VALUES(?,?)', id, ks.id);
    sayimPersonelYaz(id, kisiler);
    return { id, no, urun: urunler.length, raf: raflar.length, rafsiz: rafOkutulmaz, rafiYok };
  });
  degisti();
  return r;
}

const emirMetni = (r) => `${r.no}, ${r.urun} ürün${r.rafsiz ? ', raf okutulmaz' : `, ${r.raf} raf`}${r.rafiYok ? ` (${r.rafiYok} ürünün rafı bilinmiyor)` : ''}`;

/**
 * Aynı deponun birçok sayımı birlikte özetlenince (sayimbirlestir.js) depo bazındaki bilgiler bir kez okunur; yoksa her sayımda bütün
 * raf stoku ve belgeler yeniden taranır, ürün başına sorgu atılır (20 sayımda sunucu saniyelerce cevap veremiyordu, 2026-12-29).
 * `yalniz` (Set): yalnız bu ürünlerin satırları hesaplanır (stoğu düzeltirken seçilenler).
 */
function sayimOrtak(depo, rafsiz, yalniz = null) {
  const konum = new Map();
  if (!rafsiz) {
    for (const r of db.all('SELECT product_id, shelf, qty FROM location WHERE depo=? AND qty>0', depo)) {
      if (!konum.has(r.product_id)) konum.set(r.product_id, []);
      konum.get(r.product_id).push(r);
    }
  }
  const siparis = require('./siparis');
  return {
    depo,
    rafsiz,
    yalniz,
    raf: rafsiz ? new Map() : rafToplamlari(depo),
    bek: rafsiz ? new Map() : bekleyenKabul(depo),
    sevk: rafsiz ? new Map() : siparis.sevkBekleyen(depo),
    sonSevk: rafsiz ? new Map() : siparis.sonSevkler(depo),
    konum,
    birlesim: new Map(),
  };
}

/**
 * Sayım özeti, ürün başına, sayımın deposunda. Fark = sayılan − Vega (Ortaş, 2027-01-02): sayılmayan raflardaki kayıt ve rafa
 * kaldırılacak mal sayılmış gibi eklenmez, satır "kesin değil" kalır. Birleştir ekranıyla aynı kural (sayimeksik.js).
 * `hedef`: fiş yazılınca Vega'da olacak stok. `hedefHam` / `farkHam`: o ikisi düşülmeden (Birleştir kendisi düşer).
 *
 * `ortak` (sayimOrtak): Birleştir ekranı için kısa özet. Yalnız o ekranın okuduğu alanlar doludur (kapsam, ürün durumu, digerRaflar ve
 * satır adları yok). `dahilSayilmayan` ile yalnız bu sayımda kaydı olan (karar, yeniden sayım, dondurma) sayılmayan ürünler döner; kalanı
 * her sayımda aynıdır, bir kez `id` boş verilerek istenir (hiçbir şey sayılmamış sayım gibi).
 */
function sayimOzet(id, { dahilSayilmayan = false, ortak = null } = {}) {
  const s = ortak && !id ? { id: '', depo: ortak.depo, kind: ortak.rafsiz ? 'RAFSIZ' : 'RAF', status: 'OPEN', scope: '', kaynak: '' } : db.get('SELECT * FROM count_session WHERE id=?', id);
  if (!s) return null;
  const depo = s.depo;
  // Rafsız sayım: olması gereken stok = terminallerin saydığı toplam; raflar ve rafa bekleyen işe karışmaz.
  const rafsiz = s.kind === 'RAFSIZ';
  const satirlar = db.all('SELECT * FROM count_line WHERE session_id=? ORDER BY shelf, product_id', id);
  const raf = ortak ? ortak.raf : rafsiz ? new Map() : rafToplamlari(depo);
  const bek = ortak ? ortak.bek : rafsiz ? new Map() : bekleyenKabul(depo);
  const sevkB = ortak ? ortak.sevk : rafsiz ? new Map() : require('./siparis').sevkBekleyen(depo);
  const donuk = new Map(db.all('SELECT * FROM count_urun WHERE session_id=?', id).map((r) => [r.product_id, r]));
  const urunler = new Map();
  const yalniz = ortak ? ortak.yalniz : null;
  for (const l of satirlar) {
    if (yalniz && !yalniz.has(l.product_id)) continue;
    if (!urunler.has(l.product_id)) urunler.set(l.product_id, { productId: l.product_id, sayilan: 0, onceki: 0, raflar: [], hareketSonra: 0, hareketArada: 0 });
    const u = urunler.get(l.product_id);
    u.sayilan += l.counted;
    // Canlı sayımda "önceki" sayıldığı andaki raf kaydıdır (sonradan rafa konan/alınan, sayılana eklendi; bkz. rafiOkutulanaCek).
    u.onceki += l.server_before - (l.hareket_sonra || 0);
    u.hareketSonra += l.hareket_sonra || 0;
    u.hareketArada += l.hareket_arada || 0;
    // Rafsız sayımda "raflar" sayan terminallerdir (#TRM-01 → TRM-01).
    u.raflar.push(rafsiz ? l.shelf.slice(RAFSIZ_ONEK.length) : l.shelf);
  }
  const urunSinirOzet = sayimUrunleri(id);
  // Bu sayımdan açılan yeniden sayımlar (iptal edilmeyenler): ürün başına en son açılanı. Onayda o ürünler varsayılan seçilmez.
  // Boş `id` (ortak sayılmayanlar) sorulmaz: elle açılmış bütün sayımların kaynağı da boştur, hepsi eşleşirdi.
  const yeniden = new Map();
  for (const y of !id ? [] : db.all("SELECT id, no, status FROM count_session WHERE (kaynak=? OR id IN (SELECT session_id FROM count_kaynak WHERE kaynak=?)) AND status<>'CANCELLED' ORDER BY created_at, rowid", id, id)) {
    for (const r of db.all('SELECT product_id FROM count_product WHERE session_id=?', y.id)) yeniden.set(String(r.product_id), { id: y.id, no: y.no, status: y.status });
  }
  // Satır kararları (kabul / Vega düzeltildi); bkz. sayimUrunKabul, sayimUrunDuzelt.
  const kararlar = new Map(db.all('SELECT * FROM count_karar WHERE session_id=?', id).map((r) => [r.product_id, r]));
  if (dahilSayilmayan && goruntu) {
    const stokD = goruntu.stokDepo.get(depo) || new Map();
    const adaylar = ortak && id ? urunSinirOzet || new Set([...donuk.keys(), ...kararlar.keys(), ...yeniden.keys()]) : stokD.keys();
    for (const pid of adaylar) {
      if ((urunSinirOzet && !urunSinirOzet.has(String(pid))) || (yalniz && !yalniz.has(pid))) continue;
      if (!urunler.has(pid) && Math.abs(Number(stokD.get(pid) || 0)) > EPS) urunler.set(pid, { productId: pid, sayilan: 0, onceki: 0, raflar: [], sayilmadi: true });
    }
  }
  const sayilanRaflar = rafsiz ? new Set() : new Set([...satirlar.map((l) => l.shelf), ...db.all('SELECT shelf FROM count_shelf WHERE session_id=?', id).map((r) => r.shelf)]);
  // Sayılması gereken ama bu sayımda sayılmamış raflar: ürünün stoklu olduğu raflar + yeniden sayımda kaynak sayımda sayıldığı
  // raflar + sayım açılırken sayılması istenen raflar (raf adresleri dahil). Bu raflardaki kayıt farka girmez; raf kaldıkça
  // fark kesin değildir (İsmail, 2026-12-22).
  const kaynakSayimlar = sayimKaynaklari(id);
  const kaynakRaf = rafsiz ? new Map() : sayildigiRaflar(kaynakSayimlar);
  const istenenRaf = (!rafsiz && urunSinirOzet && sayimUrunRaflari(id)) || {};
  const kalanRaflari = (pid) => {
    if (rafsiz) return [];
    const konum = ortak ? ortak.konum.get(pid) || [] : db.all('SELECT shelf, qty FROM location WHERE depo=? AND product_id=? AND qty>0', depo, pid);
    const beklenen = new Map(konum.map((r) => [r.shelf, r.qty]));
    for (const r of [...(kaynakRaf.get(pid) || []), ...(istenenRaf[pid] || '').split(',')]) if (!beklenen.has(r)) beklenen.set(r, 0);
    return [...beklenen]
      .filter(([r]) => r && !sayilanRaflar.has(r) && !r.startsWith(RAFSIZ_ONEK) && !ozelRafMi(r))
      .map(([shelf, qty]) => ({ shelf, qty: yuvarla(qty) }))
      .sort((a, b) => trSira.compare(a.shelf, b.shelf));
  };
  // Birleşik düzeltmenin fişi binlerce ürünün ortak kaydıdır: ürün başına yeniden okunup çözülmez.
  const birlesimler = ortak ? ortak.birlesim : new Map();
  const birlesimBul = (bid) => {
    if (!birlesimler.has(bid)) {
      const b = db.get('SELECT id, no, belge FROM sayim_birlesim WHERE id=?', bid);
      birlesimler.set(bid, b ? { id: b.id, no: b.no, docs: (b.belge && JSON.parse(b.belge).docs) || [] } : null);
    }
    return birlesimler.get(bid);
  };
  // Onaylanmış / iptal sayım geçmiştir; rafların bugünkü hali onu "eksik" yapmaz.
  // Birlikte gösterimde onaylanmış sayım da sayılmayan raflarıyla değerlendirilir.
  const surecte = ['OPEN', 'CLOSED'].includes(s.status) || (Boolean(ortak) && s.status === 'APPROVED');
  const eksikBak = !rafsiz && !ortak && s.status !== 'APPROVED';
  let enEskiSon = Infinity;
  if (eksikBak) for (const d of donuk.values()) if (d.son_ts) enEskiSon = Math.min(enEskiSon, d.son_ts);
  const kaldirmalar = eksikBak ? rafaKaldirmalar(depo, enEskiSon) : new Map();
  // Bu sayımda sayılmayan raf başka sayımda (onaylanmış dahil) sayılmış olabilir (parça parça sayım): Map(ürün|raf → son sayımı).
  // Yeniden sayımın kaynağı sayılmaz: o raf zaten yeniden sayılsın diye açılmıştır.
  const baska = new Map();
  // Bu sayımda sayılan raf sonra başka sayımda yeniden sayıldıysa raf kaydı ve fark son sayıma göredir; ekranda nedeni yazar.
  const sonraSayilan = new Map();
  if (eksikBak && surecte) {
    const atalar = sayimAtalari(id);
    const benim = new Map(satirlar.map((l) => [`${l.product_id}|${l.shelf}`, l]));
    for (const r of db.all(
      "SELECT l.product_id AS pid, l.shelf, l.counted, COALESCE(NULLIF(l.ref_ts,0), l.submitted_at) AS an, l.session_id AS sid, x.no, x.status FROM count_line l JOIN count_session x ON x.id=l.session_id WHERE x.depo=? AND x.donem=? AND x.status<>'CANCELLED' AND x.kind<>'RAFSIZ' AND l.session_id<>? ORDER BY an", depo, s.donem, id)) {
      if (!urunler.has(r.pid)) continue;
      const k = `${r.pid}|${r.shelf}`;
      const b = benim.get(k);
      if (b) {
        if (r.an > (b.ref_ts || b.submitted_at) && Math.abs(r.counted - b.counted) > EPS) sonraSayilan.set(r.pid, [...(sonraSayilan.get(r.pid) || []).filter((y) => y.shelf !== r.shelf), { shelf: r.shelf, no: r.no, adet: yuvarla(r.counted) }]);
      } else if (r.counted > 0 && !atalar.has(r.sid)) baska.set(k, { no: r.no, onayli: r.status === 'APPROVED' });
    }
  }
  const liste = [...urunler.values()].map((u) => {
    const p = urun(u.productId);
    const kalan = surecte || eksikBak ? kalanRaflari(u.productId) : [];
    const sayilmayanRaflar = !surecte ? [] : kalan.map((r) => {
      const s2 = r.qty > EPS && baska.get(`${u.productId}|${r.shelf}`);
      return s2 ? { ...r, sayim: s2.no, sayimOnayli: s2.onayli } : r;
    });
    const rafToplam = raf.get(u.productId)?.q || 0;
    const b = bek.get(u.productId) || 0;
    const sv = sevkB.get(u.productId) || 0;
    const vs = vegaStok(u.productId, depo);
    // Rafsız: sayılmayan (Vega'da stoklu, hiçbir terminal okutmadı) ürün seçilirse 0 sayılır.
    // Sevk bekleyen (siparişe toplanmış, Vega'da henüz sevk edilmemiş) Vega stokunda durur; hedefe eklenmezse sayım onu eksik sanıp
    // Vega'dan çıkarır, fatura kesilince mal ikinci kez düşer.
    const simdi = sayimFarki({ raf: rafsiz ? u.sayilan : rafToplam, sevk: sv, bekleyen: b, vega: vs });
    const hedefHam = yuvarla((rafsiz ? u.sayilan : rafToplam) + sv + simdi.sayilan);
    const farkHamSimdi = yuvarla(hedefHam - vs);
    // Dondurulmuş fark (canlı sayım): sayım anındaki Vega farkı. Yoksa (Vega henüz okunmadı, eski sayım) onay anındaki fark.
    const d = donuk.get(u.productId);
    const donmus = Boolean(d && d.durum === 'TAMAM' && d.fark !== null);
    let detay = null;
    try {
      detay = d && d.detay ? JSON.parse(d.detay) : null;
    } catch {}
    // Bu kuraldan önce dondurulmuş, henüz onaylanmamış sayımın farkı saklanan ayrıntıdan yeniden hesaplanır (bekleyenin tamamı eklenmişti).
    // Onaylanmış sayım geçmiştir: yazılan fark neyse o görünür.
    let donukFark = null;
    if (donmus) {
      const eskiHesap = surecte && !rafsiz && detay && detay.bekleyenSayilan === undefined && Number.isFinite(detay.raf) && Number.isFinite(detay.vega);
      donukFark = eskiHesap
        ? sayimFarki({ raf: detay.raf, bekleyen: detay.bekleyen || 0, vega: detay.vega, duzeltme: d.duzeltme || 0 })
        : { fark: yuvarla(d.fark), supheli: Boolean(detay?.supheli), sayilan: yuvarla(detay?.bekleyenSayilan || 0) };
    }
    const farkHam = donmus ? donukFark.fark : farkHamSimdi;
    // Sayılmayan raftaki kayıt ve rafa kaldırılacak mal farktan düşülür. Hiç okutulmamış ürün (elle eklenen) sayılmamıştır, kaydı durur.
    let dusulen = 0;
    let dusulenSimdi = 0;
    let rafaKaldirilacak = 0;
    if (eksikBak && !u.sayilmadi) {
      const ortakBilgi = { sayilmayan: kalan, kaldirma: kaldirmalar.get(u.productId) || [], son: d?.son_ts || Infinity };
      const e = eksikHesapla({ ...ortakBilgi, ham: farkHamSimdi, bekleyen: simdi.sayilan, donma: Infinity });
      dusulen = dusulenSimdi = e.dusulen;
      rafaKaldirilacak = e.rafa;
      if (donmus) {
        rafaKaldirilacak = eksikHesapla({ ...ortakBilgi, ham: farkHam, bekleyen: donukFark.sayilan, donma: detay?.qAt || d.dondu_at || Infinity }).rafa;
        // Dondurulduğu andaki kayıt: raf sonradan başka sayımda sayılıp değişse de dondurulan fark ondan etkilenmez. 3.8.2'den önce
        // dondurulanda saklı değildir; o anki raf toplamının sayılanı aşan kısmıdır.
        const kayit = Number.isFinite(detay?.sayilmayan) ? detay.sayilmayan
          : Number.isFinite(detay?.raf) ? Math.max(0, detay.raf - u.sayilan - u.hareketSonra)
            : e.raflar.reduce((t, r) => t + r.qty, 0);
        dusulen = yuvarla(kayit + rafaKaldirilacak);
      }
    } else if (s.status === 'APPROVED' && Number.isFinite(detay?.net)) {
      // Onaylanmış sayım geçmiştir: onaylandığı andaki fark.
      dusulen = yuvarla(farkHam - detay.net);
    }
    const bekleyenSupheli = donmus ? donukFark.supheli : simdi.supheli;
    const belirsiz = donmus ? (d.belirsiz === null ? null : yuvarla(d.belirsiz)) : null;
    // Sayım anına yakın Vega'da sevk görüldüyse (fatura kesildi, terminal eşitlemesi arada kaldı) dondurulan fark kesin değildir.
    const sonSevk = rafsiz || !donmus ? null : ortak ? ortak.sonSevk.get(u.productId) : require('./siparis').sonSevk(depo, u.productId);
    const sevkYakin = Boolean(sonSevk && d.dondu_at && Math.abs(sonSevk - d.dondu_at) < 30 * 60000);
    // Karar yalnız karar anındaki sayılanla geçerlidir; ürün sonradan yeniden sayılıp toplam değiştiyse yeniden karar beklenir.
    const kr = kararlar.get(u.productId);
    const krGecerli = Boolean(kr) && Math.abs(kr.sayilan - yuvarla(u.sayilan)) < EPS;
    const duzeltildi = krGecerli && kr.karar === 'DUZELTME';
    // Birleşik düzeltme (sayimbirlestir.js): fişi birden çok sayımın ortak malıdır, kaydı sayim_birlesim'dedir.
    const birlesim = kr && kr.birlesim ? birlesimBul(kr.birlesim) : null;
    return {
      ...u,
      sayilan: yuvarla(u.sayilan),
      onceki: yuvarla(u.onceki),
      hareketSonra: yuvarla(u.hareketSonra),
      hareketArada: yuvarla(u.hareketArada),
      donmus,
      dondurma: d ? d.durum : null,
      farkSimdi: yuvarla(farkHamSimdi - dusulenSimdi),
      // Düzeltmeyi oluşturan Vega kayıtları, belge türüyle ("Satış faturası −3").
      duzeltmeNedeni: ortak || !donmus ? [] : Object.entries(detay?.tur?.sonra || {}).filter(([, q]) => Math.abs(q) > EPS).map(([tip, q]) => ({ ad: BELGE_TURU[tip] || `Belge türü ${tip}`, miktar: q })),
      duzeltme: donmus ? yuvarla(d.duzeltme || 0) : null,
      belirsiz,
      zamansiz: Boolean(d && !d.zamanli),
      // Elle bakılmalı: farklı saatlerde sayılan raflar arasında raf kaydına işlemeyen Vega hareketi var (hangi raftan bilinmiyor)
      // ya da sayım anına ait Vega kaydı yok; ya da rafa bekleyen kaydın yalnız bir kısmı Vega'ya uyuyor (gerçek farkı gizleyebilir).
      kontrol: bekleyenSupheli || (donmus && (belirsiz === null || Math.abs(belirsiz) > EPS || Array.isArray(detay?.aralik) || sevkYakin)),
      bekleyenSupheli,
      sevkYakin,
      // Fark, sayım sırasındaki ya da hemen sonrasındaki hareketle kapandı (canlifark.js): sayım Vega ile uyuşuyor.
      aciklandi: Boolean(donmus && detay?.aciklandi),
      // Kesin değilse farkın olabileceği aralık (sayılmayan raf ve rafa bekleyen düşülmüş).
      aralik: donmus && !duzeltildi && Array.isArray(detay?.aralik) ? detay.aralik : null,
      donmaDetay: detay,
      code: p ? p.code : '?',
      name: p ? p.name : "Vega'da bulunamayan kart",
      unit: p ? p.unit : '',
      vegadaVar: Boolean(p),
      digerRaflar: ortak ? null : rafsiz ? 0 : yuvarla(rafToplam - (u.sayilmadi ? 0 : satirlarRafToplam(depo, id, u.productId))),
      bekleyen: yuvarla(b),
      bekleyenSayilan: simdi.sayilan,
      rafaKaldirilacak,
      sevkBekleyen: yuvarla(sv),
      hedef: yuvarla(hedefHam - dusulenSimdi),
      hedefHam,
      vegaStock: vs,
      // Vega stoku bu satırdan düzeltildiyse (henüz yeni Vega okuması gelmemiş olabilir) fark kapanmış sayılır.
      fark: duzeltildi ? 0 : yuvarla(farkHam - dusulen),
      // Birleştirme ekranı için: düzeltilmiş olsa da hesaplanan fark ve dayandığı anlar.
      farkHam,
      // Bu farkın içinde "depoda, daha rafa konmadı" diye var sayılan miktar (Birleştir ekranı bunu eksik gösterir).
      bekleyenHam: donmus ? donukFark.sayilan : simdi.sayilan,
      anlar: d ? { ilk: d.ilk_ts, son: d.son_ts, gonderim: d.gonderim_at, donma: donmus ? detay?.qAt || d.dondu_at || 0 : 0 } : null,
      duzeltildi,
      kabul: krGecerli && kr.karar === 'KABUL',
      karar: kr
        ? {
            tur: kr.karar,
            gecerli: krGecerli,
            sayilan: kr.sayilan,
            fark: kr.fark,
            zaman: kr.at,
            kullanici: kr.kullanici,
            not: kr.note,
            belgeler: [...(kr.belge ? JSON.parse(kr.belge).docs || [] : []), ...(birlesim?.docs || [])],
            birlesim: birlesim ? { id: birlesim.id, no: birlesim.no } : null,
          }
        : null,
      yenidenSayim: yeniden.get(String(u.productId)) || null,
      sayilmayanRaflar,
      sonraSayilan: sonraSayilan.get(u.productId) || [],
    };
  });
  if (ortak) {
    if (rafsiz) for (const l of satirlar) l.terminal = l.shelf.slice(RAFSIZ_ONEK.length);
    return { satirlar, urunler: liste, raflar: [...sayilanRaflar], gondermeyen: sayimGondermeyen(id, rafsiz), urunSinirli: Boolean(urunSinirOzet) };
  }
  liste.sort((a, b) => Math.abs(b.fark) - Math.abs(a.fark) || trSira.compare(a.name, b.name));
  // `catisma`: sayım gönderilirken sunucudaki raf miktarı terminalin gördüğünden farklıydı (terminal henüz eşitlenmemişken başka bir
  // terminal rafa kaldırdı/aldı/düzenledi). Sayım mutlak yazar; o hareket ezilmiş olabilir, yönetici bakıp onaylasın.
  // Canlı sayımda (ref_ts dolu) sayarken rafa yapılan hareket sayılana eklendi: fark sayıldığı andaki raf kaydına göredir, çatışma yoktur.
  const satirDetay = satirlar.map((l) => {
    // Rafsız: satır bir terminalin bir ürün için gönderdiği sayıdır; raf karşılaştırması yoktur.
    if (rafsiz) return { ...l, ...urunAdi(l.product_id), terminal: l.shelf.slice(RAFSIZ_ONEK.length), canli: false, sistemAnda: 0, fark: 0, catisma: 0 };
    const canli = l.ref_ts !== null && l.ref_ts !== undefined;
    const sistem = yuvarla(l.server_before - (l.hareket_sonra || 0));
    return {
      ...l,
      ...urunAdi(l.product_id),
      canli,
      sistemAnda: sistem,
      fark: yuvarla(l.counted - sistem),
      catisma: canli ? 0 : yuvarla(l.server_before - l.terminal_system),
    };
  });
  // Ürün bazlı sayımda (yeniden sayım dahil) sayılacak ürünler: sayıldı / sayılmadı; raflı sayımda ürünün sayılmayı bekleyen raf sayısı
  // (ürünün şimdi stoklu olduğu raflar + yeniden sayımda kaynak sayımda sayıldığı raflar, bu sayımda henüz sayılmamış olanlar).
  let urunDurum = null;
  if (urunSinirOzet) {
    const yapilan = new Map();
    for (const l of satirlar) {
      if (!yapilan.has(l.product_id)) yapilan.set(l.product_id, new Set());
      yapilan.get(l.product_id).add(l.shelf);
    }
    urunDurum = [...urunSinirOzet].map((pid) => {
      const p = urun(pid);
      const bu = yapilan.get(pid) || new Set();
      const raflarKalan = kalanRaflari(pid);
      const y = yeniden.get(pid);
      return { productId: pid, code: p ? p.code : '?', name: p ? p.name : "Vega'da bulunamayan kart", sayildi: bu.size > 0, kalanRaf: raflarKalan.length, raflar: raflarKalan, ...(y && y.status === 'OPEN' ? { yeniden: y.no } : {}) };
    }).sort((a, b) => Number(a.sayildi) - Number(b.sayildi) || String(a.code).localeCompare(String(b.code), 'tr'));
  }
  const onekler = s.scope ? s.scope.split(',') : [];
  let kapsamOzet = null;
  if (onekler.length) {
    const raflarK = kapsamRaflari(depo, onekler);
    const kalan = raflarK.filter((r) => !sayilanRaflar.has(r));
    kapsamOzet = {
      onekler,
      raf: raflarK.length,
      sayilan: raflarK.length - kalan.length,
      kalan: kalan.slice(0, 2000),
      kalanAdet: kalan.length,
      disinda: [...sayilanRaflar].filter((r) => !kapsam.kapsamda(r, onekler)).sort(),
    };
  }
  return {
    oturum: {
      ...s,
      depoAd: depoAdi(depo),
      personel: sayimPersoneli(id),
      vega_docs: s.vega_docs ? JSON.parse(s.vega_docs) : null,
      urunSayisi: urunSinirOzet ? urunSinirOzet.size : 0,
      kaynakNo: s.kaynak ? db.get('SELECT no FROM count_session WHERE id=?', s.kaynak)?.no || '' : '',
      kaynaklar: kaynakSayimlar.map((k) => ({ id: k, no: db.get('SELECT no FROM count_session WHERE id=?', k)?.no || '' })),
    },
    kapsam: kapsamOzet,
    urunDurum,
    raflar: [...sayilanRaflar].sort(),
    // Raf açmış / ürün okutmuş, henüz göndermemiş terminaller (çevrimdışı kalmış olabilir): kapatmadan, onaylamadan önce görünsün.
    gondermeyen: surecte ? sayimGondermeyen(id, rafsiz) : [],
    satirlar: satirDetay,
    urunler: liste,
    toplam: {
      kalem: satirlar.length,
      rafFarkli: satirDetay.filter((l) => Math.abs(l.fark) > EPS).length,
      urun: liste.length,
      vegaFarkli: liste.filter((u) => Math.abs(u.fark) > EPS && u.vegadaVar).length,
      kontrol: liste.filter((u) => u.kontrol).length,
      donmayi: liste.filter((u) => u.dondurma === 'BEKLIYOR').length,
      canli: !rafsiz && satirlar.some((l) => l.ref_ts !== null && l.ref_ts !== undefined),
      // Rafsız sayımda sayan terminal sayısı ve hiç okutulmayan (sayılmadı) ürün sayısı.
      terminal: rafsiz ? new Set(satirlar.map((l) => l.shelf)).size : 0,
      sayilmadi: liste.filter((u) => u.sayilmadi).length,
      eksikRaf: liste.filter((u) => u.sayilmayanRaflar.length).length,
    },
  };
}

/**
 * Sayım sonucu Excel (İsmail, 2026-11-23): ürün başına stok kodu, sayılan adet ve seçilen her deponun Vega stoku (Merkez, Toybelen,
 * Zincir…), sonda sayımın deposundaki fark. `depolar`: sütun olacak depolar (boşsa kullanılan bütün depolar).
 */
async function sayimExcel(id, { depolar: secili = [], dahilSayilmayan = false } = {}) {
  const ozet = sayimOzet(id, { dahilSayilmayan });
  if (!ozet) return null;
  const s = ozet.oturum;
  const tum = depolar();
  const istenen = new Set((secili || []).map(Number).filter(Number.isInteger));
  const sutunlar = istenen.size ? tum.filter((d) => istenen.has(d.ind)) : tum;
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Ortaş Depo Yönetici';
  const ws = wb.addWorksheet(s.no);
  ws.addRow([`${s.no} · ${s.title} · ${s.depoAd} · ${s.kind === 'RAFSIZ' ? 'rafsız sayım' : s.kind === 'GENEL' ? 'genel sayım' : 'raf sayımı'} · ${new Date().toLocaleString('tr-TR')}`]).font = { bold: true };
  const eksikVar = ozet.toplam.eksikRaf > 0;
  const supheliVar = ozet.urunler.some((u) => u.bekleyenSupheli);
  const baslik = ws.addRow(['Stok Kodu', 'Ürün Adı', 'Sayılan Adet', ...sutunlar.map((d) => d.ad), `Fark (${s.depoAd})`, ...(eksikVar ? ['SAYILMAYAN RAF (fark kesin değil)'] : []), ...(supheliVar ? ['ELLE BAK'] : [])]);
  baslik.font = { bold: true, color: { argb: 'FF8B0000' } };
  baslik.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
  const sirali = [...ozet.urunler].sort((a, b) => String(a.code).localeCompare(String(b.code), 'tr'));
  for (const u of sirali) {
    ws.addRow([u.code, u.name, u.sayilan, ...sutunlar.map((d) => yuvarla(vegaStok(u.productId, d.ind))), u.fark, ...(eksikVar ? [u.sayilmayanRaflar.map((r) => `${r.shelf} (${r.qty})`).join(', ')] : []), ...(supheliVar ? [u.bekleyenSupheli ? 'Rafa bekleyen kayıt Vega ile uyuşmuyor' : ''] : [])]);
  }
  ws.columns.forEach((c, i) => { c.width = i === 0 ? 24 : i === 1 ? 40 : 16; });
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 2 }];
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: 4 + sutunlar.length } };
  return { ad: `${s.no}.xlsx`, buf: Buffer.from(await wb.xlsx.writeBuffer()) };
}

/** Depoda kapsama uyan tanımlı raflar (terminal de yalnız tanımlı rafı kabul eder). */
function kapsamRaflari(depo, onekler) {
  return db
    .all('SELECT code FROM shelf WHERE depo=?', depo)
    .map((r) => r.code)
    .filter((c) => !ozelRafMi(c) && kapsam.kapsamda(c, onekler))
    .sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
}

/**
 * Ürün sayımı: stok kodlarından (satır, virgül ya da noktalı virgülle ayrılmış; barkod da olur) ürünleri bulur ve o ürünlerin
 * depodaki raflarını çıkarır. Sayım yine raf sayımıdır; kapsam bu raflar olur (raftaki başka ürünler de sayılır).
 * Dönen: { bulunan: [{ kod, ad, raflar }], bulunamayan: [girdi], yakin: [{ girdi, kod }] (yazımı farklı, tek karta uyan), rafsiz: [kod] (bulundu ama bu depoda rafı yok), raflar }.
 */
function urunRaflari(depoNo, metin) {
  const bos = { bulunan: [], bulunamayan: [], yakin: [], rafsiz: [], rafsizUrun: [], raflar: [] };
  if (!goruntu) return { ...bos, bulunamayan: [...new Set(String(Array.isArray(metin) ? metin.join('\n') : metin || '').split(/[\n\r\t]+/).map((x) => x.trim()).filter(Boolean))] };
  const raflari = (id) => db.all('SELECT shelf FROM location WHERE depo=? AND product_id=? AND qty>0 ORDER BY shelf', depoNo, id).map((r) => r.shelf);
  const c = kodcoz.coz(goruntu, metin, (id) => vegaStok(id, depoNo) > 0 || raflari(id).length > 0);
  const o = { ...bos, bulunamayan: c.bulunamayan, yakin: c.yakin };
  const tum = new Set();
  for (const id of c.idler) {
    const p = c.kart.get(id);
    const raflar = raflari(id);
    if (!raflar.length) { o.rafsiz.push(p.code); o.rafsizUrun.push(id); continue; }
    raflar.forEach((r) => tum.add(r));
    o.bulunan.push({ id, kod: p.code, ad: p.name, raflar });
  }
  o.raflar = [...tum].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  return o;
}

/**
 * Raf sayımında kapsam seçimi için depodaki raflar, Ortaş'ın adlandırmasına göre: ilk parça bölge (KAT, KO, KUTU,
 * DEPO, TK2…), ilk iki parça grup (KAT-1, KAT-B, KO-4). Üçten az rafı olan grup (yazım hatası, tek tük adres) listelenmez;
 * bölgenin tamamı seçilince onlar da sayılır.
 */
function rafGruplari(depo) {
  const bolgeler = new Map();
  for (const { code } of db.all('SELECT code FROM shelf WHERE depo=?', depo)) {
    if (ozelRafMi(code)) continue;
    const [b, g] = code.split('-');
    if (!bolgeler.has(b)) bolgeler.set(b, { onek: b, adet: 0, gruplar: new Map() });
    const x = bolgeler.get(b);
    x.adet++;
    if (g !== undefined && g !== '') {
      const k = `${b}-${g}`;
      x.gruplar.set(k, (x.gruplar.get(k) || 0) + 1);
    }
  }
  const sirala = (a, b) => a.localeCompare(b, 'tr', { numeric: true });
  return [...bolgeler.values()]
    .map((x) => ({
      onek: x.onek,
      adet: x.adet,
      gruplar: [...x.gruplar].filter(([, n]) => n >= 3).map(([onek, adet]) => ({ onek, adet })).sort((a, b) => sirala(a.onek, b.onek)),
    }))
    .sort((a, b) => b.adet - a.adet || sirala(a.onek, b.onek));
}

function satirlarRafToplam(depo, sessionId, productId) {
  // Sayılan raflardaki güncel miktar (sayım sonrası rafa kaldırma vb. olduysa onu da içerir).
  const r = db.get(
    `SELECT SUM(l.qty) AS q FROM location l WHERE l.depo=? AND l.product_id=? AND l.shelf IN (SELECT shelf FROM count_line WHERE session_id=? AND product_id=?)`,
    depo,
    productId,
    sessionId,
    productId,
  );
  return Number(r?.q || 0);
}

/**
 * Kalan rafı başka sayımda sayılmış ürün tek sayımdan Vega'ya yazılmaz: fark yalnız bu sayımdaki adede göredir, öteki sayımda
 * sayılan mal Vega'dan silinirdi (KAT-3'te 30, KAT-2'de 49, Vega 80 → −50). Birleştir ikisini toplar.
 */
function parcaliDenetle(urunler) {
  const l = urunler.filter((u) => u.sayilmayanRaflar.some((r) => r.sayim));
  if (!l.length) return;
  const r = l[0].sayilmayanRaflar.find((x) => x.sayim);
  throw Object.assign(new Error(`${l[0].code}: ${r.shelf} rafı ${r.sayim} sayımında sayıldı${l.length > 1 ? ` (${l.length - 1} ürün daha böyle)` : ''}. Hiçbir şey yazılmadı; ${r.sayimOnayli ? 'o sayım onaylı, oradaki mal Vega\'dan silinirdi. Ürünü yeniden saydırın, iki raf birlikte gelir' : 'iki sayımı Sayımlar › Birleştir ekranında birlikte düzeltin'}`), { status: 409 });
}

async function sayimOnayla(id, secenekler = {}) {
  // Vega'ya yazarken (await) aynı sayım ikinci kez onaylanmasın: ikinci cevap boş gelir ve ilk fişin numaralarını ezerdi.
  return tekSeferde(`sayim:${id}`, () => sayimOnaylaAsil(id, secenekler), 'Bu sayım şu an onaylanıyor; bitince durumuna bakın');
}

async function sayimOnaylaAsil(id, { vegaYaz = false, stoknolar = null, dahilSayilmayan = false, kullanici = 'yönetici' } = {}) {
  // Vega'ya yazmadan önce bekleyen dondurma varsa (son okuma gönderimden sonra) tamamlansın; olmazsa onay anındaki farkla yazılır.
  if (vegaYaz) await sayimDondur().catch((e) => log.uyari(`Sayım farkı dondurulamadı: ${e.message}`));
  const ozet = sayimOzet(id, { dahilSayilmayan });
  if (!ozet) throw new Error('Sayım bulunamadı');
  const s = ozet.oturum;
  if (s.status === 'APPROVED') throw new Error('Sayım zaten onaylandı');
  if (s.status === 'CANCELLED') throw new Error('İptal edilmiş sayım onaylanamaz');
  let sonuc = null;
  if (vegaYaz) {
    const secili = stoknolar ? new Set(stoknolar.map(String)) : null;
    const yazilacak = ozet.urunler
      // Satırdan "Stoğu düzelt" ile Vega'ya zaten yazılmış ürün tekrar yazılmaz (çift düzeltme olurdu). Seçim verilmediyse rafı sayılmayan
      // ya da rafa kaldırılacak malı olan ürün yazılmaz: farkı kesin değildir, duran mal Vega'dan düşerdi.
      .filter((u) => u.vegadaVar && !u.duzeltildi && /^\d+$/.test(u.productId) && (secili ? secili.has(u.productId) : !u.sayilmayanRaflar.length && !u.rafaKaldirilacak));
    parcaliDenetle(yazilacak.filter((u) => Math.abs(u.fark) > EPS));
    const kalemler = yazilacak
      // Dondurulmuş fark doğrudan yazılır (sayımdan sonraki satış fişe karışmaz); dondurulmamışsa olması gereken stok (hedef).
      .map((u) => (u.donmus ? { stokno: Number(u.productId), fark: u.fark } : { stokno: Number(u.productId), hedef: u.hedef }));
    if (kalemler.length) {
      // Sanal bekleme deposu varsa hedef grup toplamıyla karşılaştırılır (raftaki mal 109'da da olabilir); fiş yine sayımın deposuna.
      sonuc = await veriKaynagi.sayimYaz(config.load(), kalemler, { aciklama: `Sayım ${s.no}`, depo: s.depo, stokDepolari: bekleme.grupDepolari(s.depo) });
      log.bilgi(`Sayım ${s.no} (${s.depoAd}) Vega'ya yazıldı: ${sonuc.docs.map((d) => d.belgeNo).join(', ') || 'fark yok'}`);
    }
  }
  db.run(
    "UPDATE count_session SET status='APPROVED', closed_at=COALESCE(closed_at, ?), vega_docs=?, vega_written_at=?, note=TRIM(note || ' ' || ?) WHERE id=?",
    now(),
    sonuc ? JSON.stringify(sonuc) : null,
    sonuc ? now() : null,
    `Onaylayan: ${kullanici}`,
    id,
  );
  // Onaylanan fark saklanır: raflar sonradan değişince geçmiş sayımın farkı değişmesin.
  db.tx(() => {
    for (const u of ozet.urunler) {
      if (!u.sayilmadi && !u.duzeltildi && s.kind !== 'RAFSIZ') db.run("UPDATE count_urun SET detay=json_set(COALESCE(detay,'{}'), '$.net', ?) WHERE session_id=? AND product_id=?", u.fark, id, u.productId);
    }
  });
  sayimFarkiTazele(s.depo, fisUrunleri(sonuc), { haric: [id] });
  degisti();
  if (sonuc) vegaYenile('sayım').catch(() => {});
  return sonuc;
}

/**
 * Sayımları topluca onaylar (Ortaş, 2027-01-02). Vega'ya hiçbir şey yazılmaz. Uygun olmayan ya da hata veren atlanır, ötekiler
 * onaylanır. Dönen: { onaylanan, hatalar: [{ no, hata }] }.
 * `hepsi`: yeni sayım dönemi açılırken süren, boş ve kör olmayan sayımlar da taşınır; yoksa yalnız onay bekleyen kör terminal sayımları.
 */
async function sayimTopluOnayla(idler, { hepsi = false } = {}) {
  const ids = [...new Set((Array.isArray(idler) ? idler : []).map(String))];
  if (!ids.length) throw Object.assign(new Error('Sayım seçilmedi'), { status: 400 });
  // Farkı henüz sabitlenmemiş ürün varsa onaydan önce sabitlensin; onaylanmış sayımda artık hesaplanmaz.
  await sayimDondur().catch((e) => log.uyari(`Sayım farkı dondurulamadı: ${e.message}`));
  let onaylanan = 0;
  const hatalar = [];
  for (const id of ids) {
    const s = db.get('SELECT no, status, source, blind FROM count_session WHERE id=?', id);
    try {
      if (!s) throw new Error('Sayım bulunamadı');
      if (!hepsi && (s.source !== 'TERMINAL' || !s.blind)) throw new Error('Terminalden başlatılan kör sayım değil');
      if (s.status !== 'CLOSED' && !(hepsi && s.status === 'OPEN')) throw new Error('Onay bekleyen durumda değil');
      await sayimOnayla(id, { vegaYaz: false });
      onaylanan++;
    } catch (e) {
      hatalar.push({ no: s?.no || id, hata: e.message });
    }
    // Her sayımın özeti hesaplanır; aralarda terminallerin istekleri beklemesin.
    await new Promise((r) => setImmediate(r));
  }
  log.bilgi(`Toplu onay: ${onaylanan} sayım Vega'ya yazılmadan onaylandı${hatalar.length ? `, ${hatalar.length} sayım atlandı` : ''}`);
  return { onaylanan, hatalar };
}

async function sayimGeriAl(id) {
  return tekSeferde(`sayim:${id}`, () => sayimGeriAlAsil(id), 'Bu sayım şu an işleniyor; bitince durumuna bakın');
}

async function sayimGeriAlAsil(id) {
  const s = db.get('SELECT * FROM count_session WHERE id=?', id);
  if (!s) throw new Error('Sayım bulunamadı');
  // Yalnız onaylanmış sayım geri alınır: iptal edilmiş ya da açık sayım "onay bekliyor"a döndürülmesin.
  if (s.status !== 'APPROVED') throw new Error('Sayım onaylanmış durumda değil; geri alınacak onay yok');
  const fis = s.vega_docs ? JSON.parse(s.vega_docs) : null;
  const docs = fis ? fis.docs : [];
  if (docs.length) await veriKaynagi.sayimGeriAl(config.load(), docs);
  db.run("UPDATE count_session SET status='CLOSED', vega_docs=NULL, vega_written_at=NULL, note=TRIM(note || ' · onay geri alındı') WHERE id=?", id);
  if (docs.length) sayimFarkiTazele(s.depo, fisUrunleri(fis), { sonra: s.vega_written_at || 0 });
  log.bilgi(`Sayım ${s.no} onayı geri alındı (${docs.map((d) => d.belgeNo).join(', ') || 'Vega fişi yoktu'})`);
  degisti();
  vegaYenile('sayım geri alındı').catch(() => {});
}

/**
 * Sayım satırı kararları (Ortaş İsmail, 2026-12-21): sayım ekranında ürünün sağındaki düğmeden üç yol.
 *  1. Sayımı kabul et (bu işlev): sayılan doğru kabul edilir, ürüne "sayıldı" notu düşer. Vega'ya yazmaz; fark onayda yazılabilir.
 *  2. Stoğu düzelt (sayimUrunDuzelt): sayılan doğru sayılır, ilgili depoda Vega stoku şimdi düzeltilir (sayım giriş 93 / çıkış 94).
 *  3. Sayıma gönder: yenidenSayimAc (kaynak sayımın deposunda açılır; Toybelen sayımı Merkez'e düşmez).
 * `kaldir`: kararı geri çek (yalnız kabul; düzeltme için sayimUrunDuzeltmeGeriAl).
 */
function sayimUrunKabul(id, productId, { dahilSayilmayan = false, kaldir = false, not = '', kullanici = 'yönetici' } = {}) {
  const hata = (m, status = 400) => Object.assign(new Error(m), { status });
  const s = db.get('SELECT status FROM count_session WHERE id=?', String(id || ''));
  if (!s) throw hata('Sayım bulunamadı', 404);
  if (s.status === 'CANCELLED') throw hata('İptal edilmiş sayımda karar verilemez');
  const pid = String(productId ?? '').trim();
  const k = db.get('SELECT * FROM count_karar WHERE session_id=? AND product_id=?', id, pid);
  if (kaldir) {
    if (!k) return { ok: true };
    if (k.karar === 'DUZELTME') throw hata('Vega stoku düzeltilmiş ürünün kararı kaldırılamaz; önce düzeltmeyi geri alın');
    db.run('DELETE FROM count_karar WHERE session_id=? AND product_id=?', id, pid);
    degisti();
    return { ok: true };
  }
  const u = (sayimOzet(id, { dahilSayilmayan })?.urunler || []).find((x) => x.productId === pid);
  if (!u) throw hata('Ürün bu sayımda yok');
  if (u.sayilmadi) throw hata('Hiç okutulmamış ürün kabul edilemez; sayıma gönderin ya da stoğu düzeltin (0 sayılır)');
  // Düzeltme kararı (eskimiş olsa da) Vega fişlerini taşır; kabulle ezilirse fişler geri alınamaz olurdu.
  if (k && k.karar === 'DUZELTME') throw hata('Bu ürünün Vega stoku düzeltilmiş; kabul etmeden önce düzeltmeyi geri alın');
  db.run(
    'INSERT OR REPLACE INTO count_karar(session_id, product_id, karar, sayilan, fark, belge, note, at, kullanici) VALUES(?,?,?,?,?,NULL,?,?,?)',
    id,
    pid,
    'KABUL',
    u.sayilan,
    u.fark,
    String(not || 'sayıldı').trim().slice(0, 200),
    now(),
    kullanici,
  );
  degisti();
  return { ok: true };
}

async function sayimUrunDuzelt(id, productId, secenekler = {}) {
  // Onayla ile aynı anahtar: aynı sayımda onay yazılırken ya da başka bir düzeltme sürerken ikinci Vega yazımı başlamaz.
  return tekSeferde(`sayim:${id}`, () => sayimUrunDuzeltAsil(id, productId, secenekler), 'Bu sayım şu an işleniyor; bitince yeniden deneyin');
}

async function sayimUrunDuzeltAsil(id, productId, { dahilSayilmayan = false, kullanici = 'yönetici' } = {}) {
  const hata = (m, status = 400) => Object.assign(new Error(m), { status });
  // Dondurma bekleyen ürün varsa tamamlansın; olmazsa fark şu anki Vega stokuna göre yazılır (onayla aynı).
  await sayimDondur().catch((e) => log.uyari(`Sayım farkı dondurulamadı: ${e.message}`));
  const ozet = sayimOzet(id, { dahilSayilmayan });
  if (!ozet) throw hata('Sayım bulunamadı', 404);
  const s = ozet.oturum;
  if (s.status === 'APPROVED') throw hata('Sayım onaylanmış; onayı geri almadan satırdan düzeltme yapılamaz');
  if (s.status === 'CANCELLED') throw hata('İptal edilmiş sayımda Vega düzeltmesi yapılamaz');
  const pid = String(productId ?? '').trim();
  const u = ozet.urunler.find((x) => x.productId === pid);
  if (!u) throw hata('Ürün bu sayımda yok');
  if (!u.vegadaVar || !/^\d+$/.test(u.productId)) throw hata("Ürünün Vega kartı bulunamadı; stok düzeltilemez");
  if (u.duzeltildi) throw hata('Bu ürünün Vega stoku zaten düzeltildi');
  if (Math.abs(u.fark) <= EPS) throw hata('Vega ile fark yok; düzeltilecek bir şey yok');
  parcaliDenetle([u]);
  // Dondurulmuş fark doğrudan yazılır (sayımdan sonraki satış fişe karışmaz); dondurulmamışsa olması gereken stok (hedef). Onayla aynı kural.
  const kalem = u.donmus ? { stokno: Number(u.productId), fark: u.fark } : { stokno: Number(u.productId), hedef: u.hedef };
  const sonuc = await veriKaynagi.sayimYaz(config.load(), [kalem], { aciklama: `Sayım ${s.no} · ${u.code}`, depo: s.depo, stokDepolari: bekleme.grupDepolari(s.depo) });
  const docs = sonuc?.docs || [];
  // Ürün düzeltildikten sonra yeniden sayılıp bir daha düzeltilirse önceki fişler de kayıtta kalır: geri alma hepsini siler.
  const onceki = db.get("SELECT belge FROM count_karar WHERE session_id=? AND product_id=? AND karar='DUZELTME'", id, pid);
  const eskiDocs = onceki?.belge ? JSON.parse(onceki.belge).docs || [] : [];
  const tumDocs = [...eskiDocs, ...docs];
  // Satırlar da birikir: toplam sayım sonucu raporu (sayimsonuc.js) yazılan bütün farkları toplar.
  const tumLines = [...((onceki?.belge && JSON.parse(onceki.belge).lines) || []), ...(sonuc?.lines || [])];
  db.run(
    'INSERT OR REPLACE INTO count_karar(session_id, product_id, karar, sayilan, fark, belge, note, at, kullanici) VALUES(?,?,?,?,?,?,?,?,?)',
    id,
    pid,
    'DUZELTME',
    u.sayilan,
    u.fark,
    tumDocs.length ? JSON.stringify({ ...sonuc, docs: tumDocs, lines: tumLines }) : null,
    'Vega stoku sayılana çekildi',
    now(),
    kullanici,
  );
  if (docs.length) sayimFarkiTazele(s.depo, [pid], { haric: [id] });
  log.bilgi(`Sayım ${s.no} (${s.depoAd}) ${u.code} Vega'ya yazıldı: ${docs.map((d) => d.belgeNo).join(', ') || 'fark yok'}`);
  degisti();
  if (docs.length) vegaYenile('sayım').catch(() => {});
  return { ok: true, docs, fark: u.fark };
}

/** Satırdan yapılan Vega düzeltmesini geri alır: kesilen fiş Vega'dan silinir, ürün yeniden karar bekler. */
async function sayimUrunDuzeltmeGeriAl(id, productId) {
  return tekSeferde(`sayim:${id}`, async () => {
    const hata = (m, status = 400) => Object.assign(new Error(m), { status });
    const pid = String(productId ?? '').trim();
    const k = db.get('SELECT * FROM count_karar WHERE session_id=? AND product_id=?', String(id || ''), pid);
    if (!k || k.karar !== 'DUZELTME') throw hata('Bu ürün için geri alınacak bir Vega düzeltmesi yok');
    if (k.birlesim) {
      const b = db.get('SELECT no FROM sayim_birlesim WHERE id=?', k.birlesim);
      throw hata(`Bu ürün ${b?.no || 'birleşik'} düzeltmesiyle başka sayımlarla birlikte düzeltildi; Sayımlar › Birleştir ekranından geri alın`);
    }
    const docs = k.belge ? JSON.parse(k.belge).docs || [] : [];
    if (docs.length) await veriKaynagi.sayimGeriAl(config.load(), docs);
    db.run('DELETE FROM count_karar WHERE session_id=? AND product_id=?', id, pid);
    if (docs.length) sayimFarkiTazele(db.get('SELECT depo FROM count_session WHERE id=?', id).depo, [pid], { sonra: k.at });
    log.bilgi(`Sayım satır düzeltmesi geri alındı (${docs.map((d) => d.belgeNo).join(', ') || 'Vega fişi yoktu'})`);
    degisti();
    if (docs.length) vegaYenile('sayım geri alındı').catch(() => {});
    return { ok: true };
  }, 'Bu sayım şu an işleniyor; bitince yeniden deneyin');
}

module.exports = {
  sayimPersoneli,
  sayimPersonelDogrula,
  sayimPersonelYaz,
  sayimPersonelSifirla,
  sayimUrunKabul,
  sayimUrunDuzelt,
  sayimUrunDuzeltmeGeriAl,
  devirFarklariniTazele,
  sayimTopluOnayla,
  sayimParcaliDenetle: parcaliDenetle,
  sayimIzTemizle,
  sayimMesgul: (id) => mesgul(`sayim:${id}`),
  _goruntuKur: (g) => goruntuKur(g, true),
  yenidenKur,
  degisti,
  dinle,
  surum: () => surum,
  masterParcaCevabi,
  _masterParcalari: masterParcalari,
  _masterParcalariTam: masterParcalariTam,
  kova,
  vegaDurum,
  vegaYenile,
  vegaZamanla,
  goruntuYukleOnbellek,
  goruntu: () => goruntu,
  urun,
  vegaStok,
  depolar,
  depoAdi,
  varsayilanDepo,
  depoCoz,
  depoSuzgec,
  rafEkle,
  raflarAc,
  rafKodu,
  rafKoduGecerli,
  ozelRaflar,
  belgesizDepolar,
  kabulOzet,
  sayimDepolari,
  sayimIzle,
  sayimDurumlari,
  ozelRafMi,
  ozelRafTemizle,
  zimmetler,
  zimmetEkle,
  zimmetSil,
  adresSil,
  silinenAdresKopyalari,
  rafDuzenleAdresleri,
  sayimAdresleri,
  rafAdresiUydur,
  rafBosaldi,
  miktarDuzelt,
  adresleriAyir,
  vegaZimmetEsitle,
  vegaRafYaz,
  rafYazTetikle,
  tasi,
  rafBosalt,
  rafVarMi,
  miktar,
  miktarAyarla,
  miktarEkle,
  terminalZimmet,
  terminalZimmetBosalt,
  islemler,
  belgeler,
  belgelerDagitimli,
  bekleyenUrunler,
  bekleyenListe,
  kaldirilanListe,
  kaldirmaDurumu,
  bekleyenKabul,
  master,
  terminalKolayliklari,
  urunListesi,
  urunDetay,
  urunSayimiAc,
  stokTani,
  raflar,
  raflarJson,
  rafDetay,
  urunAdi,
  sayimNo,
  yenidenSayimAc,
  sayimAtalari,
  sayimOrtak,
  sayimUrunleri,
  kapsamRaflari,
  urunRaflari,
  rafGruplari,
  sayimOzet,
  sayimExcel,
  sayimDondur,
  sayimFarkiTazele,
  sayimGondermeyen,
  _filigranYani: filigranYani,
  _rafHareketToplam: rafHareketToplam,
  _notrVegaTurleri: notrVegaTurleri,
  sayimOnayla,
  sayimGeriAl,
  rafaKaldirmaGeriAl,
  Ret,
};

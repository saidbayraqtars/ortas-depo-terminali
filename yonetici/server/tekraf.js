// "Tek rafa düşürülecek" listesi (2026-12-19, Ortaş isteği): birden fazla raf adresi olan ve stoğu bulunan ürünler yönetici
// programında işaretlenir; terminal Rafa Kaldır'da bu ürün açılınca "tek rafa düşürülecek" uyarısı gösterir ve ürünün
// raflarını adetleriyle sıralar. Hangi rafın kalacağına çalışan karar verir; program raf seçmez, stoğa dokunmaz.
//
// Kayıt biçimi: `tek_raf` tablosu (db.js, sürüm sayacına bağlı değil). Bir kayıt "açık" sayılır: ürünün çalışılan depodaki
// raf adresleri (hariç öneklerdekiler — Toybelen'in TK rafları — sayılmaz) birden fazlaysa. Tek adrese inince kayıt kendiliğinden
// "tamam" olur, terminalden kalkar; yönetici listesinde kalır (kaldırılana dek).
// Çalışan ürünü tek rafa indiremiyorsa terminalden "tekilleştirilemiyor" der (SINGLE_SHELF_SKIP): kayıt üçüncü durum olur
// ("tekilleştirilemez"), terminalde uyarı susar, yönetici nedeni ve kimin bildirdiğini görür, isterse yeniden açar.
const db = require('./db');
const config = require('./config');
const kapsam = require('./kapsam');

const VARSAYILAN_HARIC = ['TK'];

/** Ayar: config.tekRaf { depo, haric }. Depo yoksa varsayılan (Merkez) depo. */
function ayar() {
  const depo = require('./depo');
  const c = config.load().tekRaf || {};
  const haric = Array.isArray(c.haric) ? c.haric : VARSAYILAN_HARIC;
  return { depo: Number(c.depo) > 0 ? Number(c.depo) : depo.varsayilanDepo(), haric: kapsam.coz(haric).filter((o) => o !== '*') };
}

/** Hariç önekler dışındaki rafları döndürür. */
function sayilir(raf, haric) {
  return !haric.length || kapsam.kapsamda(String(raf).toLocaleUpperCase('tr-TR'), haric.map((o) => '-' + o));
}

/** Kod karşılaştırması: büyük/küçük harf, Türkçe İ/ı ve art arda boşluk yok sayılır. */
function norm(s) {
  return String(s || '').replace(/İ/g, 'I').replace(/ı/g, 'I').toLocaleUpperCase('en-US').replace(/\s+/g, ' ').trim();
}

/** Ürünlerin çalışılan depodaki raf adresleri ve rafta stokları: Map(ürün → { raflar: [{ raf, qty }], say: sayılan adres sayısı }). */
function rafBilgisi(idler, d, haric) {
  const sonuc = new Map();
  if (!idler.length) return sonuc;
  const evler = new Map();
  const konum = new Map();
  for (let i = 0; i < idler.length; i += 500) {
    const dilim = idler.slice(i, i + 500);
    const yer = dilim.map(() => '?').join(',');
    for (const h of db.all(`SELECT product_id, shelf FROM product_home WHERE depo=? AND product_id IN (${yer})`, d, ...dilim)) {
      if (!evler.has(h.product_id)) evler.set(h.product_id, new Set());
      evler.get(h.product_id).add(h.shelf);
    }
    for (const k of db.all(`SELECT product_id, shelf, qty FROM location WHERE depo=? AND qty>0 AND product_id IN (${yer})`, d, ...dilim)) {
      if (!konum.has(k.product_id)) konum.set(k.product_id, new Map());
      konum.get(k.product_id).set(k.shelf, k.qty);
    }
  }
  for (const id of idler) {
    const ev = [...(evler.get(id) || [])].filter((r) => sayilir(r, haric));
    const stok = konum.get(id) || new Map();
    // Adres sayısı yalnız zimmetli raflardır; stok durup adresi olmayan raf da görünür (çalışan nerede olduğunu bilsin).
    const hepsi = new Set([...ev, ...[...stok.keys()].filter((r) => sayilir(r, haric))]);
    sonuc.set(id, { say: ev.length, raflar: [...hepsi].sort().map((raf) => ({ raf, qty: stok.get(raf) || 0, adres: ev.includes(raf) })) });
  }
  return sonuc;
}

/** Yönetici listesi: her kayıt ürün bilgisi, raflar ve durum (acik) ile. Açık olanlar üstte, koda göre. */
function liste() {
  const a = ayar();
  const depo = require('./depo');
  const kartlar = new Map((depo.goruntu()?.products || []).map((p) => [p.id, p]));
  const satirlar = db.all('SELECT product_id, depo, added_at, added_by, note, skip_at, skip_by, skip_device, skip_reason FROM tek_raf');
  const bilgi = rafBilgisi(satirlar.map((s) => s.product_id), a.depo, a.haric);
  const out = satirlar.map((s) => {
    const p = kartlar.get(s.product_id);
    const b = bilgi.get(s.product_id) || { say: 0, raflar: [] };
    const atlandi = s.skip_at !== null && s.skip_at !== undefined;
    return {
      id: s.product_id,
      code: p?.code || '',
      name: p?.name || '(kart Vega listesinde yok)',
      depo: a.depo,
      depoAd: depo.depoAdi(a.depo),
      raflar: b.raflar,
      adresSayisi: b.say,
      // durum: ACIK (terminalde uyarı çıkar) | TEKILLESTIRILEMEZ (çalışan "olmuyor" dedi) | TAMAM (tek adrese indi)
      durum: atlandi ? 'TEKILLESTIRILEMEZ' : b.say > 1 ? 'ACIK' : 'TAMAM',
      acik: !atlandi && b.say > 1,
      tekillesmez: atlandi ? { at: s.skip_at, kim: s.skip_by, cihaz: s.skip_device, neden: s.skip_reason } : null,
      eklendi: s.added_at,
      ekleyen: s.added_by,
      not: s.note,
    };
  });
  const sira = { ACIK: 0, TEKILLESTIRILEMEZ: 1, TAMAM: 2 };
  out.sort((x, y) => sira[x.durum] - sira[y.durum] || (x.code < y.code ? -1 : x.code > y.code ? 1 : 0));
  const say = (d) => out.filter((x) => x.durum === d).length;
  return { depo: a.depo, depoAd: depo.depoAdi(a.depo), haric: a.haric, acik: say('ACIK'), tekillesmez: say('TEKILLESTIRILEMEZ'), tamam: say('TAMAM'), kayitlar: out };
}

/**
 * Stok kodlarını (satır satır) listeye ekler. Kod birden çok karta uyuyorsa (Ortaş'ta aynı kodlu ikiz kartlar var; ikizin de raf
 * adresi kopyalanmış olabilir, stoku yoktur) çalışılan depoda Vega stoğu olan kart seçilir; yoksa rafta stoğu olan; ikisi de tek
 * kart vermiyorsa belirsiz sayılır, eklenmez.
 */
function ekle(kodlar, kim = 'yönetici', not = '') {
  const depo = require('./depo');
  const g = depo.goruntu();
  if (!g) throw Object.assign(new Error('Vega verisi henüz alınamadı'), { status: 503 });
  const a = ayar();
  const tam = new Map();
  const gevsek = new Map();
  const koy = (m, k, id) => (m.has(k) ? m.get(k).push(id) : m.set(k, [id]));
  for (const p of g.products) {
    koy(tam, String(p.code).trim(), p.id);
    koy(gevsek, norm(p.code), p.id);
  }
  const temiz = [...new Set((Array.isArray(kodlar) ? kodlar : String(kodlar || '').split(/\r?\n/)).map((k) => String(k).trim()).filter(Boolean))];
  const bulunamayan = [];
  const belirsiz = [];
  const secilen = [];
  const tumAdaylar = temiz.map((k) => ({ k, ids: tam.get(k) || gevsek.get(norm(k)) || [] }));
  const rafStok = new Map();
  const ikizler = [...new Set(tumAdaylar.flatMap((x) => (x.ids.length > 1 ? x.ids : [])))];
  rafBilgisi(ikizler, a.depo, a.haric).forEach((v, id) => rafStok.set(id, v.raflar.some((r) => r.qty > 0)));
  for (const { k, ids } of tumAdaylar) {
    if (!ids.length) bulunamayan.push(k);
    else if (ids.length === 1) secilen.push({ k, id: ids[0] });
    else {
      const vegada = ids.filter((id) => depo.vegaStok(id, a.depo) > 0);
      const rafta = ids.filter((id) => rafStok.get(id));
      const tek = vegada.length === 1 ? vegada : rafta.length === 1 ? rafta : [];
      if (tek.length === 1) secilen.push({ k, id: tek[0] });
      else belirsiz.push(k);
    }
  }
  const var_ = new Set(db.all('SELECT product_id FROM tek_raf').map((r) => r.product_id));
  const eklenen = [];
  const zatenVar = [];
  const simdi = Date.now();
  db.tx(() => {
    for (const { k, id } of secilen) {
      if (var_.has(id)) {
        zatenVar.push(k);
        continue;
      }
      db.run('INSERT INTO tek_raf(product_id, depo, added_at, added_by, note) VALUES(?,?,?,?,?)', id, a.depo, simdi, String(kim || ''), String(not || ''));
      var_.add(id);
      eklenen.push(k);
    }
  });
  if (eklenen.length) depo.degisti();
  return { eklenen: eklenen.length, zatenVar: zatenVar.length, bulunamayan, belirsiz };
}

/** Kayıtları kaldırır (ürün kimlikleri). Boş liste hiçbir şey yapmaz. */
function kaldir(idler) {
  const l = (Array.isArray(idler) ? idler : []).map(String).filter(Boolean);
  if (!l.length) return { kaldirilan: 0 };
  let n = 0;
  db.tx(() => {
    for (const id of l) n += db.run('DELETE FROM tek_raf WHERE product_id=?', id).changes || 0;
  });
  if (n) require('./depo').degisti();
  return { kaldirilan: n };
}

/** Tamamlananları (tek adrese inenleri) listeden siler; "tekilleştirilemiyor" diyenler yönetici karar verene dek kalır. */
function tamamlananlariTemizle() {
  const l = liste();
  return kaldir(l.kayitlar.filter((x) => x.durum === 'TAMAM').map((x) => x.id));
}

/**
 * Terminalden gelen "tekilleştirilemiyor" bildirimi. Ürün listede yoksa ya da çalışılan depoyla uyuşmuyorsa dokunulmaz (false).
 * Aynı ürün ikinci kez bildirilirse ilk bildirim korunur. Doğrudan çağrılan `kim` / `cihaz` boş olabilir.
 */
function tekillestirilemez(id, { depo = null, neden = '', kim = '', cihaz = '', zaman = Date.now() } = {}) {
  const k = db.get('SELECT depo, skip_at FROM tek_raf WHERE product_id=?', String(id));
  if (!k || (depo !== null && Number(k.depo) !== Number(depo)) || k.skip_at) return false;
  db.run(
    'UPDATE tek_raf SET skip_at=?, skip_by=?, skip_device=?, skip_reason=? WHERE product_id=? AND skip_at IS NULL',
    Number(zaman) || Date.now(), String(kim || ''), String(cihaz || ''), String(neden || '').trim().slice(0, 120), String(id),
  );
  require('./depo').degisti();
  return true;
}

/** "Tekilleştirilemiyor" kaydını geri alır: ürün yine açık sayılır, terminalde uyarı döner. */
function yenidenAc(idler) {
  const l = (Array.isArray(idler) ? idler : []).map(String).filter(Boolean);
  let n = 0;
  db.tx(() => {
    for (const id of l) n += db.run("UPDATE tek_raf SET skip_at=NULL, skip_by='', skip_device='', skip_reason='' WHERE product_id=? AND skip_at IS NOT NULL", id).changes || 0;
  });
  if (n) require('./depo').degisti();
  return { acilan: n };
}

/**
 * Terminalin ana verisi (head): açık kayıtların ürün kimlikleri, çalışılan depo ve sayılmayan raf önekleri. Kayıt yoksa null
 * (alan hiç gitmez, ana verinin özeti eskisiyle aynı kalır).
 */
function terminalGorunumu() {
  const satirlar = db.all('SELECT product_id FROM tek_raf WHERE skip_at IS NULL');
  if (!satirlar.length) return null;
  const a = ayar();
  const idler = satirlar.map((s) => s.product_id).sort();
  const bilgi = rafBilgisi(idler, a.depo, a.haric);
  const acik = idler.filter((id) => (bilgi.get(id)?.say || 0) > 1);
  if (!acik.length) return null;
  return { depot: a.depo, exclude: a.haric, products: acik };
}

module.exports = { ayar, liste, ekle, kaldir, tamamlananlariTemizle, tekillestirilemez, yenidenAc, terminalGorunumu, rafBilgisi };

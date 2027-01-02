// Sayım dönemi (Ortaş, 2027-01-02): yılda birden çok sayım yapılır, hangi sayım hangi döneme ait net tarihle ayrılsın. Dönemin deposu, adı,
// başlangıcı ve bitişi vardır; bir depoda aynı anda tek dönem açıktır. Sayım, sayıldığı tarihe göre döneme kendiliğinden girer
// (db.js'teki count_session_donem tetikleyicisi): yöneticiden, terminalden ya da geç gelen fark etmez.
// Dönemler birbirine karışmaz: "bu raf başka sayımda sayıldı", "sayıldı / sayılmadı" ve birleşik sonuç yalnız dönemin kendi sayımlarına bakar.
const crypto = require('crypto');
const db = require('./db');
const depo = require('./depo');
const log = require('./log');

const hata = (m, status = 400) => Object.assign(new Error(m), { status });
const bul = (id) => {
  const d = db.get('SELECT * FROM sayim_donem WHERE id=?', String(id || ''));
  if (!d) throw hata('Sayım dönemi bulunamadı', 404);
  return d;
};
const adDuzelt = (ad) => {
  const x = String(ad || '').trim().slice(0, 80);
  if (!x) throw hata('Döneme bir ad yazın');
  return x;
};
const acikDonem = (depoNo) => db.get('SELECT * FROM sayim_donem WHERE depo=? AND bit IS NULL', Number(depoNo)) || null;

/** Depodaki süren ve onay bekleyen sayımlar: yeni dönemden önce Onaylandı'ya taşınacaklar. */
function bekleyenler(depoNo) {
  return db.all("SELECT id, no, title, status, kind, source, created_at FROM count_session WHERE depo=? AND status IN ('OPEN','CLOSED') ORDER BY created_at, no", Number(depoNo))
    .map((s) => ({ ...s, gondermeyen: s.status === 'OPEN' ? depo.sayimGondermeyen(s.id, s.kind === 'RAFSIZ') : [] }));
}

function ozet(d) {
  const sayi = Object.fromEntries(db.all('SELECT status, COUNT(*) AS n FROM count_session WHERE donem=? GROUP BY status', d.id).map((r) => [r.status, r.n]));
  return {
    ...d,
    depoAd: depo.depoAdi(d.depo),
    acik: d.bit === null,
    sayim: Object.values(sayi).reduce((t, n) => t + n, 0) - (sayi.CANCELLED || 0),
    suren: sayi.OPEN || 0,
    bekleyen: sayi.CLOSED || 0,
    onayli: sayi.APPROVED || 0,
    iptal: sayi.CANCELLED || 0,
  };
}

const liste = () => db.all('SELECT * FROM sayim_donem ORDER BY bas DESC, rowid DESC').map(ozet);

/** Dönemin ilerlemesi: kayıtlı stoğu olan raflardan hangileri bu dönemde sayılmadı, kim ne kadar saydı. */
function detay(id) {
  const d = bul(id);
  const sayimlar = db.all("SELECT id, kind FROM count_session WHERE donem=? AND status<>'CANCELLED'", d.id);
  const sayilan = new Set(db.all(
    `SELECT DISTINCT c.shelf FROM count_shelf c JOIN count_session s ON s.id=c.session_id
     WHERE s.donem=? AND s.status<>'CANCELLED' AND NOT EXISTS(SELECT 1 FROM count_product p WHERE p.session_id=s.id)`, d.id).map((r) => r.shelf));
  const stoklu = db.all('SELECT shelf, COUNT(*) AS urun FROM location WHERE depo=? AND qty>0 GROUP BY shelf', d.depo).filter((r) => r.shelf && !r.shelf.startsWith('#') && !depo.ozelRafMi(r.shelf));
  const kalan = d.bit === null ? stoklu.filter((r) => !sayilan.has(r.shelf)).sort((a, b) => a.shelf.localeCompare(b.shelf, 'tr', { numeric: true })) : [];
  const kisiler = db.all(
    `SELECT l.user, COUNT(DISTINCT l.product_id) AS urun, COUNT(DISTINCT l.shelf) AS raf, MAX(l.submitted_at) AS son FROM count_line l JOIN count_session s ON s.id=l.session_id
     WHERE s.donem=? AND s.status<>'CANCELLED' GROUP BY l.user ORDER BY urun DESC`, d.id);
  const urun = db.get("SELECT COUNT(DISTINCT l.product_id) AS n FROM count_line l JOIN count_session s ON s.id=l.session_id WHERE s.donem=? AND s.status<>'CANCELLED'", d.id).n;
  return {
    ...ozet(d),
    rafli: sayimlar.filter((s) => s.kind !== 'RAFSIZ').length,
    rafsiz: sayimlar.filter((s) => s.kind === 'RAFSIZ').length,
    sayilanRaf: sayilan.size,
    kalanRaf: kalan.length,
    kalan: kalan.slice(0, 2000),
    urun,
    kisiler,
  };
}

/** Dönemin birlikte değerlendirilecek sayımları. Raflı ve rafsız sayım toplanmaz; `rafsiz` hangisinin istendiğini söyler. */
function sayimIdleri(id, rafsiz = false) {
  return db.all("SELECT id FROM count_session WHERE donem=? AND status<>'CANCELLED' AND (kind='RAFSIZ')=? ORDER BY created_at, no", bul(id).id, rafsiz ? 1 : 0).map((r) => r.id);
}

/**
 * Yeni dönem açar: depodaki açık dönem biter, hiçbir döneme girmemiş eski sayımlar "Önceki sayımlar" döneminde toplanır. Süren ya da
 * onay bekleyen sayım varken açılmaz; önce onaylanır (index.js, Vega'ya yazmadan).
 */
function ac({ depo: depoNo, ad, kullanici = 'yönetici' } = {}) {
  const d = Number(depoNo);
  const yeniAd = adDuzelt(ad);
  const kalan = bekleyenler(d);
  if (kalan.length) throw hata(`Bu depoda bitmemiş ${kalan.length} sayım var; yeni dönemden önce Onaylandı'ya taşınmalı`, 409);
  const kimlik = () => 'D' + crypto.randomBytes(5).toString('hex');
  const id = kimlik();
  db.tx(() => {
    const t = Date.now();
    db.run('UPDATE sayim_donem SET bit=? WHERE depo=? AND bit IS NULL', t, d);
    const sahipsiz = db.get("SELECT MIN(created_at) AS bas, COUNT(*) AS n FROM count_session WHERE depo=? AND donem=''", d);
    if (sahipsiz.n) {
      const eski = kimlik();
      db.run('INSERT INTO sayim_donem(id, ad, depo, bas, bit, at, kullanici) VALUES(?,?,?,?,?,?,?)', eski, 'Önceki sayımlar', d, Math.min(sahipsiz.bas, t), t, t, kullanici);
      db.run("UPDATE count_session SET donem=? WHERE depo=? AND donem=''", eski, d);
    }
    db.run('INSERT INTO sayim_donem(id, ad, depo, bas, bit, at, kullanici) VALUES(?,?,?,?,NULL,?,?)', id, yeniAd, d, t, t, kullanici);
  });
  log.bilgi(`Sayım dönemi açıldı: ${yeniAd} (${depo.depoAdi(d)})`);
  depo.degisti();
  return ozet(bul(id));
}

function adlandir(id, ad) {
  const d = bul(id);
  db.run('UPDATE sayim_donem SET ad=? WHERE id=?', adDuzelt(ad), d.id);
  depo.degisti();
  return ozet(bul(id));
}

function bitir(id) {
  const d = bul(id);
  if (d.bit !== null) throw hata('Dönem zaten bitmiş');
  db.run('UPDATE sayim_donem SET bit=? WHERE id=?', Date.now(), d.id);
  log.bilgi(`Sayım dönemi bitirildi: ${d.ad} (${depo.depoAdi(d.depo)})`);
  depo.degisti();
  return ozet(bul(id));
}

/** Bitmiş son dönem yeniden açılır; arada yapılmış sayımlar da ona girer. Sonrasında dönem açılmışsa tarihler çakışırdı, açılmaz. */
function yenidenAc(id) {
  const d = bul(id);
  if (d.bit === null) throw hata('Dönem zaten açık');
  const sonraki = db.get('SELECT ad FROM sayim_donem WHERE depo=? AND bas>=? AND id<>?', d.depo, d.bit, d.id);
  if (sonraki) throw hata(`Bu dönemden sonra "${sonraki.ad}" açıldı; eski dönem yeniden açılamaz`);
  db.tx(() => {
    db.run('UPDATE sayim_donem SET bit=NULL WHERE id=?', d.id);
    db.run("UPDATE count_session SET donem=? WHERE depo=? AND donem='' AND created_at>=?", d.id, d.depo, d.bas);
  });
  depo.degisti();
  return ozet(bul(id));
}

/** Yanlışlıkla açılan, içinde hiç sayım olmayan dönem silinir. */
function sil(id) {
  const d = bul(id);
  if (db.get('SELECT 1 FROM count_session WHERE donem=? LIMIT 1', d.id)) throw hata('İçinde sayım olan dönem silinemez');
  db.run('DELETE FROM sayim_donem WHERE id=?', d.id);
  log.bilgi(`Boş sayım dönemi silindi: ${d.ad}`);
  depo.degisti();
  return { ok: true };
}

module.exports = { liste, detay, bekleyenler, sayimIdleri, ac, adlandir, bitir, yenidenAc, sil, acikDonem };

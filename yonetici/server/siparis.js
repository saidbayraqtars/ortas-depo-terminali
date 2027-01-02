// Sipariş hazırlama (v3 Aşama 5, docs/v3-tasarim.md 6).
//
// Akış: açık satış siparişleri kaynaktan (Vega) okunur ve yerel `siparis` / `siparis_satir` tablolarına eşitlenir. Terminal
// listeyi ana verinin başlığında (`orders`) alır, siparişi belge kilidiyle (SIP-<id>) açar, raf sırasıyla toplar ve "Bitir"de
// tek işlem (ORDER_PICK) gönderir. Toplanan mal raf stoğundan düşer (hareket türü SIPARIS). Eksik satır için karar: eksikle kapat
// (satır kapanır) ya da beklet (sipariş açık kalır). "Rafta bulamadım" (B8) rafı sayıma işaretler (raf_uyari).
//
// Kalan miktar: Vega'nın bugünkü kalanı (istenen − sevk edilen, vega.js siparisler). Toplanan ayrıca tutulur; Vega'ya yazım
// (çıkış fişi 33 / fatura 21) ayrı dilimdir, o zamana kadar sipariş "hazır" durumda kalır ve yönetici Vega'da elle işler.
//
// Durumlar: bekliyor (hiç toplanmadı), hazirlaniyor (toplama başladı ya da beklet), hazir (her satır toplandı ya da eksikle
// kapandı), islendi (kaynağa yazıldı; sonraki dilim), iptal (kaynakta kapandı ve burada toplanan yok).
const db = require('./db');
const config = require('./config');
const veriKaynagi = require('./kaynak');
const log = require('./log');

const depo = () => require('./depo');
const EPS = 1e-6;
const now = () => Date.now();
const yuvarla = (x) => Math.round(Number(x) * 10000) / 10000;
const ACIK = ['bekliyor', 'hazirlaniyor', 'hazir'];

let durum = { calisiyor: false, ok: null, hata: null, at: null, sayi: 0, sureMs: null };

function ayar(cfg = config.load()) {
  const s = cfg.siparis || {};
  return {
    // Açıkça açılmadıkça kapalı (eski kurulumun ayarında bölüm yok).
    aktif: s.aktif === true,
    onekler: Array.isArray(s.onekler) ? s.onekler : ['BYS-'],
    gun: Number(s.gun) || 30,
    kismiDahil: Boolean(s.kismiDahil),
    // Yalnız yöneticinin gönderdiği siparişler terminale gider. Ortaş'ta günde ~150 B2B siparişi düşüyor ve çoğunun malı o an zaten
    // hazır, birkaç dakikada faturalanıyor (2027-01-02); hepsi gitse terminal listesi hazırlanmayacak siparişle dolar.
    secimli: s.secimli !== false,
    // Seçimli çalışmada sipariş notunda bu kelime geçen sipariş kendiliğinden terminale gider (boş: kapalı). B2B'de onaylayan yazar.
    notKelime: typeof s.notKelime === 'string' ? s.notKelime.trim() : 'TERMİNAL',
  };
}

/** Özellik çalışıyor mu: ayar açık ve kaynak sipariş okumayı biliyor. */
function acikMi(cfg = config.load()) {
  if (!ayar(cfg).aktif) return false;
  try {
    return Boolean(veriKaynagi.yetenekler(cfg).siparis);
  } catch {
    return false;
  }
}

// ---- Kaynaktan eşitleme --------------------------------------------------------------------

/** Büyük harf, İ/I farksız, yalnız harf ve rakamlar; baştaki ve sondaki boşluk kelime sınırıdır. */
const kelimeler = (x) => ` ${String(x || '').toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;

/**
 * Notta [kelime] tek başına geçiyor mu. Ekli hali sayılmaz: Ortaş'ın eski notlarında "… terminalinden", "… terminalinde" (otobüs
 * terminali) yazıyor.
 */
function nottaVar(not, kelime) {
  const k = kelimeler(kelime);
  return k.trim() !== '' && kelimeler(not).includes(k);
}

/** Gelen siparişleri yerel kayda yazar (tek işlemde). Dönen: { yeni, guncel, kapanan }. Testte doğrudan çağrılır. */
function esitle(gelen, { tamListe = true, bakilan = null } = {}) {
  const t = now();
  const sonuc = { yeni: 0, guncel: 0, kapanan: 0 };
  const { secimli, notKelime } = ayar();
  const nottan = [];
  db.tx(() => {
    const gorulen = new Set();
    for (const o of gelen) {
      gorulen.add(o.ref);
      let s = db.get("SELECT * FROM siparis WHERE kaynak='vega' AND kaynak_ref=?", o.ref);
      if (!s) {
        db.run(
          `INSERT INTO siparis(kaynak, kaynak_ref, kaynak_ind, firma_donem, no, cari, cari_kod, tarih, depo, aciklama, olusma_at, guncelleme_at)
           VALUES('vega',?,?,?,?,?,?,?,?,?,?,?)`,
          o.ref, o.ind ?? null, o.firmaDonem || null, o.no || '', o.cari || '', o.cariNo ?? null, o.tarih ?? null, Number(o.depo), o.aciklama || '', t, t,
        );
        s = db.get("SELECT * FROM siparis WHERE kaynak='vega' AND kaynak_ref=?", o.ref);
        sonuc.yeni++;
      } else {
        db.run(
          `UPDATE siparis SET no=?, cari=?, cari_kod=?, tarih=?, aciklama=?, kaynak_ind=?, kaynak_kapandi_at=NULL,
             durum=CASE WHEN durum='iptal' THEN 'bekliyor' ELSE durum END, iptal_at=CASE WHEN durum='iptal' THEN NULL ELSE iptal_at END
           WHERE id=?`,
          o.no || '', o.cari || '', o.cariNo ?? null, o.tarih ?? null, o.aciklama || '', o.ind ?? null, s.id,
        );
        sonuc.guncel++;
      }
      satirlariYaz(s.id, o.satirlar, t);
      if (secimli && !s.terminale_not && nottaVar(o.not, notKelime)) {
        const r = db.run("UPDATE siparis SET terminale_at=COALESCE(terminale_at, ?), terminale_not=1 WHERE id=? AND durum='bekliyor'", t, s.id);
        if (r.changes) nottan.push(o.no);
      }
    }
    // Listede olmayan açık sipariş: kaynakta kapandı (sevk edildi, iptal edildi) ya da süzgeç dışına çıktı. Tam liste
    // okunduysa ve `bakilan` (bugünkü satırları ayrıca sorulanlar) arasında da yoksa kapanmış sayılır.
    if (tamListe) {
      for (const s of db.all("SELECT id, kaynak_ref, durum FROM siparis WHERE kaynak='vega' AND durum IN ('bekliyor','hazirlaniyor','hazir') AND kaynak_kapandi_at IS NULL")) {
        if (gorulen.has(s.kaynak_ref)) continue;
        if (bakilan && !bakilan.has(s.kaynak_ref)) continue;
        const toplanan = db.get('SELECT COALESCE(SUM(toplanan),0) AS n FROM siparis_satir WHERE siparis_id=?', s.id).n;
        if (toplanan > EPS) db.run('UPDATE siparis SET kaynak_kapandi_at=?, guncelleme_at=? WHERE id=?', t, t, s.id);
        else db.run("UPDATE siparis SET durum='iptal', iptal_at=?, guncelleme_at=?, kilit_at=NULL, kilit_cihaz=NULL WHERE id=?", t, t, s.id);
        sonuc.kapanan++;
      }
    }
  });
  if (nottan.length) log.bilgi(`Sipariş notunda "${notKelime}" yazıyor, terminale gönderildi: ${nottan.join(', ')}`);
  return sonuc;
}

function satirlariYaz(siparisId, satirlar, t) {
  const mevcut = new Map(db.all('SELECT * FROM siparis_satir WHERE siparis_id=?', siparisId).map((r) => [r.kaynak_satir, r]));
  let sira = db.get('SELECT COALESCE(MAX(sira),0) AS n FROM siparis_satir WHERE siparis_id=?', siparisId).n;
  let degisti = false;
  const gorulen = new Set();
  for (const l of satirlar || []) {
    gorulen.add(l.ref);
    const m = mevcut.get(l.ref);
    if (!m) {
      db.run(
        'INSERT INTO siparis_satir(siparis_id, sira, kaynak_satir, product_id, istenen, kalan, ad, kod, birim) VALUES(?,?,?,?,?,?,?,?,?)',
        siparisId, ++sira, l.ref, String(l.stokno), yuvarla(l.istenen), yuvarla(l.kalan), l.ad || '', l.kod || '', l.birim || '',
      );
      degisti = true;
    } else if (Math.abs(m.kalan - l.kalan) > EPS || Math.abs(m.istenen - l.istenen) > EPS || m.product_id !== String(l.stokno) || m.ad !== (l.ad || '')) {
      db.run(
        'UPDATE siparis_satir SET product_id=?, istenen=?, kalan=?, ad=?, kod=?, birim=? WHERE siparis_id=? AND sira=?',
        String(l.stokno), yuvarla(l.istenen), yuvarla(l.kalan), l.ad || '', l.kod || '', l.birim || '', siparisId, m.sira,
      );
      // Vega'da sevk edildi (GIDEN arttı): önce toplanmış mal gitmiş sayılır; sevk bekleyenden düşer, kalanı yeniden toplanır.
      sevkDus(siparisId, m, yuvarla((l.istenen - l.kalan) - (m.istenen - m.kalan)), t);
      degisti = true;
    }
  }
  // Kaynakta artık açık olmayan satır (başkası sevk etti ya da satır silindi): toplanmamışsa silinir, toplanmışsa kalan 0 olur.
  for (const [ref, m] of mevcut) {
    if (gorulen.has(ref)) continue;
    if (m.toplanan > EPS) {
      if (m.kalan > EPS) db.run('UPDATE siparis_satir SET kalan=0 WHERE siparis_id=? AND sira=?', siparisId, m.sira);
      // Satır kaynakta kapandı: kalanın hepsi sevk edildi sayılır (iptal edildiyse yönetici toplamayı geri alıp malı rafına koyar).
      sevkDus(siparisId, m, m.kalan, t);
    } else db.run('DELETE FROM siparis_satir WHERE siparis_id=? AND sira=?', siparisId, m.sira);
    degisti = true;
  }
  if (degisti) db.run('UPDATE siparis SET guncelleme_at=? WHERE id=?', t, siparisId);
  durumHesapla(siparisId);
}

/** Vega'da [miktar] sevk edildi: satırın toplanmış (sevk bekleyen) malından düşülür. */
function sevkDus(siparisId, m, miktar, t) {
  const d = Math.min(m.toplanan, miktar);
  if (!(d > EPS)) return;
  db.run(
    'UPDATE siparis_satir SET toplanan=MAX(0, toplanan-?), sevk_edilen=sevk_edilen+?, sevk_at=? WHERE siparis_id=? AND sira=?',
    yuvarla(d), yuvarla(d), t, siparisId, m.sira,
  );
}

/**
 * Sevk bekleyen: toplanıp raftan düşmüş, Vega'da henüz sevk edilmemiş mal (ürün → miktar), [depoNo] deposunda. Sayımda
 * "olması gereken" stoka eklenir (rafa bekleyen gibi); yoksa sayım bu malı eksik sanıp Vega'dan çıkarır, fatura kesilince ikinci
 * kez düşer. Kaynakta kapanan (sevk edilmiş sayılan) ve Vega'ya işlenen siparişler girmez.
 */
function sevkBekleyen(depoNo) {
  const m = new Map();
  for (const r of db.all(
    `SELECT l.product_id AS pid, SUM(l.toplanan) AS q FROM siparis_satir l JOIN siparis s ON s.id = l.siparis_id
      WHERE s.depo = ? AND s.durum IN ('bekliyor','hazirlaniyor','hazir') AND s.kaynak_kapandi_at IS NULL AND l.toplanan > ?
      GROUP BY l.product_id`,
    Number(depoNo), EPS,
  )) m.set(String(r.pid), yuvarla(r.q));
  return m;
}

/** Ürünün bu depodaki toplanmış malından Vega'da en son ne zaman sevk görüldü (sayım sırasında olduysa fark kesin değildir). */
function sonSevk(depoNo, pid) {
  return db.get(
    'SELECT MAX(l.sevk_at) AS t FROM siparis_satir l JOIN siparis s ON s.id = l.siparis_id WHERE s.depo=? AND l.product_id=?',
    Number(depoNo), String(pid),
  )?.t || null;
}

/** Depodaki bütün ürünler için sonSevk, tek sorguda (çok sayımın birlikte değerlendirilmesi): Map(ürün → an). */
function sonSevkler(depoNo) {
  return new Map(db.all(
    'SELECT l.product_id AS pid, MAX(l.sevk_at) AS t FROM siparis_satir l JOIN siparis s ON s.id = l.siparis_id WHERE s.depo=? AND l.sevk_at IS NOT NULL GROUP BY l.product_id',
    Number(depoNo),
  ).map((r) => [String(r.pid), r.t]));
}

/** Satırlara göre durumu yeniden hesaplar (islendi / iptal dokunulmaz). */
function durumHesapla(id, t = now()) {
  const s = db.get('SELECT durum FROM siparis WHERE id=?', id);
  if (!s || !ACIK.includes(s.durum)) return;
  const satirlar = db.all('SELECT kalan, toplanan, eksik_karar FROM siparis_satir WHERE siparis_id=?', id);
  const toplandi = satirlar.some((l) => l.toplanan > EPS) || satirlar.some((l) => l.eksik_karar);
  const bitti = satirlar.length > 0 && satirlar.every((l) => l.toplanan >= l.kalan - EPS || l.eksik_karar === 'kapat');
  const yeni = bitti && toplandi ? 'hazir' : toplandi ? 'hazirlaniyor' : 'bekliyor';
  if (yeni !== s.durum) {
    db.run('UPDATE siparis SET durum=?, hazir_at=?, guncelleme_at=? WHERE id=?', yeni, yeni === 'hazir' ? t : null, t, id);
  }
}

/** Kaynaktan oku ve eşitle. Vega okumasından sonra (depo.vegaYenile) ve "Yenile" ile çağrılır. */
async function yenile(tetik = 'otomatik') {
  const cfg = config.load();
  if (!acikMi(cfg) || !veriKaynagi.hazirMi(cfg.vega)) return durum;
  if (durum.calisiyor) return durum;
  durum.calisiyor = true;
  const bas = now();
  try {
    const a = ayar(cfg);
    const depolar = depo().depolar().map((d) => Number(d.ind));
    const gelen = await veriKaynagi.siparisler(cfg, { onekler: a.onekler, gun: a.gun, depolar, kismiDahil: a.kismiDahil });
    // Süzgecin (gün penceresi) dışına çıkmış ama burada hâlâ açık siparişler: bugünkü satırları ayrıca sorulur. Hazırlanırken
    // pencereden düşen sipariş kaybolmasın; kaynakta kapanmışsa cevapta olmaz.
    const gelenRef = new Set(gelen.map((o) => o.ref));
    const disarida = db
      .all("SELECT kaynak_ref, kaynak_ind FROM siparis WHERE kaynak='vega' AND durum IN ('bekliyor','hazirlaniyor','hazir') AND kaynak_kapandi_at IS NULL")
      .filter((s) => !gelenRef.has(s.kaynak_ref) && s.kaynak_ind);
    let ek = [];
    if (disarida.length) {
      ek = (await veriKaynagi.siparisSatirlari(cfg, { indler: disarida.map((s) => s.kaynak_ind), kismiDahil: true }))
        .filter((o) => disarida.some((s) => s.kaynak_ref === o.ref));
    }
    const r = esitle([...gelen, ...ek]);
    durum = { calisiyor: false, ok: true, hata: null, at: now(), sayi: gelen.length, sureMs: now() - bas };
    if (r.yeni || r.kapanan || tetik === 'elle') log.bilgi(`Siparişler okundu (${tetik}): ${gelen.length} açık, ${r.yeni} yeni, ${r.kapanan} kaynakta kapandı`);
    depo().degisti();
  } catch (e) {
    durum = { ...durum, calisiyor: false, ok: false, hata: e.message, sureMs: now() - bas };
    log.hata('Siparişler okunamadı', e);
  }
  return durum;
}

// ---- Terminal ------------------------------------------------------------------------------

/** Ana veri başlığındaki `orders`: kullanılan depolardaki açık (bekliyor, hazırlanıyor) siparişler ve satırları. */
/** Terminale: depo → ürün → sevk bekleyen (toplanmış, Vega'da sevk edilmemiş). Rafa Kaldır bunu "belgesiz stok" saymasın diye. */
function sevkBekleyenTerminal() {
  const out = {};
  for (const r of db.all(
    `SELECT s.depo AS depo, l.product_id AS pid, SUM(l.toplanan) AS q FROM siparis_satir l JOIN siparis s ON s.id = l.siparis_id
      WHERE s.durum IN ('bekliyor','hazirlaniyor','hazir') AND s.kaynak_kapandi_at IS NULL AND l.toplanan > ?
      GROUP BY s.depo, l.product_id`,
    EPS,
  )) (out[r.depo] ||= {})[r.pid] = yuvarla(r.q);
  return out;
}

function terminalGorunumu(cfg = config.load()) {
  const awaiting = sevkBekleyenTerminal();
  const g = terminalListesi(cfg);
  return Object.keys(awaiting).length ? { ...g, awaiting } : g;
}

/** Sipariş terminale gider mi: seçimli çalışmada yönetici göndermiş ya da toplamasına başlanmış olmalı. */
const terminaldeMi = (s, secimli) => !secimli || Boolean(s.terminale_at) || s.durum === 'hazirlaniyor';

function terminalListesi(cfg) {
  if (!acikMi(cfg)) return { on: false };
  const { secimli } = ayar(cfg);
  const depolar = new Set(depo().depolar().map((d) => Number(d.ind)));
  const siparisler = db.all(
    "SELECT * FROM siparis WHERE durum IN ('bekliyor','hazirlaniyor') AND kaynak_kapandi_at IS NULL ORDER BY COALESCE(tarih, olusma_at), id",
  ).filter((s) => depolar.has(Number(s.depo)) && terminaldeMi(s, secimli));
  if (!siparisler.length) return { on: true, list: [] };
  const satirlar = new Map();
  for (const l of db.all(
    `SELECT l.* FROM siparis_satir l JOIN siparis s ON s.id=l.siparis_id
     WHERE s.durum IN ('bekliyor','hazirlaniyor') AND s.kaynak_kapandi_at IS NULL ORDER BY l.siparis_id, l.sira`,
  )) {
    if (!satirlar.has(l.siparis_id)) satirlar.set(l.siparis_id, []);
    satirlar.get(l.siparis_id).push(l);
  }
  return {
    on: true,
    list: siparisler.map((s) => ({
      id: s.id,
      no: s.no,
      customer: s.cari,
      date: s.tarih || s.olusma_at,
      depot: s.depo,
      status: s.durum,
      picker: s.hazirlayan || '',
      ...(s.aciklama ? { note: s.aciklama } : {}),
      lines: (satirlar.get(s.id) || [])
        .filter((l) => l.kalan > EPS || l.toplanan > EPS)
        .map((l) => ({
          line: l.sira,
          productId: l.product_id,
          name: l.ad,
          code: l.kod,
          unit: l.birim,
          qty: l.kalan,
          picked: l.toplanan,
          ...(l.eksik_karar ? { decision: l.eksik_karar } : {}),
        })),
    })).filter((s) => s.lines.length),
  };
}

/**
 * ORDER_PICK (depo.islemUygula içinden, tek SQLite işleminde). payload:
 *   orderId, depot, picks: [{ line, productId, shelf, qty }], decisions: [{ line, decision: 'kapat'|'beklet' }],
 *   notFound: [{ line, productId, shelf }]
 * Sunucu toplananı istenenden fazla kabul etmez; raf stoğu sıfırda kesilir (terminalin gördüğü stok eskiyse eksiye düşmez).
 */
function uygula(op, p, h, { Ret, bilinen, yetkiDenetle }) {
  const id = Number(p.orderId);
  const s = Number.isInteger(id) ? db.get('SELECT * FROM siparis WHERE id=?', id) : null;
  if (!s) throw new Ret('Sipariş bulunamadı. Listeyi yenileyin.');
  if (s.durum === 'islendi') throw new Ret(`${s.no} Vega'ya işlenmiş; yeniden toplanamaz.`);
  if (s.durum === 'iptal') throw new Ret(`${s.no} Vega'da kapanmış ya da iptal edilmiş.`);
  const d = depo();
  yetkiDenetle(null, s.depo);
  const satir = (no) => db.get('SELECT * FROM siparis_satir WHERE siparis_id=? AND sira=?', id, Number(no));
  const ref = `SIP ${s.no}`.slice(0, 120);
  for (const k of Array.isArray(p.picks) ? p.picks : []) {
    const qty = yuvarla(k.qty);
    if (!(qty > 0)) throw new Ret('Miktar sıfırdan büyük olmalı');
    const l = satir(k.line);
    if (!l) throw new Ret('Sipariş satırı bulunamadı. Listeyi yenileyin.');
    const pid = String(k.productId || l.product_id);
    if (pid !== l.product_id) throw new Ret('Okutulan ürün bu sipariş satırında yok.');
    bilinen(pid);
    const shelf = d.rafKodu(k.shelf);
    if (!shelf) throw new Ret('Raf yok');
    if (l.toplanan + qty > l.kalan + EPS) throw new Ret(`${l.ad || pid}: siparişte ${l.kalan} isteniyor, ${l.toplanan + qty} toplanamaz.`);
    let hareketId = null;
    if (d.ozelRafMi(shelf)) {
      // Özel raf (SIPARIS SATIS): mal zaten sipariş hazırlığına ayrılmıştı, rafta stok tutulmaz.
    } else {
      yetkiDenetle(null, s.depo, shelf);
      const once = d.miktar(s.depo, pid, shelf);
      d.miktarEkle(s.depo, pid, shelf, -qty, { ...h, kind: 'SIPARIS', ref });
      hareketId = db.get('SELECT MAX(id) AS id FROM movement WHERE op_id=?', h.opId)?.id ?? null;
      if (d.miktar(s.depo, pid, shelf) <= EPS) d.rafBosaldi(s.depo, pid, shelf, once);
    }
    db.run(
      'INSERT INTO siparis_toplama(siparis_id, sira, product_id, shelf, adet, ts, fiili_ts, user, device, op_id, movement_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id, l.sira, pid, shelf, qty, h.ts, h.fiili, h.user, h.device, h.opId, hareketId,
    );
    db.run('UPDATE siparis_satir SET toplanan=toplanan+? WHERE siparis_id=? AND sira=?', qty, id, l.sira);
  }
  for (const n of Array.isArray(p.notFound) ? p.notFound : []) {
    const shelf = d.rafKodu(n.shelf);
    const l = satir(n.line);
    if (!shelf || !l) continue;
    db.run(
      'INSERT INTO raf_uyari(depo, shelf, product_id, neden, ref, user, device, op_id, at) VALUES(?,?,?,?,?,?,?,?,?)',
      s.depo, shelf, l.product_id, 'Rafta bulunamadı', `SIP ${s.no}`, h.user, h.device, h.opId, h.ts,
    );
  }
  for (const k of Array.isArray(p.decisions) ? p.decisions : []) {
    const karar = ['kapat', 'beklet'].includes(k.decision) ? k.decision : '';
    if (satir(k.line)) db.run('UPDATE siparis_satir SET eksik_karar=? WHERE siparis_id=? AND sira=?', karar, id, Number(k.line));
  }
  db.run('UPDATE siparis SET hazirlayan=?, guncelleme_at=? WHERE id=?', h.user || s.hazirlayan, h.ts, id);
  durumHesapla(id, h.ts);
}

// ---- Yönetici ------------------------------------------------------------------------------

function ozetSatiri(s, l, secimli = ayar().secimli) {
  const kalem = l.length;
  const istenen = l.reduce((a, x) => a + x.kalan, 0);
  const toplanan = l.reduce((a, x) => a + Math.min(x.toplanan, Math.max(x.kalan, x.toplanan)), 0);
  const eksik = l.filter((x) => x.eksik_karar === 'kapat' && x.toplanan < x.kalan - EPS).length;
  return {
    id: s.id,
    no: s.no,
    cari: s.cari,
    tarih: s.tarih,
    depo: s.depo,
    depoAd: depo().depoAdi(s.depo),
    durum: s.durum,
    hazirlayan: s.hazirlayan || '',
    kaynakKapandi: Boolean(s.kaynak_kapandi_at),
    terminalde: ['bekliyor', 'hazirlaniyor'].includes(s.durum) && !s.kaynak_kapandi_at && terminaldeMi(s, secimli),
    kalem,
    istenen: yuvarla(istenen),
    toplanan: yuvarla(toplanan),
    eksik,
    guncelleme: s.guncelleme_at,
    hazirAt: s.hazir_at,
  };
}

/** Yönetici listesi: açık olanlar (bekliyor, hazırlanıyor, hazır) ve son 7 günde işlenen/kapananlar. */
function liste({ durum: suz = '' } = {}) {
  const sinir = now() - 7 * 86400000;
  const siparisler = db.all(
    `SELECT * FROM siparis WHERE durum IN ('bekliyor','hazirlaniyor','hazir') OR guncelleme_at >= ? ORDER BY COALESCE(tarih, olusma_at) DESC, id DESC`,
    sinir,
  );
  const satirlar = new Map();
  for (const l of db.all('SELECT siparis_id, kalan, toplanan, eksik_karar FROM siparis_satir')) {
    if (!satirlar.has(l.siparis_id)) satirlar.set(l.siparis_id, []);
    satirlar.get(l.siparis_id).push(l);
  }
  const { secimli } = ayar();
  const hepsi = siparisler.map((s) => ozetSatiri(s, satirlar.get(s.id) || [], secimli));
  const sayilar = { bekliyor: 0, hazirlaniyor: 0, hazir: 0 };
  for (const x of hepsi) if (x.durum in sayilar) sayilar[x.durum]++;
  return {
    durum: { ...durum, acik: acikMi(), secimli },
    sayilar,
    siparisler: suz ? hepsi.filter((x) => x.durum === suz) : hepsi,
  };
}

/** Bir ürünün bu depodaki rafları (stoklu olanlar önce, raf koduna göre) ve adresleri. */
function urunRaflari(depoNo, pid) {
  const stoklu = db.all('SELECT shelf, qty FROM location WHERE depo=? AND product_id=? AND qty > 0 ORDER BY shelf', depoNo, pid);
  const adres = depo().zimmetler(depoNo, pid).map((z) => z.shelf).filter((x) => !stoklu.some((r) => r.shelf === x));
  return [...stoklu.map((r) => ({ raf: r.shelf, miktar: r.qty })), ...adres.map((raf) => ({ raf, miktar: 0 }))];
}

function detay(id) {
  const s = db.get('SELECT * FROM siparis WHERE id=?', Number(id));
  if (!s) throw Object.assign(new Error('Sipariş bulunamadı'), { status: 404 });
  const l = db.all('SELECT * FROM siparis_satir WHERE siparis_id=? ORDER BY sira', s.id);
  const toplama = db.all('SELECT * FROM siparis_toplama WHERE siparis_id=? ORDER BY ts', s.id);
  const uyari = db.all("SELECT * FROM raf_uyari WHERE ref=? AND depo=? ORDER BY at DESC", `SIP ${s.no}`, s.depo);
  const kilit = require('./kilit').liste().find((k) => k.id === `SIP-${s.id}`) || null;
  const satirlar = l.map((x) => {
    const raflar = urunRaflari(s.depo, x.product_id);
    return {
      sira: x.sira,
      productId: x.product_id,
      ad: x.ad || depo().urunAdi(x.product_id),
      kod: x.kod,
      birim: x.birim,
      istenen: x.istenen,
      kalan: x.kalan,
      toplanan: x.toplanan,
      sevkEdilen: x.sevk_edilen || 0,
      // Kart terminal ana verisinde yok (Vega'da silinmiş DELETED=1 ya da başka firmanın): barkodu terminalde okutulamaz.
      kartYok: !depo().urun(x.product_id),
      eksikKarar: x.eksik_karar,
      raf: raflar[0]?.raf || '',
      raflar,
      toplama: toplama.filter((t) => t.sira === x.sira).map((t) => ({ id: t.id, raf: t.shelf, adet: t.adet, user: t.user, device: t.device, ts: t.ts, geri: Boolean(t.geri_at) })),
    };
  });
  return {
    ...ozetSatiri(s, l),
    aciklama: s.aciklama,
    secimli: ayar().secimli,
    nottan: Boolean(s.terminale_not),
    kaynakRef: s.kaynak_ref,
    kilit: kilit ? { user: kilit.user, device: kilit.device, at: kilit.since } : null,
    basladi: toplama.length ? toplama[0].ts : null,
    satirlar,
    uyarilar: uyari.map((u) => ({ id: u.id, raf: u.shelf, productId: u.product_id, neden: u.neden, user: u.user, at: u.at, cozuldu: Boolean(u.cozum_at) })),
    vegayaIsle: { acik: false, neden: "Vega'ya çıkış fişi yazımı sonraki dilimde açılacak; şimdilik siparişi Vega'da elle işleyin." },
  };
}

function bul(id) {
  const s = db.get('SELECT * FROM siparis WHERE id=?', Number(id));
  if (!s) throw Object.assign(new Error('Sipariş bulunamadı'), { status: 404 });
  if (!ACIK.includes(s.durum)) throw Object.assign(new Error(`Sipariş ${s.durum === 'islendi' ? "Vega'ya işlenmiş" : 'kapanmış'}; değiştirilemez`), { status: 409 });
  return s;
}

/** Siparişi terminale gönderir ya da (toplanmasına başlanmadıysa) geri çeker. Yalnız seçimli çalışmada anlamlıdır. */
function terminale(id, gonder, kim = 'yönetici') {
  const s = bul(id);
  const hata = (m) => Object.assign(new Error(m), { status: 409 });
  if (gonder) {
    if (s.kaynak_kapandi_at) throw hata(`${s.no} Vega'da kapanmış; terminale gönderilemez.`);
    if (s.durum === 'hazir') throw hata(`${s.no} zaten hazırlanmış.`);
  } else {
    if (s.durum !== 'bekliyor') throw hata(`${s.no} toplanmaya başlanmış; terminalden çekilemez.`);
    const k = require('./kilit').liste().find((x) => x.id === `SIP-${s.id}`);
    if (k) throw hata(`${s.no} şu an terminalde açık (${k.user || k.device}); önce oradan çıkılmalı.`);
  }
  db.run('UPDATE siparis SET terminale_at=?, guncelleme_at=? WHERE id=?', gonder ? now() : null, now(), s.id);
  log.bilgi(`Sipariş ${s.no} ${gonder ? 'terminale gönderildi' : 'terminalden çekildi'} · ${kim}`);
  depo().degisti();
  return detay(s.id);
}

/** Toplanmamış kalan her satıra karar yazar. kapat: sipariş hazır olur; beklet: açık kalır. */
function eksikKarar(id, karar, kim = 'yönetici') {
  const s = bul(id);
  db.tx(() => {
    db.run(
      `UPDATE siparis_satir SET eksik_karar=? WHERE siparis_id=? AND toplanan < kalan - ${EPS}`,
      karar, s.id,
    );
    db.run('UPDATE siparis SET guncelleme_at=? WHERE id=?', now(), s.id);
    durumHesapla(s.id);
  });
  log.bilgi(`Sipariş ${s.no}: eksik satırlar ${karar === 'kapat' ? 'eksikle kapatıldı' : 'bekletildi'} · ${kim}`);
  depo().degisti();
  return detay(s.id);
}

/** Hazır siparişi yeniden toplamaya açar (eksikle kapat kararları silinir). */
function yenidenAc(id, kim = 'yönetici') {
  const s = bul(id);
  db.tx(() => {
    db.run("UPDATE siparis_satir SET eksik_karar='' WHERE siparis_id=?", s.id);
    db.run('UPDATE siparis SET guncelleme_at=? WHERE id=?', now(), s.id);
    durumHesapla(s.id);
  });
  log.bilgi(`Sipariş ${s.no} yeniden toplamaya açıldı · ${kim}`);
  depo().degisti();
  return detay(s.id);
}

/** Bir toplama kaydını geri alır: mal rafa döner, satırın toplananı azalır. */
function toplamaGeriAl(toplamaId, kim = 'yönetici') {
  const t = db.get('SELECT * FROM siparis_toplama WHERE id=?', Number(toplamaId));
  if (!t) throw Object.assign(new Error('Toplama kaydı bulunamadı'), { status: 404 });
  if (t.geri_at) throw Object.assign(new Error('Bu toplama zaten geri alınmış'), { status: 409 });
  const s = bul(t.siparis_id);
  const l = db.get('SELECT toplanan FROM siparis_satir WHERE siparis_id=? AND sira=?', s.id, t.sira);
  if (!l || l.toplanan < t.adet - EPS) {
    throw Object.assign(new Error("Bu toplamanın bir kısmı Vega'da sevk edildi; geri alınamaz. Mal geri geldiyse rafa kaldırın."), { status: 409 });
  }
  const d = depo();
  db.tx(() => {
    if (!d.ozelRafMi(t.shelf)) {
      if (!d.rafVarMi(s.depo, t.shelf)) d.rafEkle(s.depo, t.shelf, { source: 'ADMIN', note: 'Sipariş toplaması geri alındı' });
      d.miktarEkle(s.depo, t.product_id, t.shelf, t.adet, { ts: now(), kind: 'SIPARIS_GERI', ref: `SIP ${s.no}`, user: kim });
      d.terminalZimmet(s.depo, t.product_id, t.shelf);
    }
    db.run('UPDATE siparis_toplama SET geri_at=?, geri_user=? WHERE id=?', now(), kim, t.id);
    db.run('UPDATE siparis_satir SET toplanan=MAX(0, toplanan-?) WHERE siparis_id=? AND sira=?', t.adet, s.id, t.sira);
    db.run('UPDATE siparis SET guncelleme_at=? WHERE id=?', now(), s.id);
    durumHesapla(s.id);
  });
  log.bilgi(`Sipariş ${s.no}: ${t.shelf} rafından ${t.adet} toplama geri alındı · ${kim}`);
  d.degisti();
  return detay(s.id);
}

/** Raf uyarısını (Rafta bulamadım) çözüldü say. */
function uyariCoz(uyariId, kim = 'yönetici') {
  const r = db.run('UPDATE raf_uyari SET cozum_at=?, cozum_user=? WHERE id=? AND cozum_at IS NULL', now(), kim, Number(uyariId));
  if (!r.changes) throw Object.assign(new Error('Uyarı bulunamadı ya da zaten çözülmüş'), { status: 404 });
  return { ok: true };
}

/** Açık raf uyarıları (sayıma işaretli raflar). */
function rafUyarilari(depoNo = null) {
  return db
    .all(`SELECT * FROM raf_uyari WHERE cozum_at IS NULL ${depoNo ? 'AND depo=?' : ''} ORDER BY at DESC`, ...(depoNo ? [depoNo] : []))
    .map((u) => ({ id: u.id, depo: u.depo, raf: u.shelf, productId: u.product_id, ad: depo().urunAdi(u.product_id), neden: u.neden, ref: u.ref, user: u.user, at: u.at }));
}

/** Hazırlama fişi için veri (raf sırasına göre). */
function fisVerisi(id) {
  const d = detay(id);
  const satirlar = [...d.satirlar].sort((a, b) => (a.raf || '~').localeCompare(b.raf || '~', 'tr') || a.sira - b.sira);
  return { ...d, satirlar };
}

module.exports = { nottaVar, sevkBekleyen, sonSevk, sonSevkler,
  ayar, acikMi, esitle, yenile, terminalGorunumu, uygula, liste, detay, eksikKarar, yenidenAc, terminale, toplamaGeriAl, uyariCoz, rafUyarilari, fisVerisi,
  durum: () => durum,
  _durumHesapla: durumHesapla,
};

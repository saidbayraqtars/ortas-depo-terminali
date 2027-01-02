// Yedeğin Vega bölümü (Said, 2027-01-02: "yedeği aldığımız zaman aklımızda soru işareti kalmamalı").
//
// Program yedeği eskiden Vega'dan yalnız son okunan stoğu taşıyordu: yazılan fiş Vega'da duruyor mu, sonradan ne satıldı, yedekten
// anlaşılmıyordu. Artık yedek dosyasına (çalışan veritabanına değil) Vega'nın o anki kayıtları da konur ve programın yazdığı her fiş
// bunlarla karşılaştırılır:
//   vy_bilgi     okuma zamanı, dönemler, sonuç             vy_donem    okunan dönemler (aktif / önceki)
//   vy_depo      depolar                                   vy_kart     bütün kartlar: kod, durum, silinmiş, tip, raf alanı
//   vy_hareket   depo envanterinin bütün satırları         vy_stok     (görünüm) dönem + depo + ürün toplamı
//   vy_belge     sayım (93/94) ve depo hareket başlıkları  vy_satir    sayım fişi satırları
//   vy_denetim   karşılaştırma: yazılan her satırın sonucu
// Vega'ya yalnız SELECT gider. Firma (müşteri) adı, fiyat ve tutar alınmaz.
const { DatabaseSync } = require('node:sqlite');
const donem = require('./donem');
const { BELGE_TURU } = require('./belgeturu');

const EPS = 0.0001;
const yuvarla = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

const TABLOLAR = {
  vy_donem: ['ind', 'yil', 'rol'],
  vy_depo: ['ind', 'ad'],
  vy_kart: ['ind', 'kod', 'durum', 'silinmis', 'tip', 'raf'],
  vy_hareket: ['donem', 'ind', 'stokno', 'depo', 'miktar', 'tip', 'belge_ind', 'tarih', 'zaman'],
  vy_belge: ['donem', 'tip', 'ind', 'belge_no', 'tarih', 'depo', 'karsi_depo', 'aciklama', 'kayit'],
  vy_satir: ['donem', 'tip', 'belge_ind', 'stokno', 'miktar'],
};

const SEMA = `
  CREATE TABLE vy_bilgi(key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE vy_donem(ind INTEGER PRIMARY KEY, yil INTEGER, rol TEXT);
  CREATE TABLE vy_depo(ind INTEGER PRIMARY KEY, ad TEXT);
  CREATE TABLE vy_kart(ind INTEGER PRIMARY KEY, kod TEXT, durum INTEGER, silinmis INTEGER, tip INTEGER, raf TEXT);
  CREATE TABLE vy_hareket(donem INTEGER, ind INTEGER, stokno INTEGER, depo INTEGER, miktar REAL, tip INTEGER, belge_ind INTEGER, tarih TEXT, zaman TEXT);
  CREATE TABLE vy_belge(donem INTEGER, tip INTEGER, ind INTEGER, belge_no TEXT, tarih TEXT, depo INTEGER, karsi_depo INTEGER, aciklama TEXT, kayit TEXT);
  CREATE TABLE vy_satir(donem INTEGER, tip INTEGER, belge_ind INTEGER, stokno INTEGER, miktar REAL);
  CREATE VIEW vy_stok AS SELECT donem, depo, stokno, SUM(miktar) AS miktar, COUNT(*) AS satir FROM vy_hareket WHERE tip<>67 GROUP BY donem, depo, stokno;
  CREATE TABLE vy_denetim(
    kaynak TEXT, belge_no TEXT, at INTEGER, depo INTEGER, stokno INTEGER, kod TEXT, sayilan REAL, once REAL, fark REAL, hedef REAL,
    sonra REAL, beklenen REAL, vega REAL, durum TEXT, aciklama TEXT
  );`;

const DURUM = {
  FIS_YOK: "Fiş Vega'da yok",
  SATIR_FARKLI: 'Fişteki miktar farklı',
  STOK_TUTMUYOR: 'Stok tutmuyor',
  PROGRAMDA_YOK: 'Fiş programda kayıtlı değil',
  IPTAL_SAYIM: 'İptal edilen sayımın fişi',
  SAYIM_FARKLI: 'Yazılan, sayılandan farklı',
  TRANSFER_DEGISMIS: "Transfer Vega'da değiştirilmiş",
  TAMAM: 'Tamam',
};
const SORUN = ['FIS_YOK', 'SATIR_FARKLI', 'STOK_TUTMUYOR', 'PROGRAMDA_YOK'];
const BAK = ['IPTAL_SAYIM', 'SAYIM_FARKLI', 'TRANSFER_DEGISMIS'];

const fisDonemi = (firmaDonem) => Number(/D(\d+)$/.exec(String(firmaDonem || ''))?.[1]) || null;
const coz = (j) => { try { return j ? JSON.parse(j) : null; } catch { return null; } };

/** Programın Vega'ya yazdığı, geri alınmamış sayım satırları. Aynı fiş birden çok kayıtta durabilir (yerine geçilen karar): bir kez alınır. */
function yazilanlar(d) {
  const sayim = new Map(d.prepare('SELECT id, no, depo, status, closed_at FROM count_session').all().map((s) => [s.id, s]));
  const out = new Map();
  const ekle = (belge, ek) => {
    const docs = belge?.docs || [];
    const lines = belge?.lines || [];
    // Satır düzeltmesi birikir (her yazım bir fiş, bir satır): sırayla eşleşir. Toplu yazımda artı satırlar giriş, eksiler çıkış fişindedir.
    const sirayla = docs.length === lines.length && lines.every((l) => l.stokno === lines[0].stokno);
    lines.forEach((l, i) => {
      const doc = sirayla ? docs[i] : docs.find((x) => Boolean(x.giris) === l.fark > 0);
      if (!doc) return;
      const k = `${doc.firmaDonem}|${doc.tip}|${doc.ind}|${l.stokno}`;
      const sonuncu = i === lines.length - 1 || !sirayla;
      if (!out.has(k)) out.set(k, { ...ek, sayilan: sonuncu ? ek.sayilan(String(l.stokno)) : null, doc, donem: fisDonemi(doc.firmaDonem), stokno: Number(l.stokno), once: l.once, hedef: l.hedef, fark: l.fark });
    });
  };
  const topla = d.prepare('SELECT SUM(counted) AS q FROM count_line WHERE session_id=? AND product_id=?');
  for (const b of d.prepare('SELECT * FROM sayim_birlesim WHERE geri_at IS NULL').all()) {
    const ids = coz(b.sayimlar) || [];
    const u = new Map((coz(b.urunler) || []).map((x) => [String(x.id), x.sayilan]));
    ekle(coz(b.belge), { kaynak: b.no, at: b.at, depo: b.depo, ids, iptal: ids.length > 0 && ids.every((i) => sayim.get(i)?.status === 'CANCELLED'), sayilan: (p) => u.get(p) ?? null });
    for (const k of coz(b.eski) || []) karar(k);
  }
  function karar(k) {
    const s = sayim.get(k.session_id);
    if (k.belge && s) ekle(coz(k.belge), { kaynak: s.no, at: k.at, depo: s.depo, ids: [s.id], iptal: s.status === 'CANCELLED', sayilan: () => k.sayilan });
  }
  d.prepare("SELECT * FROM count_karar WHERE belge IS NOT NULL AND karar='DUZELTME'").all().forEach(karar);
  for (const s of d.prepare('SELECT * FROM count_session WHERE vega_docs IS NOT NULL').all()) {
    ekle(coz(s.vega_docs), { kaynak: s.no, at: s.vega_written_at, depo: s.depo, ids: [s.id], iptal: s.status === 'CANCELLED', sayilan: (p) => topla.get(s.id, p)?.q ?? null });
  }
  return [...out.values()];
}

/**
 * Yazılanları yedekteki Vega kayıtlarıyla karşılaştırır, vy_denetim'i doldurur. `grup(depo)`: depoyla birlikte okunan bekleme depoları.
 * Bir ürünün son fişinden sonra: beklenen = fişin bıraktığı stok + sonraki Vega hareketleri. Vega'daki stok buna eşit değilse geçmişe dönük
 * bir kayıt girilmiş, silinmiş ya da yıl devri farklı yapılmıştır.
 */
function denetle(d, { grup = (x) => [x] } = {}) {
  const bilgi = Object.fromEntries(d.prepare('SELECT key, value FROM vy_bilgi').all().map((r) => [r.key, r.value]));
  const donemler = d.prepare('SELECT * FROM vy_donem').all();
  const aktif = donemler.find((x) => x.rol === 'aktif');
  const onceki = donemler.find((x) => x.rol === 'onceki') || null;
  const yil = new Map(donemler.map((x) => [x.ind, x.yil]));
  const birlesik = bilgi.birlesik === '1';
  const yb = `${aktif.yil}-01-01`;
  const kod = d.prepare('SELECT kod FROM vy_kart WHERE ind=?');
  const urunHareket = d.prepare('SELECT * FROM vy_hareket WHERE stokno=? AND tip<>67 ORDER BY donem, ind');
  const baslik = d.prepare('SELECT belge_no FROM vy_belge WHERE donem=? AND tip=? AND ind=?');
  const fisSatir = d.prepare('SELECT SUM(miktar) AS q FROM vy_satir WHERE donem=? AND tip=? AND belge_ind=? AND stokno=?');
  const filigran = d.prepare('SELECT ind FROM vega_filigran WHERE at<=? ORDER BY at DESC LIMIT 1');
  const yaz = d.prepare('INSERT INTO vy_denetim VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const sonuclar = [];
  const ekle = (x) => sonuclar.push({ sayilan: null, once: null, fark: null, hedef: null, sonra: null, beklenen: null, vega: null, aciklama: '', ...x, kod: x.stokno ? kod.get(x.stokno)?.kod || String(x.stokno) : '' });

  const sira = (h) => donem.siraNo(yil.get(h.donem), h.ind);
  const urunler = new Map();
  const bilinen = new Set();
  for (const y of yazilanlar(d)) {
    bilinen.add(`${y.donem}|${y.doc.tip}|${y.doc.ind}`);
    const k = `${y.depo}|${y.stokno}`;
    if (!urunler.has(k)) urunler.set(k, []);
    urunler.get(k).push(y);
  }
  // Sayımı programdan silinmiş fiş (sayimsil.js) bilerek Vega'da bırakılmıştır, sorun değildir.
  for (const f of d.prepare('SELECT firma_donem, tip, ind FROM silinen_fis').all()) bilinen.add(`${fisDonemi(f.firma_donem)}|${f.tip}|${f.ind}`);

  for (const liste of urunler.values()) {
    const { stokno, depo } = liste[0];
    const depolar = new Set(grup(depo).map(Number));
    const hareket = urunHareket.all(stokno).filter((h) => depolar.has(h.depo));
    // Yıl devri satırları mal hareketi değildir (donem.js). Depo bazında: eski bakiye, açılış, 1 Ocak fişleri.
    const acilisMi = (h) => h.donem === aktif.ind && aktif.yil > donem.ESKI_YIL && h.tarih < yb && [32, 33, 90, 103, 104].includes(h.tip);
    const ocak1Mi = (h) => h.donem === aktif.ind && aktif.yil > donem.ESKI_YIL && h.tarih === yb && [32, 33].includes(h.tip);
    const devir = new Map([...depolar].map((x) => [x, { depo: x, eski: 0, acilis: 0, acilisAdet: 0, ocak1: 0, yeni: 0 }]));
    for (const h of hareket) {
      const x = devir.get(h.depo);
      if (onceki && h.donem === onceki.ind) x.eski += h.miktar;
      if (h.donem !== aktif.ind) continue;
      x.yeni += h.miktar;
      if (acilisMi(h)) { x.acilis += h.miktar; if ([32, 33].includes(h.tip)) x.acilisAdet++; }
      if (ocak1Mi(h)) x.ocak1 += h.miktar;
    }
    for (const x of devir.values()) for (const a of ['eski', 'acilis', 'ocak1', 'yeni']) x[a] = yuvarla(x[a]);
    const acildi = (x) => x.acilisAdet > 0 || donem.ocak1Acilis(x);
    const vega = yuvarla([...devir.values()].reduce((t, x) => t + x.yeni + (birlesik && onceki && !acildi(x) ? x.eski : 0), 0));
    const mal = hareket.filter((h) => !acilisMi(h) && !(ocak1Mi(h) && donem.ocak1Acilis(devir.get(h.depo))));

    for (const y of liste) {
      const kendi = hareket.filter((h) => h.donem === y.donem && h.tip === y.doc.tip && h.belge_ind === y.doc.ind);
      y.sira = kendi.length ? Math.max(...kendi.map(sira)) : null;
      y.miktar = yuvarla(kendi.reduce((t, h) => t + h.miktar, 0));
    }
    liste.sort((a, b) => (a.sira ?? 0) - (b.sira ?? 0) || a.at - b.at);
    const son = liste[liste.length - 1];
    liste.forEach((y, i) => {
      const r = { kaynak: y.kaynak, belge_no: y.doc.belgeNo, at: y.at, depo, stokno, sayilan: y.sayilan, once: y.once, fark: y.fark, hedef: y.hedef, vega };
      if (!yil.has(y.donem)) return ekle({ ...r, durum: 'FIS_YOK', aciklama: `${y.doc.firmaDonem} dönemi okunamadı` });
      const b = baslik.get(y.donem, y.doc.tip, y.doc.ind);
      if (!b || String(b.belge_no) !== String(y.doc.belgeNo) || y.sira === null) return ekle({ ...r, durum: 'FIS_YOK', aciklama: b ? (y.sira === null ? 'Fişte bu ürünün satırı yok' : `Vega'daki numara ${b.belge_no}`) : 'Silinmiş olabilir' });
      const satir = yuvarla((fisSatir.get(y.donem, y.doc.tip, y.doc.ind, stokno)?.q || 0) * (y.doc.giris ? 1 : -1));
      if (Math.abs(y.miktar - y.fark) > EPS || Math.abs(satir - y.fark) > EPS) return ekle({ ...r, durum: 'SATIR_FARKLI', aciklama: `Program ${y.fark}, Vega fişi ${satir}, stok kaydı ${y.miktar}` });
      if (i < liste.length - 1) return ekle({ ...r, durum: 'TAMAM', aciklama: `Sonra yeniden sayıldı (${son.kaynak})` });

      const sonraki = mal.filter((h) => sira(h) > y.sira);
      const sonra = yuvarla(sonraki.reduce((t, h) => t + h.miktar, 0));
      const beklenen = yuvarla(y.hedef + sonra);
      const tur = new Map();
      for (const h of sonraki) tur.set(h.tip, yuvarla((tur.get(h.tip) || 0) + h.miktar));
      const neler = [...tur].filter(([, q]) => q).map(([t, q]) => `${BELGE_TURU[t] || `Belge türü ${t}`} ${q > 0 ? '+' : ''}${q}`).join(', ');
      const ek = { ...r, sonra, beklenen };
      if (Math.abs(vega - beklenen) > EPS) {
        const tasinan = [...devir.values()].reduce((t, x) => t + (x.acilisAdet > 0 ? x.acilis : donem.ocak1Acilis(x) ? x.ocak1 : birlesik ? x.eski : 0), 0);
        const eski = [...devir.values()].reduce((t, x) => t + x.eski, 0);
        const neden = onceki && Math.abs(tasinan - eski) > EPS ? `${onceki.yil} bakiyesi ${yuvarla(eski)}, devredilen ${yuvarla(tasinan)}` : 'Fişten önceki tarihe kayıt girilmiş ya da silinmiş olabilir';
        return ekle({ ...ek, durum: 'STOK_TUTMUYOR', aciklama: [neden, neler].filter(Boolean).join(' · ') });
      }
      if (y.iptal) return ekle({ ...ek, durum: 'IPTAL_SAYIM', aciklama: ['Sayım iptal edilmiş, fişi duruyor; sonra yeniden sayılmamış', neler].filter(Boolean).join(' · ') });
      // Yazılan stok sayılandan farklıysa arada Vega'da hareket olmuş olmalı (canlı sayım). Açıklanamıyorsa rafta gözle bakılır.
      if (y.sayilan !== null && Math.abs(y.hedef - y.sayilan) > EPS) {
        const an = d.prepare(`SELECT MIN(COALESCE(ref_ts, submitted_at)) AS ilk, MAX(submitted_at) AS son FROM count_line WHERE product_id=? AND session_id IN (${y.ids.map(() => '?').join(',')})`).get(String(stokno), ...y.ids);
        const arada = [an?.ilk, an?.son].map((t) => (t ? filigran.get(t)?.ind : null)).filter((x) => x != null)
          .map((f) => yuvarla(mal.filter((h) => sira(h) > f && sira(h) < y.sira).reduce((t, h) => t + h.miktar, 0)));
        if (!arada.some((q) => Math.abs(y.sayilan + q - y.hedef) <= EPS)) {
          return ekle({ ...ek, durum: 'SAYIM_FARKLI', aciklama: [`Sayılan ${y.sayilan}, yazılan stok ${y.hedef}; aradaki Vega hareketi bunu açıklamıyor`, neler].filter(Boolean).join(' · ') });
        }
      }
      ekle({ ...ek, durum: 'TAMAM', aciklama: neler });
    });
  }

  // Ters yön: Vega'da programın açıklamasını taşıyan ama programda kaydı olmayan sayım fişi (geri alma yarıda kalmış, eski yedeğe dönülmüş).
  for (const b of d.prepare('SELECT * FROM vy_belge WHERE tip IN (93,94)').all()) {
    const m = /^Sayım ((?:SAY|BRL)-\d+)/.exec(b.aciklama || '');
    if (m && !bilinen.has(`${b.donem}|${b.tip}|${b.ind}`)) ekle({ kaynak: m[1], belge_no: b.belge_no, at: null, depo: b.depo, stokno: null, durum: 'PROGRAMDA_YOK', aciklama: b.aciklama });
  }

  // Programın yazdığı gönderim (128) ve kabul (129) fişleri.
  const transferler = d.prepare("SELECT * FROM transfer WHERE durum='YAZILDI' AND kind IN ('SEND','RECEIVE') AND vega_ind IS NOT NULL AND geri_at IS NULL").all().map((t) => {
    const c = donem.siraCoz(t.vega_ind);
    const dn = fisDonemi(t.firma_donem) ?? donemler.find((x) => (c.yil ? x.yil === c.yil : x.yil <= donem.ESKI_YIL))?.ind ?? -1;
    return { t, tip: t.kind === 'SEND' ? 128 : 129, ind: c.ind, dn };
  });
  // Fişlerin stok kayıtları tek taramada toplanır: fiş başına sorgu 500 bin satırı binlerce kez okurdu.
  const fisler = new Map(transferler.map((x) => [`${x.dn}|${x.tip}|${x.ind}`, new Map()]));
  if (fisler.size) {
    for (const h of d.prepare('SELECT donem, tip, belge_ind, stokno, miktar, zaman FROM vy_hareket WHERE tip IN (128,129)').iterate()) {
      const m = fisler.get(`${h.donem}|${h.tip}|${h.belge_ind}`);
      // Gönderimde gönderen deponun eksisi, kabulde alan deponun artısı; karşı satır yoldaki depodadır.
      if (m && h.zaman > (m.zaman || '')) m.zaman = h.zaman;
      if (m && h.miktar > 0 === (h.tip === 129)) m.set(h.stokno, (m.get(h.stokno) || 0) + Math.abs(h.miktar));
    }
  }
  // Transfer fişi Vega'da elle düzeltilebilir (mal eksik ya da fazla çıktı); fişin son kayıt saati yanına yazılır.
  const tSatir = d.prepare('SELECT product_id, SUM(qty) AS q FROM transfer_line WHERE transfer_id=? GROUP BY product_id');
  for (const { t, tip, ind, dn } of transferler) {
    const r = { kaynak: tip === 128 ? 'Gönderim' : 'Gönderim kabulü', belge_no: t.belge_no, at: t.yazildi_at, depo: tip === 128 ? t.from_depo : t.to_depo, stokno: null };
    const b = baslik.get(dn, tip, ind);
    if (!b || String(b.belge_no) !== String(t.belge_no)) { ekle({ ...r, durum: 'FIS_YOK', aciklama: 'Silinmiş ya da değiştirilmiş olabilir' }); continue; }
    const v = fisler.get(`${dn}|${tip}|${ind}`);
    for (const l of tSatir.all(t.id)) {
      const q = yuvarla(v.get(Number(l.product_id)));
      if (Math.abs(q - l.q) > EPS) ekle({ ...r, stokno: Number(l.product_id), fark: yuvarla(l.q), durum: 'TRANSFER_DEGISMIS', aciklama: `Program ${yuvarla(l.q)}, Vega ${q}${v.zaman ? ` · Vega'daki son kayıt ${v.zaman.slice(0, 16)}` : ''}` });
    }
  }

  d.exec('DELETE FROM vy_denetim');
  for (const x of sonuclar) yaz.run(x.kaynak, x.belge_no, x.at, x.depo, x.stokno, x.kod, x.sayilan, x.once, x.fark, x.hedef, x.sonra, x.beklenen, x.vega, x.durum, x.aciklama);
  const say = {};
  for (const x of sonuclar) say[x.durum] = (say[x.durum] || 0) + 1;
  const adet = (l) => l.reduce((t, k) => t + (say[k] || 0), 0);
  const onem = [...SORUN, ...BAK];
  return {
    satir: [...urunler.values()].reduce((t, l) => t + l.length, 0),
    urun: urunler.size,
    transfer: transferler.length,
    sorun: adet(SORUN),
    bak: adet(BAK),
    durumlar: say,
    satirlar: sonuclar.filter((x) => x.durum !== 'TAMAM').sort((a, b) => onem.indexOf(a.durum) - onem.indexOf(b.durum)).map((x) => ({ ...x, durumAd: DURUM[x.durum] })),
  };
}

/**
 * Alınmış yedek dosyasına Vega bölümünü ekler. `oku(alici)`: kaynaktan okuyan işlev (vega.yedekOku). Hepsi tek işlemde yazılır: okuma
 * yarıda kalırsa yedek programın verisiyle sağlam kalır, yalnız nedeni (vy_bilgi.hata) yazılır ve hata fırlatılır.
 */
async function ekle(dosya, oku, secenek = {}) {
  const d = new DatabaseSync(dosya);
  try {
    d.exec('PRAGMA synchronous=NORMAL');
    d.exec('BEGIN');
    try {
      d.exec(SEMA);
      const yaz = Object.fromEntries(Object.entries(TABLOLAR).map(([t, k]) => [t, d.prepare(`INSERT INTO ${t}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')})`)]));
      const bilgi = d.prepare('INSERT OR REPLACE INTO vy_bilgi(key, value) VALUES(?,?)');
      let satir = 0;
      bilgi.run('basladi', String(Date.now()));
      await oku({
        bilgi: (k, v) => bilgi.run(k, String(v)),
        satir: (tablo, s) => { satir++; yaz[tablo].run(...TABLOLAR[tablo].map((k) => s[k] ?? null)); },
      });
      bilgi.run('bitti', String(Date.now()));
      d.exec('CREATE INDEX ix_vy_hareket ON vy_hareket(stokno, depo); CREATE INDEX ix_vy_belge ON vy_belge(donem, tip, ind); CREATE INDEX ix_vy_satir ON vy_satir(donem, tip, belge_ind)');
      const sonuc = denetle(d, secenek);
      const { satirlar, ...ozet } = sonuc;
      bilgi.run('sonuc', JSON.stringify(ozet));
      d.exec('COMMIT');
      return { ...sonuc, kayit: satir };
    } catch (e) {
      d.exec('ROLLBACK');
      d.exec('CREATE TABLE IF NOT EXISTS vy_bilgi(key TEXT PRIMARY KEY, value TEXT)');
      d.prepare('INSERT OR REPLACE INTO vy_bilgi(key, value) VALUES(?,?)').run('hata', e.message);
      throw e;
    }
  } finally {
    d.close();
  }
}

module.exports = { ekle, denetle, yazilanlar, DURUM, SORUN, BAK, TABLOLAR, SEMA };

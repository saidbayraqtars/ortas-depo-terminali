// Sayım kayıtlarını silme (İsmail, 2027-01-02: "eski sayım listelerini komple silmek istiyorum, hiç sayım yapılmamış gibi").
// Silinen: sayımlar, satırları, kararları, birleşik düzeltme kayıtları ve sayım dönemleri. Kalan: raf stoku, hareketler ve Vega'ya yazılmış
// fişler; bu yüzden silinen sayımın düzeltmesi programdan geri alınamaz. Çağıran önce yedek alır (index.js), o yedek döndürmeye girmez.
// Sayım numarası başa sarmaz: Vega'daki eski fişlerin açıklamasında SAY-/BRL- numaraları duruyor, aynı numara ikinci kez verilmez.
const db = require('./db');
const depo = require('./depo');
const log = require('./log');

const hata = (m, status = 400) => Object.assign(new Error(m), { status });
const coz = (j) => { try { return j ? JSON.parse(j) : null; } catch { return null; } };
const ALT_TABLOLAR = ['count_line', 'count_shelf', 'count_product', 'count_user', 'count_kaynak', 'count_urun', 'count_karar'];

/** Silinecek sayımlar. `depo` null: bütün depolar. `surenKalsin`: açık sayım dönemi ve içindeki sayımlar kalır. */
function secilen(depoNo, surenKalsin) {
  return db.all(
    `SELECT s.id, s.no, s.depo, s.status, s.kind, s.vega_docs FROM count_session s
     WHERE (? IS NULL OR s.depo=?) AND (?=0 OR NOT EXISTS(SELECT 1 FROM sayim_donem d WHERE d.id=s.donem AND d.bit IS NULL)) ORDER BY s.created_at, s.no`,
    depoNo, depoNo, surenKalsin ? 1 : 0,
  );
}

/** Silinen sayımların Vega'da duran fişleri: Map(anahtar → { firmaDonem, tip, ind, belgeNo, kaynak }). */
function fisleri(sayimlar) {
  const no = new Map(sayimlar.map((s) => [s.id, s.no]));
  const out = new Map();
  const ekle = (belge, kaynak) => {
    for (const d of belge?.docs || []) out.set(`${d.firmaDonem}|${d.tip}|${d.ind}`, { firmaDonem: String(d.firmaDonem || ''), tip: Number(d.tip), ind: Number(d.ind), belgeNo: String(d.belgeNo || ''), kaynak });
  };
  for (const s of sayimlar) ekle(coz(s.vega_docs), s.no);
  for (const k of db.all('SELECT session_id, belge FROM count_karar WHERE belge IS NOT NULL')) if (no.has(k.session_id)) ekle(coz(k.belge), no.get(k.session_id));
  for (const b of db.all('SELECT no, sayimlar, belge, eski FROM sayim_birlesim WHERE geri_at IS NULL')) {
    if (!(coz(b.sayimlar) || []).every((id) => no.has(id))) continue;
    ekle(coz(b.belge), b.no);
    for (const k of coz(b.eski) || []) ekle(coz(k.belge), no.get(k.session_id) || b.no);
  }
  return out;
}

/** Onay penceresi için: ne silinecek, Vega'da kaç fiş kalacak, kim saymış göndermemiş. */
function onizle({ depo: depoNo = null, surenKalsin = false } = {}) {
  const l = secilen(depoNo, surenKalsin);
  const say = (d) => l.filter((s) => s.status === d).length;
  const suren = db.all('SELECT d.id, d.ad, d.depo, (SELECT COUNT(*) FROM count_session s WHERE s.donem=d.id) AS sayim FROM sayim_donem d WHERE d.bit IS NULL AND (? IS NULL OR d.depo=?) ORDER BY d.bas', depoNo, depoNo);
  const depolar = new Map();
  for (const s of l) depolar.set(s.depo, (depolar.get(s.depo) || 0) + 1);
  return {
    sayim: l.length,
    suren: say('OPEN'),
    bekleyen: say('CLOSED'),
    onayli: say('APPROVED'),
    iptal: say('CANCELLED'),
    depolar: [...depolar].map(([d, n]) => ({ depo: d, depoAd: depo.depoAdi(d), sayim: n })),
    donem: silinecekDonemler(depoNo, surenKalsin).length,
    acikDonemler: suren.map((d) => ({ ...d, depoAd: depo.depoAdi(d.depo) })),
    fis: fisleri(l).size,
    gondermeyen: l.filter((s) => s.status === 'OPEN').flatMap((s) => depo.sayimGondermeyen(s.id, s.kind === 'RAFSIZ').map((g) => ({ ...g, no: s.no }))),
  };
}

const silinecekDonemler = (depoNo, surenKalsin) => db.all('SELECT id FROM sayim_donem WHERE (? IS NULL OR depo=?) AND (?=0 OR bit IS NOT NULL)', depoNo, depoNo, surenKalsin ? 1 : 0).map((d) => d.id);

/** `beklenen`: pencerede görülen sayım sayısı; arada yeni sayım geldiyse görülmeden silinmez. */
function denetle({ depo: depoNo = null, surenKalsin = false, beklenen } = {}) {
  const l = secilen(depoNo, surenKalsin);
  if (l.length !== Number(beklenen)) throw hata(`Sayım sayısı değişti (şimdi ${l.length}); listeye yeniden bakın`, 409);
  if (!l.length && !silinecekDonemler(depoNo, surenKalsin).length) throw hata('Silinecek sayım yok');
  const mesgul = l.find((s) => depo.sayimMesgul(s.id));
  if (mesgul) throw hata(`${mesgul.no} şu an Vega'ya işleniyor; bitince yeniden deneyin`, 409);
  return l;
}

function sil({ depo: depoNo = null, surenKalsin = false, beklenen, kullanici = 'yönetici' } = {}) {
  const l = denetle({ depo: depoNo, surenKalsin, beklenen });
  const ids = l.map((s) => s.id);
  const j = JSON.stringify(ids);
  const silinen = new Set(ids);
  const IC = 'IN (SELECT value FROM json_each(?))';
  const t = Date.now();
  const fisler = fisleri(l);
  const donemler = silinecekDonemler(depoNo, surenKalsin);
  db.tx(() => {
    // Yedek denetimi bu fişleri "programda kaydı yok" diye sorun saymasın; terminalden geç gelen gönderim nedenini öğrensin.
    for (const f of fisler.values()) db.run('INSERT OR REPLACE INTO silinen_fis(firma_donem, tip, ind, belge_no, kaynak, at) VALUES(?,?,?,?,?,?)', f.firmaDonem, f.tip, f.ind, f.belgeNo, f.kaynak, t);
    for (const s of l) db.run('INSERT OR REPLACE INTO silinen_sayim(id, no, at) VALUES(?,?,?)', s.id, s.no, t);
    for (const b of db.all('SELECT id, sayimlar, eski FROM sayim_birlesim')) {
      const hepsi = coz(b.sayimlar) || [];
      const kalan = hepsi.filter((id) => !silinen.has(id));
      if (kalan.length === hepsi.length) continue;
      if (!kalan.length) db.run('DELETE FROM sayim_birlesim WHERE id=?', b.id);
      else db.run('UPDATE sayim_birlesim SET sayimlar=?, eski=? WHERE id=?', JSON.stringify(kalan), JSON.stringify((coz(b.eski) || []).filter((k) => !silinen.has(k.session_id))), b.id);
    }
    for (const x of ALT_TABLOLAR) db.run(`DELETE FROM ${x} WHERE session_id ${IC}`, j);
    // Kalan sayım silinenin yeniden sayımı olabilir: bağlantı boşa bakmasın.
    db.run(`DELETE FROM count_kaynak WHERE kaynak ${IC}`, j);
    db.run(`UPDATE count_session SET kaynak='' WHERE kaynak ${IC}`, j);
    db.run(`DELETE FROM count_session WHERE id ${IC}`, j);
    db.run(`DELETE FROM sayim_donem WHERE id ${IC}`, JSON.stringify(donemler));
  });
  depo.sayimIzTemizle(silinen);
  log.uyari(`Sayım kayıtları silindi (${kullanici}): ${l.length} sayım, ${donemler.length} dönem, ${depoNo === null ? 'bütün depolar' : depo.depoAdi(depoNo)}${surenKalsin && db.get('SELECT 1 FROM sayim_donem WHERE bit IS NULL') ? ', süren dönem kaldı' : ''}; Vega'da kalan ${fisler.size} fiş`);
  depo.degisti();
  return { sayim: l.length, donem: donemler.length, fis: fisler.size };
}

module.exports = { onizle, denetle, sil };

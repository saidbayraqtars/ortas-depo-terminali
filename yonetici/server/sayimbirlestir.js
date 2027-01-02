// Sayımları birleştir (Ortaş İsmail, 2026-12-25): "parça parça sayıyoruz ya, sayımlar bitince sonuçlarını birleştirip mi değerlendirsek".
// Seçilen sayımlar ürün başına tek satırda toplanır: Kat 3'te 30 (Sefa) + Kat 2'de 49 (Batuhan) = 79, Vega 80, 1 eksik. Stok buradan
// tek fişle düzeltilir.
//
// Farklar TOPLANMAZ:
//  - Raflı sayımda her sayımın farkı zaten deponun bütün raflarına göredir. Birleşik fark, bütün sayımlar geldikten sonra dondurulmuş
//    olandan alınır; aynı rafı iki sayım saydıysa son sayılan geçerlidir.
//  - Rafsız sayımda sayılanlar toplanır, Vega bir kez düşülür. Yeniden sayım (kaynak) seçiliyse eskisinin yerine geçer.
//
// Düzeltme fişi katılan sayımların ortak malıdır (sayim_birlesim). Ürün bütün seçili sayımlarda "Vega düzeltildi" olur: tek tek onaylanınca
// aynı fark ikinci kez yazılmaz.
const crypto = require('crypto');
const db = require('./db');
const config = require('./config');
const depo = require('./depo');
const veriKaynagi = require('./kaynak');
const bekleme = require('./bekleme');
const log = require('./log');
const { tekSeferde } = require('./tekseferde');
const { rafaKaldirmalar, eksikHesapla } = require('./sayimeksik');
const canlifark = require('./canlifark');

const EPS = 1e-6;
const OKUMA_YOK = 'Sayım saatine ait Vega okuması yok';
const yuvarla = (x) => Math.round(Number(x || 0) * 10000) / 10000;
const topla = (l, al) => yuvarla(l.reduce((t, x) => t + al(x), 0));
const hata = (m, status = 400) => Object.assign(new Error(m), { status });
// Hazır karşılaştırıcı: localeCompare(…, 'tr') her çağrıda yerel ayar çözer, binlerce üründe saniyeler tutar.
const trSayisal = new Intl.Collator('tr', { numeric: true });
const trSira = new Intl.Collator('tr');
const trSirala = (a, b) => trSayisal.compare(String(a), String(b));

/**
 * Seçilen sayımları okur ve birlikte değerlendirilebilir mi bakar: aynı depo, hepsi raflı ya da hepsi rafsız, süren ya da onay bekleyen.
 * `goster`: yalnız bakmak için; onaylanmış sayım da girer. `tek`: tek sayım da olur (sayım döneminin sonucu).
 */
function secilen(ids, { goster = false, tek = false } = {}) {
  const liste = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  if (liste.length < (tek ? 1 : 2)) throw hata('Birleştirmek için en az iki sayım seçin');
  const s = liste.map((id) => {
    const x = db.get('SELECT * FROM count_session WHERE id=?', id);
    if (!x) throw hata('Sayım bulunamadı', 404);
    if (x.status === 'APPROVED' && !goster) throw hata(`${x.no} onaylanmış; birleştirmek için önce onayını geri alın`);
    if (x.status === 'CANCELLED') throw hata(`${x.no} iptal edilmiş; birleştirilemez`);
    return x;
  });
  if (new Set(s.map((x) => x.depo)).size > 1) throw hata('Farklı depoların sayımları birleştirilemez; her deponun Vega stoku ayrıdır');
  if (new Set(s.map((x) => x.kind === 'RAFSIZ')).size > 1) throw hata('Raflı ve rafsız sayım birleştirilemez; aynı mal iki kez sayılmış olurdu');
  return s.sort((a, b) => a.created_at - b.created_at || trSirala(a.no, b.no));
}

/**
 * Uzun hesabın arasında öteki işlere sıra verir: hesap tek parça sürerse o sırada hiçbir terminal cevap alamaz.
 * `dolu()` süre dolduysa true döner; o zaman `await ver()`.
 */
const DILIM_MS = 25;
function sira(acik) {
  let bas = performance.now();
  return {
    dolu: () => acik && performance.now() - bas > DILIM_MS,
    ver: async () => {
      await new Promise((r) => setImmediate(r));
      bas = performance.now();
    },
  };
}

// Sayımların arasındaki Vega hareketleri: aralık geçmiştedir. Ekran birkaç saniyede bir yenilendiği için ürün ürün saklanır; yeni sayım
// gelince yalnız aralığı değişen ürünler Vega'dan sorulur. Vega'da geriye dönük silinen belge için ara sıra boşaltılır.
const ARA_OMUR_MS = 10 * 60 * 1000;
const araBellek = { at: 0, m: new Map() };
/**
 * Ürünün yerleri farklı saatlerde sayıldıysa arada raf kaydına işlemeyen Vega hareketi (satış): hangi yerden çıktığı bilinemez, fark
 * kesin değildir. Tek sayımdaki `belirsiz` ile aynı hesap, seçilen bütün sayımların aralığında. Dönen: Map(ürün → [miktar] | null).
 */
async function aradakiHareket(depoNo, rafsiz, istek, s) {
  const out = new Map();
  const sorgu = [];
  const anlar = new Map();
  const filigran = (t) => {
    if (!anlar.has(t)) anlar.set(t, depo._filigranYani(t).once);
    return anlar.get(t);
  };
  for (const x of istek) {
    if (s.dolu()) await s.ver();
    const w0 = filigran(x.ilk);
    const w1 = filigran(x.son);
    if (!w0 || !w1) out.set(x.pid, null);
    else if (w1.ind > w0.ind) sorgu.push({ ...x, w0: w0.ind, w1: w1.ind });
    else out.set(x.pid, []);
  }
  if (sorgu.length) {
    if (Date.now() - araBellek.at > ARA_OMUR_MS) {
      araBellek.at = Date.now();
      araBellek.m = new Map();
    }
    const bellek = araBellek.m;
    const anahtar = (x) => `${depoNo}|${rafsiz ? 1 : 0}|${x.pid}|${x.w0}|${x.w1}`;
    const eksik = sorgu.filter((x) => !bellek.has(anahtar(x)));
    if (eksik.length) {
      const notr = depo._notrVegaTurleri();
      const aralik = new Map(eksik.map((x) => [x.pid, x]));
      const satirlar = await veriKaynagi.sayimHareketleri(config.load(), {
        depo: bekleme.grupDepolari(depoNo),
        stoknolar: eksik.map((x) => x.pid),
        altInd: eksik.reduce((t, x) => Math.min(t, x.w0), Infinity),
        ustInd: eksik.reduce((t, x) => Math.max(t, x.w1), 0),
      });
      const vegaToplam = new Map();
      for (const v of satirlar) {
        const a = aralik.get(String(v.stokno));
        if (!a || v.ind <= a.w0 || v.ind > a.w1 || v.tip === 93 || v.tip === 94) continue;
        if (!rafsiz && v.miktar > 0 && notr.has(v.tip)) continue;
        if (Math.abs(v.miktar) > EPS) vegaToplam.set(a.pid, [...(vegaToplam.get(a.pid) || []), v.miktar]);
      }
      for (const x of eksik) bellek.set(anahtar(x), vegaToplam.get(x.pid) || []);
    }
    for (const x of sorgu) out.set(x.pid, bellek.get(anahtar(x)));
  }
  if (!rafsiz) {
    for (const x of istek) {
      if (s.dolu()) await s.ver();
      const l = out.get(x.pid);
      const raf = l && depo._rafHareketToplam(depoNo, x.pid, x.ilk, x.son);
      // Raf kaydına işlenmiş hareketin yeri bellidir: yalnız Vega'da fazla kalan belirsizdir.
      if (raf) out.set(x.pid, [yuvarla(topla(l, (m) => m) - raf)].filter((m) => Math.abs(m) > EPS));
    }
  }
  return out;
}

/**
 * Seçilen ürünler tek yeni sayım olarak terminale verilir (İsmail, 2026-12-25). Kaynak yalnız o ürünleri saymış sayımlardır; hiçbiri
 * saymadıysa ("Sayılmayan stoklu ürünleri ekle" satırı) seçilenlerin hepsi. Yeni sayım gelince listede birlikte seçilir: rafta son
 * sayılan, rafsızda yeniden sayım geçerli olur.
 */
function yenidenSay({ sayimlar, urunler, tek = false, ...ayar } = {}) {
  const s = secilen(sayimlar, { tek });
  const pidler = [...new Set((Array.isArray(urunler) ? urunler : []).map(String))];
  const aranan = JSON.stringify(pidler);
  const sayan = s.filter((x) => db.get('SELECT 1 FROM count_line WHERE session_id=? AND product_id IN (SELECT value FROM json_each(?)) LIMIT 1', x.id, aranan));
  return depo.yenidenSayimAc((sayan.length ? sayan : s).map((x) => x.id), { ...ayar, urunler: pidler });
}

/**
 * Eksiğin ve farkın nedeni, satır satır. Sayılan ile Vega farklıysa boş kalmaz. Eksik Vega'ya göredir: sayılmayan raftaki kayıt ancak
 * Vega'da karşılığı varsa eksiktir, yoksa raf kaydı eskidir (Said, 2027-01-02: ham stok Vega'nın bildiğidir).
 */
function aciklama(x, e, bekleyenKayit) {
  const l = [];
  let pay = x.eksik;
  const al = (q) => {
    const n = yuvarla(Math.min(q, pay));
    pay = yuvarla(pay - n);
    return n;
  };
  for (const r of e.raflar) {
    const n = al(r.qty);
    l.push(n > EPS ? `${n} eksik: ${r.shelf} rafında görünüyor, o raf sayılmadı` : `${r.shelf} rafı sayılmadı; orada ${r.qty} görünüyor ama Vega stokunda karşılığı yok`);
  }
  for (const r of x.sayilmayanRaflar) if (!e.raflar.some((y) => y.shelf === r.shelf)) l.push(`${r.shelf} rafı sayılmadı`);
  const rafa = al(e.rafa);
  if (rafa > EPS) l.push(`${rafa} eksik: ${e.rafa} adet ürün rafa kaldırılmalı${bekleyenKayit - e.rafa > EPS ? ` (kayıtta ${bekleyenKayit} bekliyor, Vega stokuna uymuyor)` : ''}`);
  if (pay > EPS) l.push(`${pay} eksik: hiçbir rafta kaydı yok`);
  // Sayılan ile Vega'nın farkı buradaki farkla tutmuyorsa arada olan söylenir.
  let kalan = yuvarla(x.fark - (x.sayilan - x.vegaStock));
  const sonradan = Math.min(e.sonradan, Math.max(0, kalan));
  if (sonradan > EPS) l.push(`${sonradan} adet sayımdan sonra rafa kaldırıldı`);
  kalan = yuvarla(kalan - sonradan);
  const sevk = Math.min(x.sevkBekleyen, Math.max(0, kalan));
  if (sevk > EPS) l.push(`${sevk} adet siparişe toplandı, sevk bekliyor`);
  kalan = yuvarla(kalan - sevk);
  if (Math.abs(kalan) > EPS) l.push(`Sayımdan sonraki ${kalan > 0 ? '+' : '−'}${Math.abs(kalan)} hareket farka katılmadı`);
  return l;
}

/**
 * `parcali`: ekran için. Hesap dilimlere bölünür, arada terminallerin istekleri işlenir; o sırada gelen sayım sonuca yarım girebilir, ekran
 * değişiklikte zaten yenilenir. Stok yazan ve Excel tek parça okur. `yalniz`: yalnız bu ürünler (stoğu düzeltirken seçilenler).
 */
async function hesapla(ids, { dahil = false, parcali = false, yalniz = null, goster = false, tek = false } = {}) {
  const dilim = sira(parcali);
  const sayimlar = secilen(ids, { goster, tek });
  const depoNo = sayimlar[0].depo;
  const rafsiz = sayimlar[0].kind === 'RAFSIZ';
  const secili = new Set(sayimlar.map((s) => s.id));
  const ortak = depo.sayimOrtak(depoNo, rafsiz, yalniz && new Set(yalniz));
  const ozetler = new Map();
  for (const s of sayimlar) {
    if (dilim.dolu()) await dilim.ver();
    const o = depo.sayimOzet(s.id, { dahilSayilmayan: dahil, ortak });
    if (!o) throw hata('Sayım bulunamadı', 404);
    // Onayda Vega'ya yazılan ürün düzeltilmiş demektir; farkı yeniden "eksik" görünmesin.
    const yazilan = s.status === 'APPROVED' && s.vega_docs ? new Map((JSON.parse(s.vega_docs).lines || []).map((l) => [String(l.stokno), l.fark])) : null;
    if (yazilan) {
      for (const u of o.urunler) {
        if (yazilan.has(u.productId) && !u.duzeltildi) Object.assign(u, { duzeltildi: true, karar: { zaman: s.vega_written_at || 0, fark: yazilan.get(u.productId), birlesim: null } });
      }
    }
    ozetler.set(s.id, o);
  }
  const atalar = new Map(sayimlar.map((s) => [s.id, depo.sayimAtalari(s.id)]));
  // Raflı: seçili sayımların herhangi birinde sayılmış raf "sayılmadı" değildir.
  // Ürün bazlı sayım rafta yalnız kendi ürünlerini saydırır: o raf, listesinde olmayan ürün için sayılmış değildir.
  const sayilanRaflar = new Set(rafsiz ? [] : [...ozetler.values()].filter((o) => !o.urunSinirli).flatMap((o) => o.raflar));
  const sinirliRaflar = rafsiz ? [] : sayimlar.filter((s) => ozetler.get(s.id).urunSinirli).map((s) => ({ raflar: new Set(ozetler.get(s.id).raflar), urunler: depo.sayimUrunleri(s.id) }));
  const rafSayildi = (pid, raf) => sayilanRaflar.has(raf) || sinirliRaflar.some((x) => x.raflar.has(raf) && x.urunler.has(pid));

  const urunler = new Map();
  for (const s of sayimlar) {
    if (dilim.dolu()) await dilim.ver();
    const o = ozetler.get(s.id);
    const satir = new Map();
    for (const l of o.satirlar) {
      if (!satir.has(l.product_id)) satir.set(l.product_id, []);
      satir.get(l.product_id).push(l);
    }
    for (const u of o.urunler) {
      if (!urunler.has(u.productId)) urunler.set(u.productId, []);
      urunler.get(u.productId).push({ s, u, satirlar: satir.get(u.productId) || [] });
    }
  }
  // Hiç sayılmamış stoklu ürün, kaydı olmayan her sayımda aynı satırdır; hepsinin yerine bir kez eklenir. Ürün bazlı sayım yalnız kendi
  // ürünlerini ekler (yukarıda geldi).
  const sinirsiz = new Set(sayimlar.filter((s) => !ozetler.get(s.id).urunSinirli).map((s) => s.id));
  if (dahil && sinirsiz.size) {
    for (const u of depo.sayimOzet('', { dahilSayilmayan: true, ortak }).urunler) {
      const var_ = urunler.get(u.productId) || [];
      if (var_.some((p) => !p.u.sayilmadi) || var_.filter((p) => sinirsiz.has(p.s.id)).length === sinirsiz.size) continue;
      urunler.set(u.productId, [...var_, { s: sayimlar[0], u, satirlar: [] }]);
    }
  }

  // Aynı üründe seçilmemiş ama süren sayım var mı (sonuç eksik ya da eskimiş olabilir). Başka sayım döneminin sayımı karışmaz.
  const disarida = new Map();
  const donemler = JSON.stringify([...new Set(sayimlar.map((s) => s.donem))]);
  const seciliAtalar = new Set([...atalar.values()].flatMap((a) => [...a]));
  for (const l of db.all(
    `SELECT l.product_id AS pid, l.session_id AS sid, s.no, MAX(l.submitted_at) AS at FROM count_line l JOIN count_session s ON s.id=l.session_id
     WHERE s.depo=? AND s.status IN ('OPEN','CLOSED') AND (s.kind='RAFSIZ')=? AND s.donem IN (SELECT value FROM json_each(?))
     GROUP BY l.product_id, l.session_id`, depoNo, rafsiz ? 1 : 0, donemler)) {
    if (secili.has(l.sid) || !urunler.has(l.pid) || seciliAtalar.has(l.sid)) continue;
    if (!disarida.has(l.pid)) disarida.set(l.pid, []);
    disarida.get(l.pid).push({ id: l.sid, no: l.no, at: l.at });
  }

  const liste = [];
  const araIstek = [];
  const eksikler = new Map();
  let enEskiSon = Infinity;
  if (!rafsiz) for (const hepsi of urunler.values()) for (const p of hepsi) if (p.u.anlar?.son) enEskiSon = Math.min(enEskiSon, p.u.anlar.son);
  const kaldirmalar = rafsiz ? new Map() : rafaKaldirmalar(depoNo, enEskiSon);
  for (const [pid, hepsi] of urunler) {
    if (dilim.dolu()) await dilim.ver();
    const sayan = hepsi.filter((p) => !p.u.sayilmadi);
    let parcalar = sayan.length ? sayan : hepsi;
    // Yerler: rafta son sayılan, rafsızda yeniden sayım geçerlidir; yerine geçileni de göster (toplama girmez).
    const yerler = [];
    if (rafsiz) {
      const yerineGecilen = new Set();
      for (const q of sayan) for (const a of atalar.get(q.s.id)) yerineGecilen.add(a);
      const eskiMi = (p) => yerineGecilen.has(p.s.id);
      for (const p of sayan) for (const l of p.satirlar) yerler.push({ yer: l.terminal, adet: yuvarla(l.counted), kisi: l.user, sayimNo: p.s.no, eski: eskiMi(p) });
      parcalar = parcalar.filter((p) => !eskiMi(p));
    } else {
      const son = new Map();
      for (const p of sayan) {
        for (const l of p.satirlar) {
          const y = { yer: l.shelf, adet: yuvarla(l.counted), kisi: l.user, sayimNo: p.s.no, eski: false };
          const an = l.ref_ts || l.submitted_at;
          const onceki = son.get(l.shelf);
          if (onceki) (onceki.an <= an ? onceki.y : y).eski = true;
          if (!onceki || onceki.an <= an) son.set(l.shelf, { y, an });
          yerler.push(y);
        }
      }
    }
    yerler.sort((a, b) => Number(a.eski) - Number(b.eski) || trSirala(a.yer, b.yer));
    const gecerliYer = yerler.filter((y) => !y.eski);
    const sayilan = topla(gecerliYer, (y) => y.adet);
    const u0 = parcalar[0].u;

    const duzeltildi = parcalar.every((p) => p.u.duzeltildi);
    const acik = parcalar.filter((p) => !p.u.duzeltildi);
    const dis = disarida.get(pid) || [];
    // Kaynak: bütün parçalar geldikten ve son düzeltmeden sonra dondurulmuş fark. Yoksa şu anki Vega stokuyla karşılaştırılır.
    const esik = Math.max(
      0,
      ...parcalar.filter((p) => p.u.duzeltildi).map((p) => p.u.karar.zaman + 1),
      ...(rafsiz ? [] : [...parcalar.map((p) => p.u.anlar?.gonderim || 0), ...dis.map((d) => d.at)]),
    );
    const hepsiDonuk = acik.length > 0 && acik.every((p) => p.u.donmus);
    const kaynak = hepsiDonuk ? acik.filter((p) => p.u.anlar.donma >= esik).sort((a, b) => b.u.anlar.son - a.u.anlar.son)[0] : null;
    const hedefHam = rafsiz ? sayilan : u0.hedefHam;
    // Ürün birden çok sayımdaysa tek sayımın belirsiz hareket kararı geri alınır: karar aşağıda bütün sayımlarla verilir.
    const zamanlar = parcalar.map((p) => p.u.anlar).filter(Boolean);
    const birlikteKarar = Boolean(kaynak) && parcalar.length > 1 && zamanlar.length > 1 && parcalar.every((p) => !p.u.zamansiz);
    const ek = birlikteKarar ? kaynak.u.donmaDetay?.ek || 0 : 0;
    const ham = kaynak ? yuvarla(kaynak.u.farkHam - ek + (rafsiz ? sayilan - kaynak.u.sayilan : 0)) : yuvarla(hedefHam - u0.vegaStock);
    const sayilmayan = new Map();
    for (const p of hepsi) for (const r of p.u.sayilmayanRaflar) if (!rafSayildi(pid, r.shelf)) sayilmayan.set(r.shelf, r);
    // Hiç okutulmamış ürün (elle eklenen "sayılmayan stoklu ürünler") sayılmamıştır, eksik değildir: kaydı olduğu gibi kalır.
    const e = rafsiz || !sayan.length || duzeltildi ? null : eksikHesapla({
      ham,
      bekleyen: (kaynak ? kaynak.u : u0).bekleyenHam,
      sayilmayan: [...sayilmayan.values()],
      kaldirma: kaldirmalar.get(pid) || [],
      son: Math.max(0, ...parcalar.map((p) => p.u.anlar?.son || 0)) || Infinity,
      donma: kaynak ? kaynak.u.anlar.donma : Infinity,
    });
    const dusulen = e ? e.dusulen : 0;
    const hedef = yuvarla(hedefHam - dusulen);
    // Seçili yeniden sayımda ürün henüz sayılmadıysa beklenir: gelmeden stok düzeltilirse sayım boşa giderdi.
    const yeniden = parcalar.map((p) => p.u.yenidenSayim).filter((y) => y && !(secili.has(y.id) && sayan.some((p) => p.s.id === y.id)));
    const x = {
      productId: pid,
      code: u0.code,
      name: u0.name,
      unit: u0.unit,
      vegadaVar: u0.vegadaVar,
      yerler,
      kisiler: [...new Set(gecerliYer.map((y) => y.kisi).filter(Boolean))].sort(trSirala),
      sayimNolar: [...new Set(gecerliYer.map((y) => y.sayimNo))],
      sayilmadi: !sayan.length,
      sayilan,
      hedef,
      eksik: 0,
      rafaKaldirilacak: e ? e.rafa : 0,
      sevkBekleyen: rafsiz ? 0 : u0.sevkBekleyen,
      vegaStock: u0.vegaStock,
      fark: duzeltildi ? 0 : yuvarla(ham - dusulen),
      // Sayım anındaki Vega stoku: sayımdan sonra (ya da sayarken, farkı açıklayan) kesilen hareket geri alınmış. Fark = sayılan − bu.
      vegaSayimda: kaynak && !duzeltildi && Number.isFinite(kaynak.u.donmaDetay?.vega) ? yuvarla(kaynak.u.donmaDetay.vega - (kaynak.u.donmaDetay.vegaSonra || 0) - (birlikteKarar ? 0 : kaynak.u.donmaDetay.ek || 0)) : null,
      aralik: !duzeltildi && !birlikteKarar && kaynak ? kaynak.u.aralik : null,
      aciklandi: !duzeltildi && !birlikteKarar && Boolean(kaynak?.u.aciklandi),
      donmus: Boolean(kaynak),
      bekliyor: !duzeltildi && !kaynak && acik.some((p) => p.u.dondurma === 'BEKLIYOR'),
      duzeltildi,
      birlesim: duzeltildi ? parcalar.map((p) => p.u.karar.birlesim).find(Boolean) || null : null,
      duzeltmeFarki: duzeltildi ? parcalar.find((p) => p.u.karar.birlesim)?.u.karar.fark ?? topla(parcalar, (p) => p.u.karar.fark) : null,
      sayilmayanRaflar: duzeltildi ? [] : [...sayilmayan.values()].sort((a, b) => trSirala(a.shelf, b.shelf)),
      yenidenSayim: yeniden[yeniden.length - 1] || null,
      nedenler: [],
    };
    if (!duzeltildi) {
      if (!x.rafaKaldirilacak && acik.some((p) => p.u.bekleyenSupheli)) x.nedenler.push('Rafa bekleyen kaydın yalnız bir kısmı Vega stokuna uyuyor');
      if (acik.some((p) => p.u.kontrol && p.u.belirsiz === null)) x.nedenler.push(OKUMA_YOK);
      if (!birlikteKarar && acik.some((p) => p.u.kontrol && !p.u.bekleyenSupheli && p.u.belirsiz !== null)) x.nedenler.push('Sayım sırasında Vega hareketi var, sayılmadan önce mi sonra mı olduğu bilinmiyor');
      if (dis.length) x.nedenler.push(`${dis.map((d) => d.no).join(', ')} sayımında da sayıldı, o sayım seçili değil`);
      if (birlikteKarar) araIstek.push({ pid, x, gec: kaynak.u.donmaDetay?.gec || [], ilk: Math.min(...zamanlar.map((z) => z.ilk)), son: Math.max(...zamanlar.map((z) => z.son)) });
    }
    eksikler.set(x, { e, bekleyen: u0.bekleyen });
    liste.push(x);
  }

  let okunamadi = '';
  try {
    const ara = await aradakiHareket(depoNo, rafsiz, araIstek, dilim);
    for (const { pid, x, gec } of araIstek) {
      const b = ara.get(pid);
      if (b === null) {
        x.nedenler.push(OKUMA_YOK);
        continue;
      }
      const k = canlifark.karar(x.fark, { belirsiz: b, gec });
      x.fark = k.fark;
      x.hedef = yuvarla(x.hedef + k.ek);
      if (x.vegaSayimda !== null) x.vegaSayimda = yuvarla(x.vegaSayimda - k.ek);
      x.aciklandi = k.aciklandi;
      x.aralik = k.aralik;
      const toplam = topla(b, (m) => m);
      if (k.aralik) x.nedenler.push(`Sayımların arasında Vega'da ${toplam > 0 ? '+' : toplam < 0 ? '−' : ''}${Math.abs(toplam)} hareket (satış vb.) var, hangi yerden olduğu bilinmiyor`);
    }
  } catch (e) {
    okunamadi = e.message;
    for (const { x } of araIstek) x.nedenler.push("Sayımların arasındaki Vega hareketi okunamadı");
  }

  const isaretli = (m) => `${m > 0 ? '+' : m < 0 ? '−' : ''}${Math.abs(m)}`;
  for (const x of liste) {
    const { e, bekleyen } = eksikler.get(x);
    x.eksik = e ? yuvarla(Math.min(e.eksik, Math.max(0, -x.fark))) : 0;
    x.aciklama = e ? aciklama(x, e, bekleyen) : x.sayilmayanRaflar.map((r) => `${r.shelf} rafı sayılmadı (${r.qty})`);
    if (x.aciklandi) x.aciklama.push('Sayım sırasında ya da hemen sonrasında Vega hareketi var; o hareketle birlikte sayım Vega ile uyuşuyor. Emin olmak için yeniden saydırabilirsiniz');
    if (x.aralik) x.aciklama.push(`Gerçek fark ${isaretli(x.aralik[0])} ile ${isaretli(x.aralik[1])} arasında; kesinleşmesi için yeniden saydırın`);
    x.nedenler = [...new Set(x.nedenler)];
    x.kontrol = x.nedenler.length > 0;
    x.farkli = x.vegadaVar && !x.duzeltildi && Math.abs(x.fark) > EPS;
    // Varsayılan seçilen: bakılacak bir şeyi olmayan farklar.
    x.kesin = !x.kontrol && !x.bekliyor && !x.sayilmayanRaflar.length && !x.rafaKaldirilacak && !x.yenidenSayim;
  }
  const buyukluk = (x) => Math.max(Math.abs(x.fark), x.eksik);
  liste.sort((a, b) => buyukluk(b) - buyukluk(a) || trSira.compare(a.name, b.name) || trSirala(a.code, b.code));
  const artan = liste.filter((x) => x.farkli && x.fark > 0);
  const eksilen = liste.filter((x) => x.farkli && x.fark < 0);
  return {
    depo: depoNo,
    depoAd: depo.depoAdi(depoNo),
    rafsiz,
    okunamadi,
    onayli: sayimlar.filter((s) => s.status === 'APPROVED').length,
    sayimlar: sayimlar.map((s) => {
      const o = ozetler.get(s.id);
      return {
        id: s.id,
        no: s.no,
        title: s.title,
        status: s.status,
        kisiler: [...new Set(o.satirlar.map((l) => l.user).filter(Boolean))].sort(trSirala),
        urun: new Set(o.satirlar.map((l) => l.product_id)).size,
        gondermeyen: o.gondermeyen,
      };
    }),
    urunler: liste,
    toplam: {
      urun: liste.length,
      artanUrun: artan.length,
      artanAdet: topla(artan, (x) => x.fark),
      eksilenUrun: eksilen.length,
      eksilenAdet: topla(eksilen, (x) => -x.fark),
      net: yuvarla(topla(artan, (x) => x.fark) + topla(eksilen, (x) => x.fark)),
      eksikUrun: liste.filter((x) => x.eksik > EPS).length,
      eksikAdet: topla(liste, (x) => x.eksik),
      farksiz: liste.filter((x) => !x.farkli && !x.duzeltildi && x.eksik <= EPS).length,
      duzeltildi: liste.filter((x) => x.duzeltildi).length,
      bakilacak: liste.filter((x) => !x.duzeltildi && !x.kesin).length,
    },
  };
}

/** Bütün sayımların kilidi: hiçbiri bu sırada onaylanamaz, düzeltilemez, kapatılamaz. Biri meşgulse beklenmez, 409 döner. */
function kilitle(ids, fn) {
  return [...ids].sort().reduceRight(
    (ic, id) => () => tekSeferde(`sayim:${id}`, ic, 'Seçilen sayımlardan biri şu an işleniyor; bitince yeniden deneyin'),
    fn,
  )();
}

/**
 * Seçilen ürünleri tek Vega işlemiyle yazar (artılar bir giriş, eksiler bir çıkış fişi) ve düzeltmeyi verilen sayımların ortak malı olarak
 * kaydeder. `secim`: [{ productId, sayilan, fark, hedef, donmus, kisiler }]. Çağıran sayımları kilitlemiş ve denetlemiş olmalıdır.
 */
async function yaz({ ids, nolar, depoNo, secim, kullanici }) {
  const sira = Number(db.meta('birlesimNo', 0)) + 1;
  db.set('birlesimNo', sira);
  const no = `BRL-${String(sira).padStart(4, '0')}`;
  const id = 'B' + crypto.randomBytes(5).toString('hex');
  // Dondurulmuş fark doğrudan yazılır (sayımdan sonraki satış fişe karışmaz); dondurulmamışsa olması gereken stok. Tek sayımla aynı kural.
  const kalemler = secim.map((x) => (x.donmus ? { stokno: Number(x.productId), fark: x.fark } : { stokno: Number(x.productId), hedef: x.hedef }));
  const sonuc = await veriKaynagi.sayimYaz(config.load(), kalemler, { aciklama: `Sayım ${no} (${ids.length > 1 ? `${ids.length} sayım` : nolar[0]})`, depo: depoNo, stokDepolari: bekleme.grupDepolari(depoNo) });
  const docs = sonuc?.docs || [];
  const t = Date.now();
  const pidler = secim.map((x) => x.productId);
  db.tx(() => {
    const eski = [];
    for (const sid of ids) {
      const kararlar = new Map(db.all('SELECT * FROM count_karar WHERE session_id=?', sid).map((k) => [k.product_id, k]));
      const toplamlar = new Map(db.all('SELECT product_id, SUM(counted) AS q FROM count_line WHERE session_id=? GROUP BY product_id', sid).map((r) => [r.product_id, r.q]));
      for (const x of secim) {
        const k = kararlar.get(x.productId);
        if (k) eski.push(k);
        // Ürün bu sayımda hiç sayılmadıysa 0: "sayılmayan ürünleri ekle" ile onaylanırsa aynı fark yine yazılmasın.
        const sayilan = yuvarla(toplamlar.get(x.productId));
        // Önceki satır düzeltmesinin fişleri satırda kalır (Vega'dalar, toplam raporda sayılırlar).
        db.run(
          'INSERT OR REPLACE INTO count_karar(session_id, product_id, karar, sayilan, fark, belge, note, at, kullanici, birlesim) VALUES(?,?,?,?,?,?,?,?,?,?)',
          sid, x.productId, 'DUZELTME', sayilan, x.fark, k && k.karar === 'DUZELTME' ? k.belge : null, `${ids.length > 1 ? 'Birleşik' : 'Toplu'} düzeltme ${no}`, t, kullanici, id,
        );
      }
    }
    db.run(
      'INSERT INTO sayim_birlesim(id, no, depo, sayimlar, urunler, belge, eski, at, kullanici) VALUES(?,?,?,?,?,?,?,?,?)',
      id, no, depoNo, JSON.stringify(ids),
      JSON.stringify(secim.map((x) => ({ id: x.productId, sayilan: x.sayilan, fark: x.fark, kisiler: x.kisiler }))),
      docs.length ? JSON.stringify(sonuc) : null, JSON.stringify(eski), t, kullanici,
    );
    if (docs.length) depo.sayimFarkiTazele(depoNo, pidler, { haric: ids });
  });
  log.bilgi(`${no} (${nolar.slice(0, 10).join(', ')}${nolar.length > 10 ? ` ve ${nolar.length - 10} sayım daha` : ''} · ${depo.depoAdi(depoNo)}) ${secim.length} ürün Vega'ya yazıldı: ${docs.map((d) => d.belgeNo).join(', ') || 'fark yok'}`);
  depo.degisti();
  if (docs.length) depo.vegaYenile('sayım').catch(() => {});
  return { ok: true, id, no, docs, urun: secim.length };
}

/**
 * Seçilen ürünlerin Vega stokunu birleşik sayıma çeker: tek işlem (artılar bir giriş, eksiler bir çıkış fişi).
 * `urunler`: [{ id, fark }]; `fark` ekranda görülen farktır, arada değiştiyse hiçbir şey yazılmaz.
 */
async function duzelt({ sayimlar, urunler, dahil = false, tek = false, kullanici = 'yönetici' } = {}) {
  const ids = secilen(sayimlar, { tek }).map((s) => s.id);
  const istenen = new Map((Array.isArray(urunler) ? urunler : []).map((u) => [String(u?.id ?? ''), Number(u?.fark)]));
  if (!istenen.size) throw hata('Düzeltilecek ürün seçilmedi');
  return kilitle(ids, async () => {
    await depo.sayimDondur().catch((e) => log.uyari(`Sayım farkı dondurulamadı: ${e.message}`));
    const o = await hesapla(ids, { dahil, yalniz: istenen.keys(), tek });
    const bul = new Map(o.urunler.map((x) => [x.productId, x]));
    const secim = [...istenen].map(([pid, fark]) => {
      const x = bul.get(pid);
      if (!x) throw hata('Seçilen ürün bu sayımlarda yok; listeyi yenileyin', 409);
      if (x.duzeltildi) throw hata(`${x.code} zaten düzeltildi; listeyi yenileyin`, 409);
      if (!x.vegadaVar || !/^\d+$/.test(pid)) throw hata(`${x.code}: Vega kartı bulunamadı; stok düzeltilemez`);
      if (!Number.isFinite(fark) || Math.abs(fark - x.fark) > EPS) throw hata(`${x.code} farkı değişti (şimdi ${x.fark}). Hiçbir şey yazılmadı; listeye yeniden bakın`, 409);
      if (Math.abs(x.fark) <= EPS) throw hata(`${x.code}: Vega ile fark yok`);
      return x;
    });
    return yaz({ ids, nolar: o.sayimlar.map((x) => x.no), depoNo: o.depo, secim, kullanici });
  });
}

/**
 * Tek sayımda toplu "Stoğu düzelt" (İsmail, 2026-12-31): seçilen ürünler tek fişle yazılır, birlikte geri alınır. Fark, sayım ekranındaki
 * farktır (Birleştir'deki değil): satırdaki tek tek düzeltme ve onay ile aynı kural. `urunler`: [{ id, fark }], ekranda görülen fark.
 */
async function topluDuzelt(id, { urunler, dahil = false, kullanici = 'yönetici' } = {}) {
  const sid = String(id || '');
  const istenen = new Map((Array.isArray(urunler) ? urunler : []).map((u) => [String(u?.id ?? ''), Number(u?.fark)]));
  if (!istenen.size) throw hata('Düzeltilecek ürün seçilmedi');
  return kilitle([sid], async () => {
    // Dondurma bekleyen ürün varsa tamamlansın; fark değişirse aşağıda durulur.
    await depo.sayimDondur().catch((e) => log.uyari(`Sayım farkı dondurulamadı: ${e.message}`));
    const o = depo.sayimOzet(sid, { dahilSayilmayan: dahil });
    if (!o) throw hata('Sayım bulunamadı', 404);
    const s = o.oturum;
    if (s.status === 'APPROVED') throw hata('Sayım onaylanmış; onayı geri almadan stok düzeltilemez');
    if (s.status === 'CANCELLED') throw hata('İptal edilmiş sayımda stok düzeltilemez');
    const bul = new Map(o.urunler.map((u) => [u.productId, u]));
    const kisiler = new Map();
    for (const l of o.satirlar) if (l.user) kisiler.set(l.product_id, (kisiler.get(l.product_id) || new Set()).add(l.user));
    const secim = [...istenen].map(([pid, fark]) => {
      const u = bul.get(pid);
      if (!u) throw hata('Seçilen ürün bu sayımda yok; listeyi yenileyin', 409);
      if (u.duzeltildi) throw hata(`${u.code} zaten düzeltildi; listeyi yenileyin`, 409);
      if (!u.vegadaVar || !/^\d+$/.test(pid)) throw hata(`${u.code}: Vega kartı bulunamadı; stok düzeltilemez`);
      if (!Number.isFinite(fark) || Math.abs(fark - u.fark) > EPS) throw hata(`${u.code} farkı değişti (şimdi ${u.fark}). Hiçbir şey yazılmadı; listeye yeniden bakın`, 409);
      if (Math.abs(u.fark) <= EPS) throw hata(`${u.code}: Vega ile fark yok`);
      return { ...u, kisiler: [...(kisiler.get(pid) || [])].sort(trSirala) };
    });
    depo.sayimParcaliDenetle(secim);
    return yaz({ ids: [sid], nolar: [s.no], depoNo: s.depo, secim, kullanici });
  });
}

/** Birleşik düzeltmeyi geri alır: fişler Vega'dan silinir, ürünler katılan sayımlarda önceki kararına döner. */
async function geriAl(id) {
  const bul = () => {
    const b = db.get('SELECT * FROM sayim_birlesim WHERE id=?', String(id || ''));
    if (!b) throw hata('Birleşik düzeltme bulunamadı', 404);
    if (b.geri_at) throw hata(`${b.no} zaten geri alınmış`);
    return b;
  };
  const ids = JSON.parse(bul().sayimlar);
  return kilitle(ids, async () => {
    const b = bul();
    // Onaylanan sayım bu ürünü "düzeltildi" sayıp yazmadı; fiş silinirse fark sessizce kaybolurdu.
    const onayli = ids.map((x) => db.get("SELECT no FROM count_session WHERE id=? AND status='APPROVED'", x)).filter(Boolean);
    if (onayli.length) throw hata(`${onayli.map((x) => x.no).join(', ')} onaylanmış; önce onayını geri alın`);
    const sonuc = b.belge ? JSON.parse(b.belge) : null;
    const docs = sonuc?.docs || [];
    if (docs.length) await veriKaynagi.sayimGeriAl(config.load(), docs);
    const pidler = JSON.parse(b.urunler).map((u) => u.id);
    db.tx(() => {
      // Yalnız hâlâ bu düzeltmeye bağlı kararlar döner; ürün sonradan yeniden düzeltildiyse o karar kalır.
      const bagli = new Set(db.all('SELECT session_id, product_id FROM count_karar WHERE birlesim=?', b.id).map((k) => `${k.session_id}|${k.product_id}`));
      db.run('DELETE FROM count_karar WHERE birlesim=?', b.id);
      for (const k of JSON.parse(b.eski)) {
        if (!bagli.has(`${k.session_id}|${k.product_id}`)) continue;
        db.run(
          'INSERT INTO count_karar(session_id, product_id, karar, sayilan, fark, belge, note, at, kullanici, birlesim) VALUES(?,?,?,?,?,?,?,?,?,?)',
          k.session_id, k.product_id, k.karar, k.sayilan, k.fark, k.belge, k.note, k.at, k.kullanici, k.birlesim || '',
        );
      }
      db.run('UPDATE sayim_birlesim SET geri_at=? WHERE id=?', Date.now(), b.id);
      if (docs.length) depo.sayimFarkiTazele(b.depo, pidler, { sonra: b.at });
    });
    log.bilgi(`${b.no} geri alındı (${docs.map((d) => d.belgeNo).join(', ') || 'Vega fişi yoktu'})`);
    depo.degisti();
    if (docs.length) depo.vegaYenile('sayım geri alındı').catch(() => {});
    return { ok: true, no: b.no };
  });
}

/** Yapılan birleşik düzeltmeler, yeniden eskiye. */
function gecmis() {
  return db.all('SELECT * FROM sayim_birlesim ORDER BY at DESC LIMIT 200').map((b) => {
    const belge = b.belge ? JSON.parse(b.belge) : null;
    const lines = belge?.lines || [];
    return {
      id: b.id,
      no: b.no,
      depo: b.depo,
      depoAd: depo.depoAdi(b.depo),
      at: b.at,
      geriAt: b.geri_at,
      urun: JSON.parse(b.urunler).length,
      artan: topla(lines.filter((l) => l.fark > 0), (l) => l.fark),
      eksilen: topla(lines.filter((l) => l.fark < 0), (l) => -l.fark),
      belgeler: (belge?.docs || []).map((d) => d.belgeNo),
      sayimlar: JSON.parse(b.sayimlar).map((id) => db.get('SELECT id, no, title, status FROM count_session WHERE id=?', id)).filter(Boolean),
    };
  });
}

/** Ürünün durumu tek satır metin (Excel). */
const durumMetni = (x) => [
  x.duzeltildi ? `Vega düzeltildi${x.birlesim ? ` (${x.birlesim.no})` : ''}` : '',
  ...x.aciklama,
  x.bekliyor ? 'Vega bekleniyor' : '',
  x.yenidenSayim ? `${x.yenidenSayim.no} ile yeniden sayılıyor` : '',
  ...x.nedenler,
].filter(Boolean).join(' · ');

async function excel(o) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Ortaş Depo Yönetici';
  const oz = wb.addWorksheet('Toplam');
  oz.addRow([`Birleşik sayım · ${o.depoAd} · ${new Date().toLocaleString('tr-TR')}`]).font = { bold: true, size: 13 };
  oz.addRow([]);
  oz.addRow(['', 'Ürün', 'Adet']).font = { bold: true };
  oz.addRow(['Yoktu, var oldu', o.toplam.artanUrun, o.toplam.artanAdet]);
  oz.addRow(['Vardı, eksik', o.toplam.eksilenUrun, -o.toplam.eksilenAdet]);
  oz.addRow(['Net fark', '', o.toplam.net]).font = { bold: true };
  if (!o.rafsiz) oz.addRow(['Sayımda bulunmayan (sayılmayan raf ve rafa kaldırılacak dahil)', o.toplam.eksikUrun, o.toplam.eksikAdet]);
  oz.addRow(['Fark yok', o.toplam.farksiz]);
  if (o.toplam.duzeltildi) oz.addRow(['Vega düzeltildi', o.toplam.duzeltildi]);
  oz.addRow([]);
  oz.addRow(['Sayım', 'Ürün', 'Sayan']).font = { bold: true };
  for (const s of o.sayimlar) oz.addRow([`${s.no} · ${s.title}`, s.urun, s.kisiler.join(', ')]);
  oz.columns.forEach((c, i) => { c.width = [38, 12, 30][i] || 14; });

  const ws = wb.addWorksheet('Ürünler');
  const baslik = ws.addRow(['Stok Kodu', 'Ürün Adı', 'Birim', o.rafsiz ? 'Sayan terminaller' : 'Sayılan raflar', 'Sayan', 'Sayılan', ...(o.rafsiz ? [] : ['Eksik']), 'Vega (sayım anında)', 'Vega (şimdi)', 'Fark (Vega)', 'Açıklama', 'Sayım']);
  baslik.font = { bold: true };
  baslik.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
  for (const x of o.urunler) {
    ws.addRow([x.code, x.name, x.unit, x.yerler.filter((y) => !y.eski).map((y) => `${y.yer}: ${y.adet}`).join(', '), x.kisiler.join(', '), x.sayilan,
      ...(o.rafsiz ? [] : [x.eksik]), x.vegaSayimda ?? x.vegaStock, x.vegaStock, x.fark, durumMetni(x), x.sayimNolar.join(', ')]);
  }
  const en = [24, 40, 10, 34, 22, 12, ...(o.rafsiz ? [] : [12]), 18, 14, 12, 70, 22];
  ws.columns.forEach((c, i) => { c.width = en[i] || 14; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: en.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { hesapla, yenidenSay, duzelt, topluDuzelt, geriAl, gecmis, excel };

// Sayım sonucu, bütün sayımların toplamı (Ortaş İsmail, 2026-12-25): "Sefa saydı, Batuhan saydı, verileri düzelttik; sonuç ne?"
// Sayım ekranı farkı yalnız o sayım için gösterir. Burada Vega'ya yazılan bütün sayım farkları ürün + depo başına toplanır:
// artı kalan "yoktu, var oldu", eksi kalan "vardı, eksik". Kaynak, yazılan fişlerin satırlarıdır (sayimYaz `lines`):
//  - satırdan "Stoğu düzelt" (count_karar DUZELTME)
//  - sayımın Vega'ya yazılarak onaylanması (count_session.vega_docs)
//  - birleştirilen sayımların ortak düzeltmesi (sayim_birlesim): fiş birden çok sayımındır, bir kez toplanır
// Sayılan bütün ürünler de listelenir (İsmail, 2026-12-31: "buyken bu yaptın, eklendi diye rapor lazım"): Vega'da kaçtı, kaç oldu, fark
// yoksa ya da yazılmadıysa o da görünür. `sayimlar` verilirse yalnız o sayımların sonucu; onaylanmış sayımlar da seçilebilir.
// Geri alınan fişin kaydı silindiği için toplama girmez. "Kabul edildi" denip Vega'ya yazılmamış farklar ayrı listededir.
const db = require('./db');
const depo = require('./depo');

const EPS = 1e-6;
const trSira = new Intl.Collator('tr', { numeric: true });
const yuvarla = (x) => Math.round(Number(x || 0) * 10000) / 10000;
const topla = (liste, al) => yuvarla(liste.reduce((t, x) => t + al(x), 0));
const coz = (metin) => {
  try {
    return metin ? JSON.parse(metin) : null;
  } catch {
    return null;
  }
};
const gunBasi = (gun, ek = 0) => {
  const t = new Date(`${gun}T00:00:00`);
  if (Number.isNaN(t.getTime())) return null;
  t.setDate(t.getDate() + ek);
  return t.getTime();
};

/** Seçilen sayımların satırları: ürün başına sayılan toplam ve sayan kişiler. */
function sayilanlar(sid) {
  const urunler = new Map();
  const kisiler = new Set();
  for (const l of db.all('SELECT product_id, counted, user FROM count_line WHERE session_id=?', sid)) {
    const u = urunler.get(l.product_id) || { sayilan: 0, sayanlar: new Set() };
    u.sayilan += Number(l.counted) || 0;
    if (l.user) { u.sayanlar.add(l.user); kisiler.add(l.user); }
    urunler.set(l.product_id, u);
  }
  return { urunler, kisiler };
}

/** Kayıtları ürün + depo başına toplar; aynı ürün birden çok sayımda düzeltildiyse farklar birbirini götürür. */
function urunBazinda(kayitlar) {
  const m = new Map();
  for (const k of kayitlar) {
    const anahtar = `${k.depo}|${k.productId}`;
    if (!m.has(anahtar)) m.set(anahtar, []);
    m.get(anahtar).push(k);
  }
  return [...m.values()].map((l) => {
    l.sort((a, b) => a.zaman - b.zaman);
    const p = depo.urun(l[0].productId);
    return {
      depo: l[0].depo,
      depoAd: depo.depoAdi(l[0].depo),
      productId: l[0].productId,
      ...depo.urunAdi(l[0].productId),
      birim: p ? p.unit : '',
      // İlk düzeltmeden önceki ve son düzeltmeden sonraki Vega stoku.
      once: l[0].once,
      sonra: l[l.length - 1].sonra,
      fark: topla(l, (x) => x.fark),
      sayanlar: [...new Set(l.flatMap((x) => x.sayanlar))].sort((a, b) => a.localeCompare(b, 'tr')),
      son: l[l.length - 1].zaman,
      kayitlar: l,
    };
  }).sort((a, b) => Math.abs(b.fark) - Math.abs(a.fark) || String(a.urunKod).localeCompare(String(b.urunKod), 'tr'));
}

/**
 * Sayılan ürünler, depo + ürün başına: son düzeltmeden sonra ne sayıldı, yazılmamış farkı var mı. Yeniden sayımın sonucu gelen üründe
 * eskisi sayılmaz; aynı rafta son sayılan geçerlidir (Birleştir ekranıyla aynı kural). Onay bekleyen sayım yoksa son onaylanan alınır.
 * `duzeltme`: Map(depo|ürün → { at }), `sec`: seçilen sayımlar (null = hepsi).
 */
function sayilanUrunler({ dp, sec, duzeltme }) {
  const oturumlar = new Map(db.all("SELECT id, no, title, status, kind, depo FROM count_session WHERE status<>'CANCELLED'").filter((s) => (dp === null || s.depo === dp) && (!sec || sec.has(s.id))).map((s) => [s.id, s]));
  const m = new Map();
  for (const l of db.all('SELECT session_id, shelf, product_id, counted, user, submitted_at, ref_ts FROM count_line')) {
    const s = oturumlar.get(l.session_id);
    if (!s) continue;
    const k = `${s.depo}|${l.product_id}`;
    if (!m.has(k)) m.set(k, { depo: s.depo, productId: l.product_id, satirlar: [] });
    m.get(k).satirlar.push({ ...l, s });
  }
  // Raflı sayımda ürünün kayıtlı olduğu ama hiçbir sayımda sayılmayan raf: "fark yok" denemez.
  const sayilanRaf = new Set();
  for (const r of db.all('SELECT session_id, shelf FROM count_shelf')) if (oturumlar.has(r.session_id)) sayilanRaf.add(`${oturumlar.get(r.session_id).depo}|${r.shelf}`);
  const kalanRaf = new Map();
  for (const r of db.all('SELECT depo, product_id, shelf, qty FROM location WHERE qty>0')) {
    const k = `${r.depo}|${r.product_id}`;
    if (!m.has(k) || !r.shelf || r.shelf.startsWith('#') || sayilanRaf.has(`${r.depo}|${r.shelf}`) || depo.ozelRafMi(r.shelf)) continue;
    kalanRaf.set(k, [...(kalanRaf.get(k) || []), r]);
  }
  const donuk = new Map(db.all('SELECT session_id, product_id, durum, fark, detay FROM count_urun').map((r) => [`${r.session_id}|${r.product_id}`, r]));
  const atalar = new Map();
  const ata = (id) => {
    if (!atalar.has(id)) atalar.set(id, depo.sayimAtalari(id));
    return atalar.get(id);
  };
  for (const [k, u] of m) {
    const hepsi = u.satirlar;
    u.sayanlar = [...new Set(hepsi.map((l) => l.user).filter(Boolean))];
    u.sayimlar = [...new Map(hepsi.map((l) => [l.s.id, l.s.no]))].map(([id, no]) => ({ id, no }));
    u.zaman = Math.max(...hepsi.map((l) => l.submitted_at));
    let l = hepsi.filter((x) => x.s.status !== 'APPROVED');
    if (!l.length) {
      const son = hepsi.reduce((a, x) => (x.submitted_at > a.submitted_at ? x : a));
      l = hepsi.filter((x) => x.s.id === son.s.id);
    }
    const eski = new Set(l.flatMap((x) => [...ata(x.s.id)]));
    l = l.filter((x) => !eski.has(x.s.id));
    if (!l.length) l = hepsi;
    const rafli = l.filter((x) => x.s.kind !== 'RAFSIZ');
    const an = (x) => x.ref_ts || x.submitted_at;
    const raf = new Map();
    for (const x of rafli) if (!raf.has(x.shelf) || an(raf.get(x.shelf)) <= an(x)) raf.set(x.shelf, x);
    const gecerli = rafli.length ? [...raf.values()] : l;
    u.sayilan = topla(gecerli, (x) => Number(x.counted) || 0);
    const kalan = rafli.length ? kalanRaf.get(k) || [] : [];
    u.kalanRaflar = kalan.map((r) => r.shelf);
    u.kalanAdet = topla(kalan, (r) => r.qty);
    // Son düzeltmeden sonra sayılmadıysa yazılacak bir şey kalmamıştır.
    const son = l.reduce((a, x) => (an(x) > an(a) ? x : a));
    if (u.zaman <= (duzeltme.get(k)?.at || 0)) u.bekleyen = 0;
    else {
      const d = donuk.get(`${son.s.id}|${u.productId}`);
      const donmus = d && d.durum === 'TAMAM' && d.fark !== null;
      const buSayimda = topla(l.filter((x) => x.s.id === son.s.id), (x) => Number(x.counted) || 0);
      // Sayılmayan raftaki kayıt ve rafa bekleyen var sayılmaz: fark Vega'ya göredir (Birleştir ekranıyla aynı kural).
      if (rafli.length) u.bekleyen = donmus ? yuvarla(d.fark - topla(kalan, (r) => r.qty) - (coz(d.detay)?.bekleyenSayilan || 0)) : null;
      else u.bekleyen = donmus ? yuvarla(d.fark + u.sayilan - buSayimda) : yuvarla(u.sayilan - depo.vegaStok(u.productId, u.depo));
    }
    delete u.satirlar;
  }
  return m;
}

/** Bütün düzeltmelerin son zamanı (süzgeçsiz): Map(depo|ürün → { at, bizim }). `bizim`: seçilen sayımlardan biriyle yapıldı. */
function sonDuzeltmeler(sec) {
  const m = new Map();
  const ekle = (dNo, pid, at, bizim) => {
    const k = `${dNo}|${pid}`;
    const x = m.get(k) || { at: 0, bizim: false };
    m.set(k, { at: Math.max(x.at, at), bizim: x.bizim || bizim });
  };
  const bizimMi = (id) => !sec || sec.has(id);
  for (const k of db.all("SELECT k.session_id, k.product_id, k.at, s.depo FROM count_karar k JOIN count_session s ON s.id=k.session_id WHERE k.karar='DUZELTME'")) ekle(k.depo, k.product_id, k.at, bizimMi(k.session_id));
  for (const s of db.all("SELECT id, depo, vega_docs, vega_written_at, closed_at, created_at FROM count_session WHERE status='APPROVED' AND vega_docs IS NOT NULL")) {
    for (const l of coz(s.vega_docs)?.lines || []) ekle(s.depo, l.stokno, s.vega_written_at || s.closed_at || s.created_at, bizimMi(s.id));
  }
  for (const b of db.all('SELECT depo, sayimlar, urunler, at FROM sayim_birlesim WHERE geri_at IS NULL')) {
    const bizim = (coz(b.sayimlar) || []).some(bizimMi);
    for (const u of coz(b.urunler) || []) ekle(b.depo, u.id, b.at, bizim);
  }
  return m;
}

/** { bas, bit: 'YYYY-AA-GG' (düzeltme/onay günü, düzeltilmediyse sayıldığı gün; boş = hepsi), depo, kisi: sayan, sayimlar: [id] } */
function hesapla({ bas = '', bit = '', depo: depoNo = '', kisi = '', sayimlar: secilen = [] } = {}) {
  const sec = secilen.length ? new Set(secilen.map(String)) : null;
  const ilk = bas ? gunBasi(bas) : null;
  const son = bit ? gunBasi(bit, 1) : null;
  const aralikta = (t) => (ilk === null || t >= ilk) && (son === null || t < son);
  const dp = depo.depoSuzgec(depoNo);

  const kararlar = new Map();
  for (const k of db.all('SELECT * FROM count_karar')) {
    if (!kararlar.has(k.session_id)) kararlar.set(k.session_id, []);
    kararlar.get(k.session_id).push(k);
  }
  const zamanlar = new Map(db.all('SELECT session_id, MAX(submitted_at) AS at FROM count_line GROUP BY session_id').map((r) => [r.session_id, r.at]));
  const yazilan = [];
  const kabulEdilen = [];
  const sayimlar = [];
  for (const s of db.all('SELECT * FROM count_session')) {
    if ((dp !== null && s.depo !== dp) || (sec && !sec.has(s.id))) continue;
    const kararlari = kararlar.get(s.id) || [];
    if (s.status === 'CANCELLED' && !kararlari.length) continue;
    const { urunler, kisiler } = sayilanlar(s.id);
    const kayit = (pid, x) => ({
      sayimId: s.id,
      sayimNo: s.no,
      baslik: s.title,
      depo: s.depo,
      productId: pid,
      sayilan: yuvarla(urunler.get(pid)?.sayilan),
      sayanlar: [...(urunler.get(pid)?.sayanlar || [])],
      ...x,
    });
    const buYazilan = [];

    const onay = s.status === 'APPROVED' ? coz(s.vega_docs) : null;
    const onayZamani = s.vega_written_at || s.closed_at || s.created_at;
    const onaylaYazilan = new Set();
    for (const l of onay?.lines || []) {
      const pid = String(l.stokno);
      onaylaYazilan.add(pid);
      const fis = (onay.docs || []).find((d) => Boolean(d.giris) === l.fark > 0);
      if (aralikta(onayZamani)) buYazilan.push(kayit(pid, { yol: 'ONAY', zaman: onayZamani, once: l.once, sonra: l.hedef, fark: yuvarla(l.fark), belgeNo: fis ? fis.belgeNo : '' }));
    }

    let ozet = null;
    for (const k of kararlari) {
      const pid = String(k.product_id);
      if (!aralikta(k.at)) continue;
      if (k.karar === 'DUZELTME') {
        // Belge yoksa Vega stoku zaten sayılana eşitti, fiş kesilmedi.
        const belge = coz(k.belge);
        if (!belge) continue;
        const satirlar = (belge.lines || []).filter((l) => String(l.stokno) === pid);
        const fark = satirlar.length ? topla(satirlar, (l) => l.fark) : yuvarla(k.fark);
        buYazilan.push(kayit(pid, {
          yol: 'DUZELTME',
          zaman: k.at,
          once: satirlar.length ? satirlar[0].once : null,
          sonra: satirlar.length ? satirlar[satirlar.length - 1].hedef : null,
          fark,
          belgeNo: (belge.docs || []).map((d) => d.belgeNo).join(', '),
          // 3.3.1 ve öncesinde ikinci düzeltme öncekinin satırını ezerdi: fişi var, miktarı kayıtlı değil.
          eksikKayit: (belge.docs || []).length > Math.max(1, satirlar.length),
        }));
      } else if (k.karar === 'KABUL' && s.status !== 'CANCELLED' && !onaylaYazilan.has(pid)) {
        // Karardan sonra yeniden sayılıp toplamı değişen ürün yeniden karar bekler (sayım ekranıyla aynı kural).
        if (Math.abs(k.sayilan - yuvarla(urunler.get(pid)?.sayilan)) > EPS) continue;
        // Süren sayımda fark ekrandakiyle aynı olsun; onaylanmış sayımda karar anındaki fark.
        if (s.status !== 'APPROVED' && !ozet) ozet = new Map(depo.sayimOzet(s.id).urunler.map((u) => [u.productId, u]));
        const u = ozet && ozet.get(pid);
        const fark = yuvarla(u ? u.fark : k.fark);
        if (Math.abs(fark) > EPS) kabulEdilen.push(kayit(pid, { yol: 'KABUL', zaman: k.at, once: null, sonra: null, fark, belgeNo: '' }));
      }
    }

    yazilan.push(...buYazilan);
    const sonSayim = zamanlar.get(s.id) || 0;
    if (buYazilan.length || (s.status === 'APPROVED' && aralikta(onayZamani)) || (s.status !== 'CANCELLED' && urunler.size && aralikta(sonSayim))) {
      sayimlar.push({
        id: s.id,
        no: s.no,
        baslik: s.title,
        depoAd: depo.depoAdi(s.depo),
        durum: s.status,
        zaman: Math.max(...buYazilan.map((x) => x.zaman), s.status === 'APPROVED' && aralikta(onayZamani) ? onayZamani : 0) || sonSayim,
        sayanlar: [...kisiler].sort((a, b) => a.localeCompare(b, 'tr')),
        urun: urunler.size,
        yazilan: buYazilan.length,
        artan: topla(buYazilan.filter((x) => x.fark > 0), (x) => x.fark),
        eksilen: topla(buYazilan.filter((x) => x.fark < 0), (x) => -x.fark),
      });
    }
  }

  for (const b of db.all('SELECT * FROM sayim_birlesim WHERE geri_at IS NULL')) {
    if ((dp !== null && b.depo !== dp) || !aralikta(b.at)) continue;
    const birlesenIdler = coz(b.sayimlar) || [];
    if (sec && !birlesenIdler.some((id) => sec.has(id))) continue;
    // Birleşenlerin yalnız bir kısmı seçildiyse öteki sayımların düzeltmeleri karışmaz: yalnız seçilenlerde sayılan ürünler.
    const secilenler = sec ? birlesenIdler.filter((id) => sec.has(id)) : birlesenIdler;
    const sayildi = secilenler.length < birlesenIdler.length
      ? new Set(db.all('SELECT DISTINCT product_id FROM count_line WHERE session_id IN (SELECT value FROM json_each(?))', JSON.stringify(secilenler)).map((r) => r.product_id))
      : null;
    const belge = coz(b.belge);
    const urunleri = new Map((coz(b.urunler) || []).map((u) => [String(u.id), u]));
    const noList = birlesenIdler.map((id) => db.get('SELECT no FROM count_session WHERE id=?', id)?.no).filter(Boolean);
    const birlesenler = noList.length > 5 ? `${noList.slice(0, 4).join(' + ')} + ${noList.length - 4} sayım` : noList.join(' + ');
    const buYazilan = (belge?.lines || []).filter((l) => !sayildi || sayildi.has(String(l.stokno))).map((l) => {
      const u = urunleri.get(String(l.stokno));
      const fis = (belge.docs || []).find((d) => Boolean(d.giris) === l.fark > 0);
      return {
        sayimId: b.id, sayimNo: b.no, baslik: birlesenler, birlesim: true, depo: b.depo, productId: String(l.stokno),
        sayilan: yuvarla(u?.sayilan), sayanlar: u?.kisiler || [], yol: 'BIRLESIK', zaman: b.at,
        once: l.once, sonra: l.hedef, fark: yuvarla(l.fark), belgeNo: fis ? fis.belgeNo : '',
      };
    });
    if (!buYazilan.length) continue;
    yazilan.push(...buYazilan);
    sayimlar.push({
      id: b.id, no: b.no, baslik: `Birleşik: ${birlesenler}`, birlesim: true, depoAd: depo.depoAdi(b.depo), durum: 'BIRLESIK', zaman: b.at,
      sayanlar: [...new Set(buYazilan.flatMap((x) => x.sayanlar))].sort((x, z) => x.localeCompare(z, 'tr')),
      // Katılan sayımlarda sayılan bütün ürünler; önceden yalnız düzeltilenler yazılıyordu (İsmail: "1300 ürün saymış olamaz").
      urun: db.get('SELECT COUNT(DISTINCT product_id) AS n FROM count_line WHERE session_id IN (SELECT value FROM json_each(?))', JSON.stringify(secilenler)).n,
      yazilan: buYazilan.length,
      artan: topla(buYazilan.filter((x) => x.fark > 0), (x) => x.fark),
      eksilen: topla(buYazilan.filter((x) => x.fark < 0), (x) => -x.fark),
    });
  }

  // Farkı birleşik fişle yazılan sayım "yazılmadı" görünmesin: hangi birleşik düzeltmede olduğu yazılır.
  const birlesikNo = new Map();
  for (const b of db.all('SELECT no, sayimlar FROM sayim_birlesim WHERE geri_at IS NULL ORDER BY at')) for (const id of coz(b.sayimlar) || []) birlesikNo.set(id, [...(birlesikNo.get(id) || []), b.no]);
  for (const s of sayimlar) s.birlesikler = birlesikNo.get(s.id) || [];

  // Sayılan ürünler + sayılmadan düzeltilenler ("sayılmayan stoklu ürünleri ekle").
  const duzeltilen = new Map(urunBazinda(yazilan).map((u) => [`${u.depo}|${u.productId}`, u]));
  const duzeltme = sonDuzeltmeler(sec);
  const sayilanlarM = sayilanUrunler({ dp, sec, duzeltme });
  const hepsi = [];
  for (const k of new Set([...sayilanlarM.keys(), ...duzeltilen.keys()])) {
    const s = sayilanlarM.get(k);
    const d = duzeltilen.get(k);
    const dz = duzeltme.get(k);
    const kapali = Boolean(s && dz && s.zaman <= dz.at);
    // Düzeltilen ürün düzeltildiği güne, düzeltilmeyen sayıldığı güne aittir.
    if (!d && !aralikta(kapali ? dz.at : s.zaman)) continue;
    const { depo: dNo, productId } = d || s;
    const p = depo.urun(productId);
    const simdi = depo.vegaStok(productId, dNo);
    const bekleyen = s ? s.bekleyen : 0;
    const yazilmadi = bekleyen === null || Math.abs(bekleyen) > EPS;
    const rafKaldi = Boolean(s?.kalanRaflar.length);
    // Eksik, sayılmayan rafta görünen kadarsa önce o raf sayılmalı; "yazılmadı" demek fişi kestirirdi.
    const rafaBagli = rafKaldi && bekleyen !== null && bekleyen < -EPS && -bekleyen <= s.kalanAdet + EPS;
    hepsi.push({
      depo: dNo,
      depoAd: depo.depoAdi(dNo),
      productId,
      ...depo.urunAdi(productId),
      birim: p ? p.unit : '',
      sayilmadi: !s,
      sayilan: s ? s.sayilan : 0,
      once: d ? d.once : simdi,
      sonra: d ? d.sonra : simdi,
      fark: d ? d.fark : 0,
      // Sıra: yazılmamış fark ve sayılmamış raf, bitmiş görünmesin.
      sonuc: yazilmadi && !rafaBagli ? 'YAZILMADI' : d && d.fark > EPS ? 'EKLENDI' : d && d.fark < -EPS ? 'DUSULDU' : kapali && !dz.bizim ? 'BASKA' : rafKaldi && !kapali ? 'RAF_KALDI' : d ? 'DENGELI' : 'FARK_YOK',
      bekleyen,
      kalanRaflar: s && !kapali ? s.kalanRaflar : [],
      sayanlar: [...new Set([...(d?.sayanlar || []), ...(s?.sayanlar || [])])].sort((a, b) => a.localeCompare(b, 'tr')),
      sayimlar: s ? s.sayimlar : [],
      belgeler: d ? [...new Set(d.kayitlar.map((x) => x.belgeNo).filter(Boolean))] : [],
      son: Math.max(d?.son || 0, s?.zaman || 0),
    });
  }

  const kisiler = [...new Set([...hepsi, ...yazilan, ...kabulEdilen, ...sayimlar].flatMap((x) => x.sayanlar))].sort((a, b) => a.localeCompare(b, 'tr'));
  const kisinin = (x) => !kisi || x.sayanlar.includes(kisi);
  const urunler = urunBazinda(yazilan.filter(kisinin));
  const artan = urunler.filter((u) => u.fark > EPS);
  const eksilen = urunler.filter((u) => u.fark < -EPS);
  const yazilmayan = urunBazinda(kabulEdilen.filter(kisinin)).filter((u) => Math.abs(u.fark) > EPS);
  const sayilan = hepsi.filter(kisinin).sort((a, b) => Math.abs(b.fark) - Math.abs(a.fark) || trSira.compare(a.urunKod, b.urunKod));
  const kac = (f) => sayilan.filter(f).length;
  const artanAdet = topla(artan, (u) => u.fark);
  const eksilenAdet = topla(eksilen, (u) => -u.fark);
  return {
    toplam: {
      sayilanUrun: kac((u) => !u.sayilmadi),
      sayilanAdet: topla(sayilan, (u) => u.sayilan),
      farksizUrun: kac((u) => u.sonuc === 'FARK_YOK'),
      yazilmadiUrun: kac((u) => u.sonuc === 'YAZILMADI'),
      rafKaldiUrun: kac((u) => u.sonuc === 'RAF_KALDI'),
      sayilmadanUrun: kac((u) => u.sayilmadi),
      artanUrun: artan.length,
      artanAdet,
      eksilenUrun: eksilen.length,
      eksilenAdet,
      net: yuvarla(artanAdet - eksilenAdet),
      // Farklı sayımlardaki düzeltmeleri birbirini götüren ürünler: iki listede de yoktur.
      dengeli: urunler.length - artan.length - eksilen.length,
      eksikKayit: urunler.filter((u) => u.kayitlar.some((k) => k.eksikKayit)).length,
    },
    sayilan,
    artan,
    eksilen,
    yazilmayan,
    sayimlar: sayimlar.filter(kisinin).sort((a, b) => b.zaman - a.zaman),
    kisiler,
  };
}

/** Ürünün sonucu tek satır metin (Excel). */
const adetli = (n) => `${n > 0 ? '+' : ''}${n}`;
function sonucMetni(u) {
  const l = [];
  if (u.fark > EPS) l.push(`Eklendi (${adetli(u.fark)})`);
  else if (u.fark < -EPS) l.push(`Düşüldü (${u.fark})`);
  if (u.sonuc === 'YAZILMADI') l.push(u.bekleyen === null ? 'Vega karşılaştırması bekliyor' : `Vega'ya yazılmamış fark: ${adetli(u.bekleyen)}`);
  if (u.kalanRaflar.length) l.push(`Sayılmayan raf: ${u.kalanRaflar.join(', ')}`);
  if (u.sayilmadi) l.push('Sayılmadan düzeltildi');
  if (u.sonuc === 'BASKA') l.push('Başka bir sayımla düzeltildi');
  if (!l.length) l.push(u.sonuc === 'DENGELI' ? 'Düzeltmeler birbirini götürdü' : 'Fark yok');
  return l.join(' · ');
}

const tarihSaat = (ts) => (ts ? new Date(ts).toLocaleString('tr-TR') : '');

async function excel(rapor, { bas, bit, depoAd, kisi }) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Ortaş Depo Yönetici';
  const sayfa = (ad, basliklar, satirlar, genislik) => {
    const ws = wb.addWorksheet(ad);
    const b = ws.addRow(basliklar);
    b.font = { bold: true };
    b.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    for (const s of satirlar) ws.addRow(s);
    ws.columns.forEach((c, i) => { c.width = genislik[i] || 14; });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: basliklar.length } };
    return ws;
  };
  const t = rapor.toplam;
  const oz = wb.addWorksheet('Toplam');
  oz.addRow([`Sayım sonucu · ${bas || bit ? `${bas || '…'} / ${bit || '…'}` : 'bütün sayımlar'}${depoAd ? ` · ${depoAd}` : ''}${kisi ? ` · sayan: ${kisi}` : ''}`]).font = { bold: true, size: 13 };
  oz.addRow([]);
  oz.addRow(['', 'Ürün', 'Adet']).font = { bold: true };
  oz.addRow(['Sayılan', t.sayilanUrun, t.sayilanAdet]);
  oz.addRow(['Fark çıkmadı', t.farksizUrun]);
  if (t.yazilmadiUrun) oz.addRow(["Farkı Vega'ya yazılmadı", t.yazilmadiUrun]);
  if (t.rafKaldiUrun) oz.addRow(['Sayılmayan rafı var', t.rafKaldiUrun]);
  oz.addRow(['Yoktu, var oldu', t.artanUrun, t.artanAdet]);
  oz.addRow(['Vardı, eksik', t.eksilenUrun, -t.eksilenAdet]);
  oz.addRow(['Net fark', '', t.net]).font = { bold: true };
  oz.columns.forEach((c, i) => { c.width = i ? 14 : 34; });

  const urunBaslik = ['Stok Kodu', 'Ürün Adı', 'Birim', 'Depo', 'Vega önce', 'Vega sonra', 'Fark', 'Sayan', 'Sayım', 'Vega fişi', 'Son düzeltme'];
  const urunSatir = (u) => [u.urunKod, u.urunAd, u.birim, u.depoAd, u.once, u.sonra, u.fark, u.sayanlar.join(', '),
    [...new Set(u.kayitlar.map((k) => k.sayimNo))].join(', '), u.kayitlar.map((k) => k.belgeNo).filter(Boolean).join(', '), tarihSaat(u.son)];
  const urunGenislik = [24, 40, 10, 16, 12, 12, 12, 22, 20, 24, 20];
  sayfa('Sayılan ürünler', ['Stok Kodu', 'Ürün Adı', 'Birim', 'Depo', 'Sayılan', 'Vega önce', 'Vega sonra', 'Fark', 'Sonuç', 'Sayan', 'Sayım', 'Vega fişi', 'Tarih'],
    rapor.sayilan.map((u) => [u.urunKod, u.urunAd, u.birim, u.depoAd, u.sayilmadi ? '' : u.sayilan, u.once, u.sonra, u.fark, sonucMetni(u), u.sayanlar.join(', '),
      u.sayimlar.map((s) => s.no).join(', '), u.belgeler.join(', '), tarihSaat(u.son)]),
    [24, 40, 10, 16, 12, 12, 12, 12, 40, 22, 24, 24, 20]);
  sayfa('Yoktu, var oldu', urunBaslik, rapor.artan.map(urunSatir), urunGenislik);
  sayfa('Vardı, eksik', urunBaslik, rapor.eksilen.map(urunSatir), urunGenislik);
  if (rapor.yazilmayan.length) {
    sayfa("Vega'ya yazılmadı", ['Stok Kodu', 'Ürün Adı', 'Birim', 'Depo', 'Fark', 'Sayan', 'Sayım', 'Kabul'],
      rapor.yazilmayan.map((u) => [u.urunKod, u.urunAd, u.birim, u.depoAd, u.fark, u.sayanlar.join(', '), [...new Set(u.kayitlar.map((k) => k.sayimNo))].join(', '), tarihSaat(u.son)]),
      [24, 40, 10, 16, 12, 22, 20, 20]);
  }
  sayfa('Sayımlar', ['Sayım', 'Başlık', 'Depo', 'Sayan', 'Sayılan ürün', 'Düzeltilen ürün', 'Var oldu (adet)', 'Eksik (adet)', 'Birleşik düzeltme', 'Tarih'],
    rapor.sayimlar.map((s) => [s.no, s.baslik, s.depoAd, s.sayanlar.join(', '), s.urun, s.yazilan, s.artan, -s.eksilen, s.birlesikler.join(', '), tarihSaat(s.zaman)]),
    [14, 30, 16, 26, 14, 16, 16, 14, 20, 20]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { hesapla, excel };

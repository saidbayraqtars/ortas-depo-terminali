// Sayım sonucu, bütün sayımların toplamı (Ortaş İsmail, 2026-12-25): "Sefa saydı, Batuhan saydı, verileri düzelttik; sonuç ne?"
// Sayım ekranı farkı yalnız o sayım için gösterir. Burada Vega'ya yazılan bütün sayım farkları ürün + depo başına toplanır:
// artı kalan "yoktu, var oldu", eksi kalan "vardı, eksik". Kaynak, yazılan fişlerin satırlarıdır (sayimYaz `lines`):
//  - satırdan "Stoğu düzelt" (count_karar DUZELTME)
//  - sayımın Vega'ya yazılarak onaylanması (count_session.vega_docs)
//  - birleştirilen sayımların ortak düzeltmesi (sayim_birlesim): fiş birden çok sayımındır, bir kez toplanır
// Geri alınan fişin kaydı silindiği için toplama girmez. "Kabul edildi" denip Vega'ya yazılmamış farklar ayrı listededir.
const db = require('./db');
const depo = require('./depo');

const EPS = 1e-6;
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

/** { bas, bit: 'YYYY-AA-GG' (düzeltme/onay günü, boş = hepsi), depo, kisi: sayan } */
function hesapla({ bas = '', bit = '', depo: depoNo = '', kisi = '' } = {}) {
  const ilk = bas ? gunBasi(bas) : null;
  const son = bit ? gunBasi(bit, 1) : null;
  const aralikta = (t) => (ilk === null || t >= ilk) && (son === null || t < son);
  const dp = depo.depoSuzgec(depoNo);

  const kararlar = new Map();
  for (const k of db.all('SELECT * FROM count_karar')) {
    if (!kararlar.has(k.session_id)) kararlar.set(k.session_id, []);
    kararlar.get(k.session_id).push(k);
  }
  const yazilan = [];
  const kabulEdilen = [];
  const sayimlar = [];
  for (const s of db.all('SELECT * FROM count_session')) {
    if (dp !== null && s.depo !== dp) continue;
    const kararlari = kararlar.get(s.id) || [];
    if (s.status !== 'APPROVED' && !kararlari.length) continue;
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
    if (buYazilan.length || (s.status === 'APPROVED' && aralikta(onayZamani))) {
      sayimlar.push({
        id: s.id,
        no: s.no,
        baslik: s.title,
        depoAd: depo.depoAdi(s.depo),
        durum: s.status,
        zaman: Math.max(...buYazilan.map((x) => x.zaman), s.status === 'APPROVED' && aralikta(onayZamani) ? onayZamani : 0),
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
    const belge = coz(b.belge);
    const urunleri = new Map((coz(b.urunler) || []).map((u) => [String(u.id), u]));
    const noList = (coz(b.sayimlar) || []).map((id) => db.get('SELECT no FROM count_session WHERE id=?', id)?.no).filter(Boolean);
    const birlesenler = noList.length > 5 ? `${noList.slice(0, 4).join(' + ')} + ${noList.length - 4} sayım` : noList.join(' + ');
    const buYazilan = (belge?.lines || []).map((l) => {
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
      urun: urunleri.size,
      yazilan: buYazilan.length,
      artan: topla(buYazilan.filter((x) => x.fark > 0), (x) => x.fark),
      eksilen: topla(buYazilan.filter((x) => x.fark < 0), (x) => -x.fark),
    });
  }

  const kisiler = [...new Set([...yazilan, ...kabulEdilen, ...sayimlar].flatMap((x) => x.sayanlar))].sort((a, b) => a.localeCompare(b, 'tr'));
  const kisinin = (x) => !kisi || x.sayanlar.includes(kisi);
  const urunler = urunBazinda(yazilan.filter(kisinin));
  const artan = urunler.filter((u) => u.fark > EPS);
  const eksilen = urunler.filter((u) => u.fark < -EPS);
  const yazilmayan = urunBazinda(kabulEdilen.filter(kisinin)).filter((u) => Math.abs(u.fark) > EPS);
  const artanAdet = topla(artan, (u) => u.fark);
  const eksilenAdet = topla(eksilen, (u) => -u.fark);
  return {
    toplam: {
      artanUrun: artan.length,
      artanAdet,
      eksilenUrun: eksilen.length,
      eksilenAdet,
      net: yuvarla(artanAdet - eksilenAdet),
      // Farklı sayımlardaki düzeltmeleri birbirini götüren ürünler: iki listede de yoktur.
      dengeli: urunler.length - artan.length - eksilen.length,
      eksikKayit: urunler.filter((u) => u.kayitlar.some((k) => k.eksikKayit)).length,
    },
    artan,
    eksilen,
    yazilmayan,
    sayimlar: sayimlar.filter(kisinin).sort((a, b) => b.zaman - a.zaman),
    kisiler,
  };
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
  oz.addRow(['Yoktu, var oldu', t.artanUrun, t.artanAdet]);
  oz.addRow(['Vardı, eksik', t.eksilenUrun, -t.eksilenAdet]);
  oz.addRow(['Net fark', '', t.net]).font = { bold: true };
  oz.columns.forEach((c, i) => { c.width = i ? 14 : 34; });

  const urunBaslik = ['Stok Kodu', 'Ürün Adı', 'Birim', 'Depo', 'Vega önce', 'Vega sonra', 'Fark', 'Sayan', 'Sayım', 'Vega fişi', 'Son düzeltme'];
  const urunSatir = (u) => [u.urunKod, u.urunAd, u.birim, u.depoAd, u.once, u.sonra, u.fark, u.sayanlar.join(', '),
    [...new Set(u.kayitlar.map((k) => k.sayimNo))].join(', '), u.kayitlar.map((k) => k.belgeNo).filter(Boolean).join(', '), tarihSaat(u.son)];
  const urunGenislik = [24, 40, 10, 16, 12, 12, 12, 22, 20, 24, 20];
  sayfa('Yoktu, var oldu', urunBaslik, rapor.artan.map(urunSatir), urunGenislik);
  sayfa('Vardı, eksik', urunBaslik, rapor.eksilen.map(urunSatir), urunGenislik);
  if (rapor.yazilmayan.length) {
    sayfa("Vega'ya yazılmadı", ['Stok Kodu', 'Ürün Adı', 'Birim', 'Depo', 'Fark', 'Sayan', 'Sayım', 'Kabul'],
      rapor.yazilmayan.map((u) => [u.urunKod, u.urunAd, u.birim, u.depoAd, u.fark, u.sayanlar.join(', '), [...new Set(u.kayitlar.map((k) => k.sayimNo))].join(', '), tarihSaat(u.son)]),
      [24, 40, 10, 16, 12, 22, 20, 20]);
  }
  sayfa('Sayımlar', ['Sayım', 'Başlık', 'Depo', 'Sayan', 'Sayılan ürün', 'Düzeltilen ürün', 'Var oldu (adet)', 'Eksik (adet)', 'Tarih'],
    rapor.sayimlar.map((s) => [s.no, s.baslik, s.depoAd, s.sayanlar.join(', '), s.urun, s.yazilan, s.artan, -s.eksilen, tarihSaat(s.zaman)]),
    [14, 30, 16, 26, 14, 16, 16, 14, 20]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { hesapla, excel };

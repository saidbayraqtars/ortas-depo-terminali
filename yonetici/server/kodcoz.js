// Yapıştırılan stok kodlarını ürüne çevirir (Sayım › Ürüne göre). Ortaş İsmail, 2027-01-02: yapıştırılan ürünlerin bir kısmı okunmuyordu.
// Ortaş kartlarında: 360 kod iki ayrı kartta (çoğunda biri pasif), 11.908 kodda İ var (listelerde I yazılabiliyor), bazı kodların içinde
// virgül, çift boşluk ya da görünmez karakter var.

const temizle = (s) => String(s ?? '').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim().replace(/^"(.*)"$/, '$1').trim();
const trBuyuk = (s) => temizle(s).toLocaleUpperCase('tr-TR');
/** Büyük/küçük harf ve İ/ı/I farkı yok. */
const gevsek = (s) => temizle(s).replace(/[İıi]/g, 'I').toLocaleUpperCase('en-US');
/** Ayrıca boşluk, tire, eğik çizgi ve nokta yok. Virgül kalır: "12,5x750" ile "125x750" ayrı üründür. */
const siki = (s) => gevsek(s).replace(/[\s\-_/.]/g, '');
const SIKI_EN_AZ = 5;

const koy = (m, k, v) => {
  if (!k) return;
  const l = m.get(k);
  if (!l) m.set(k, [v]);
  else if (!l.includes(v)) l.push(v);
};

// 127 bin kartın dizini her tuşta kurulmasın; kartlar ya da barkodlar yeniden okununca yenilenir.
let dizin = null;
function dizinAl(goruntu) {
  if (dizin && dizin.products === goruntu.products && dizin.barcodes === goruntu.barcodes) return dizin;
  const d = { products: goruntu.products, barcodes: goruntu.barcodes, kart: new Map(), tam: new Map(), tr: new Map(), gevsek: new Map(), siki: new Map(), barkod: new Map() };
  for (const p of goruntu.products) {
    const id = String(p.id);
    d.kart.set(id, p);
    koy(d.tam, temizle(p.code), id);
    koy(d.tr, trBuyuk(p.code), id);
    koy(d.gevsek, gevsek(p.code), id);
    koy(d.siki, siki(p.code), id);
  }
  for (const [pid, l] of Object.entries(goruntu.barcodes || {})) for (const b of l) koy(d.barkod, temizle(b), String(pid));
  dizin = d;
  return d;
}

/**
 * Dönen: { idler (girildiği sırada, tekrarsız), bulunamayan: [girdi], yakin: [{ girdi, kod }] (yazımı farklı ama tek karta uyan) }.
 * `stoklu(id)`: aynı kod birden çok karttaysa hangisi yaşıyor; hiçbiri ya da birkaçı stokluysa hepsi girer, ürün sessizce düşmez.
 */
function coz(goruntu, metin, stoklu = () => false) {
  const d = dizinAl(goruntu);
  const sec = (l) => {
    const ids = l.filter((id) => d.kart.has(id));
    if (ids.length < 2) return ids;
    const aktif = ids.filter((id) => !d.kart.get(id).pasif);
    const aday = aktif.length ? aktif : ids;
    const canli = aday.filter((id) => stoklu(id));
    return canli.length ? canli : aday;
  };
  const yakin = [];
  const bul = (g) => {
    for (const l of [d.tam.get(g), d.tr.get(trBuyuk(g)), d.barkod.get(g), d.gevsek.get(gevsek(g))]) {
      const ids = l ? sec(l) : [];
      if (ids.length) return ids;
    }
    const k = siki(g);
    const l = k.length >= SIKI_EN_AZ ? d.siki.get(k) || [] : [];
    // Yalnız tek bir koda uyuyorsa; iki ayrı kod aynı biçime iniyorsa hangisi olduğu bilinemez.
    if (!l.length || new Set(l.map((id) => gevsek(d.kart.get(id).code))).size > 1) return [];
    const ids = sec(l);
    yakin.push({ girdi: g, kod: d.kart.get(ids[0]).code });
    return ids;
  };
  const idler = new Set();
  const bulunamayan = new Set();
  const dene = (g) => {
    const ids = bul(g);
    ids.forEach((id) => idler.add(id));
    return ids.length > 0;
  };
  const gorulen = new Set();
  const satirlar = (Array.isArray(metin) ? metin.join('\n') : String(metin || '')).split(/[\n\r]+/);
  for (const satir of satirlar) {
    // Birkaç kartın kodunda sekme var; o satır sütunlara bölünmez.
    for (const hucre of d.tam.has(temizle(satir)) ? [satir] : satir.split('\t')) {
      const g = temizle(hucre);
      if (!g || gorulen.has(g)) continue;
      gorulen.add(g);
      // Önce bütün hücre: virgül kodun kendisinde olabilir ("KORE-351,27,050").
      if (dene(g)) continue;
      const parca = g.split(/[,;]/).map(temizle).filter(Boolean);
      const kalan = parca.length > 1 ? parca.filter((x) => !dene(x)) : parca;
      // Hiçbir parçası bulunamadıysa girdi bölünmeden gösterilir.
      if (kalan.length === parca.length) bulunamayan.add(parca.length > 1 && /;|,\s/.test(g) ? parca.join(', ') : g);
      else kalan.forEach((x) => bulunamayan.add(x));
    }
  }
  return { idler: [...idler], bulunamayan: [...bulunamayan], yakin, kart: d.kart };
}

module.exports = { coz };

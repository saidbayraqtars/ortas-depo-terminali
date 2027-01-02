// Canlı sayım (Ortaş, 2027-01-02: "sayımın ortasında saydıkları ürün de satılabilir, doğru raporu vermemiz lazım"). Ölçüt her zaman Vega
// stoğudur; raftaki kayıt değil. Vega'da hareketin saati yoktur, yalnız hangi iki okuma arasında girdiği bilinir. Bu yüzden bazı
// hareketlerin sayımdan önce mi sonra mı olduğu kesin bilinemez:
//  - ürünün rafları farklı saatlerde sayılırken arada kesilen satış (mal sayılmış raftan da çıkmış olabilir, sayılmamış raftan da),
//  - Vega'nın okunamadığı bir süreye denk gelen hareket,
//  - sayımdan kısa süre sonra kesilen belge: mal raftan sayımdan önce alınmış, faturası sonra kesilmiş olabilir.
// Böyle hareket bir ya da iki taneyse ve farkı tam kapatıyorsa sayım Vega ile uyuşuyordur, fark yoktur ve nedeni yazılır. Kapatmıyorsa fark
// kesin değildir: Vega'ya en yakın değer ve olabileceği aralık gösterilir, ürün yeniden saydırılır.

const EPS = 1e-6;
const yuvarla = (x) => Math.round(Number(x || 0) * 10000) / 10000;
/** Belgesi sayımdan bu kadar sonrasına kadar kesilen mal, sayımdan önce raftan alınmış olabilir. */
const GECIKME_MS = 2 * 3600 * 1000;
const EN_COK_TOPLAM = 4000;
/** Bundan çok aday hareket varsa farkı kapatan bir toplam rastlantıyla da çıkar: gerçek eksik gizlenmesin, aralık gösterilir. */
const EN_COK_ACIKLAMA = 2;

/**
 * `net`: belirsiz hareketler hiç hesaba katılmadan fark. `adaylar`: her biri katılırsa farka eklenecek miktar.
 * Dönen: { toplam, adet } farkı sıfıra en çok yaklaştıran seçim (eşitlikte en az hareketli olan), enAz / enCok: farkın aralığı.
 */
function sec(net, adaylar) {
  const liste = adaylar.filter((x) => Math.abs(x) > EPS);
  let m = new Map([[0, 0]]);
  for (const x of liste) {
    if (m.size > EN_COK_TOPLAM) break;
    const yeni = new Map(m);
    for (const [t, n] of m) {
      const k = yuvarla(t + x);
      if (!yeni.has(k) || yeni.get(k) > n + 1) yeni.set(k, n + 1);
    }
    m = yeni;
  }
  let iyi = { toplam: 0, adet: 0 };
  for (const [toplam, adet] of m) {
    const d = Math.abs(net + toplam) - Math.abs(net + iyi.toplam);
    if (d < -EPS || (d < EPS && adet < iyi.adet)) iyi = { toplam, adet };
  }
  const arti = liste.filter((x) => x > 0).reduce((t, x) => t + x, 0);
  const eksi = liste.filter((x) => x < 0).reduce((t, x) => t + x, 0);
  return { ...iyi, fark: yuvarla(net + iyi.toplam), enAz: yuvarla(net + eksi), enCok: yuvarla(net + arti) };
}

/**
 * Farka karar verir. `belirsiz`: farkı aralığa çeviren hareketler (arada, okuma boşluğunda). `gec`: sayımdan kısa süre sonraki belgeler;
 * tek belge varsa ve farkı tam kapatıyorsa kullanılır, yoksa olağan kabul (sayımdan sonra çıktı) geçerlidir.
 * Dönen: { fark, ek: net'e eklenen, aciklandi: fark hareketle kapandı mı, aralik: [enAz, enCok] | null (kesin) }.
 */
function karar(net, { belirsiz = [], gec = [] } = {}) {
  const adaySay = belirsiz.filter((x) => Math.abs(x) > EPS).length;
  // Fark zaten 0 olsa da arada hareket varsa sonuç kesin değil, olasıdır: o da "hareketle uyuşuyor" diye işaretlenir.
  if (!adaySay && Math.abs(net) <= EPS) return { fark: 0, ek: 0, aciklandi: false, aralik: null };
  const b = sec(net, belirsiz);
  if (Math.abs(b.fark) <= EPS && adaySay <= EN_COK_ACIKLAMA) return { fark: 0, ek: b.toplam, aciklandi: true, aralik: null };
  // Geç kesilen belge yalnız o sürede ürünün tek hareketiyse ve başka belirsizlik yoksa hesaba katılır (aynı rastlantı nedeniyle).
  if (gec.length === 1 && !adaySay && Math.abs(net + gec[0]) <= EPS) return { fark: 0, ek: yuvarla(gec[0]), aciklandi: true, aralik: null };
  const kesin = b.enCok - b.enAz <= EPS;
  return { fark: b.fark, ek: b.toplam, aciklandi: false, aralik: kesin ? null : [b.enAz, b.enCok] };
}

module.exports = { karar, sec, GECIKME_MS };

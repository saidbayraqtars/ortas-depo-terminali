// Sayımda bulunmayan mal: sayılmayan raflardaki kayıt ve rafa kaldırılmamış mal sayılmış gibi hesaba katılmaz (Ortaş İsmail,
// 2026-12-30 ve 2027-01-02: "fark Vega'ya göre olsun"). Sayım ekranı (depo.sayimOzet) ile Birleştir (sayimbirlestir.js) aynı kuralı kullanır:
//   fark = sayılan − Vega
const db = require('./db');

const EPS = 1e-6;
const yuvarla = (x) => Math.round(Number(x || 0) * 10000) / 10000;
const topla = (l, al) => yuvarla(l.reduce((t, x) => t + al(x), 0));

/**
 * Rafa kaldırma hareketleri (geri almalar eksi) ürün başına: Map(pid → [{ shelf, delta, ts }]). `alt` (ms): en eski sayım anı.
 * Sayımdan sonra rafa kaldırılan mal eksik sayılmaz.
 */
function rafaKaldirmalar(depoNo, alt) {
  const m = new Map();
  if (!Number.isFinite(alt)) return m;
  for (const r of db.all("SELECT product_id AS pid, shelf, delta, fiili_ts AS ts FROM movement WHERE depo=? AND kind IN ('PUTAWAY','PUTAWAY_GERI') AND fiili_ts > ?", depoNo, alt)) {
    if (!m.has(r.pid)) m.set(r.pid, []);
    m.get(r.pid).push(r);
  }
  return m;
}

/**
 * Raflı üründe sayımda bulunmayan mal (İsmail, 2026-12-30: "2 sayıldıysa 3 eksik göstersin, hangi rafta olduğunu açıklamasında
 * belirtsin; rafa kaldırılmayan var sayılamaz"). `ham` (depo.sayimFarki) sayılmayan rafın kaydını ve rafa bekleyeni var sayar; ikisi
 * burada farktan düşülür:
 *   fark  = sayılan − Vega (Vega'ya yazılacak olan)
 *   eksik = sayılmayan raflardaki kayıt + rafa kaldırılacak + hiçbir rafta kaydı olmayan
 * Eksik, farktan büyük olabilir: sayılmayan raftaki kayıt eskiyse mal Vega'da zaten yoktur, o adet Vega'dan düşülmez.
 */
function eksikHesapla({ ham, bekleyen, sayilmayan, kaldirma, son, donma }) {
  const kalkan = (sonra, uygun = () => true) => topla(kaldirma.filter((k) => k.ts > sonra && uygun(k)), (k) => k.delta);
  const sayilmayanda = new Set(sayilmayan.map((r) => r.shelf));
  const raflar = sayilmayan.map((r) => ({ shelf: r.shelf, qty: yuvarla(Math.max(0, r.qty - Math.max(0, kalkan(son, (k) => k.shelf === r.shelf)))) }));
  const rafa = yuvarla(Math.max(0, bekleyen - Math.max(0, kalkan(donma))));
  const kayitsiz = yuvarla(Math.max(0, -ham));
  const varsayilan = yuvarla(topla(raflar, (r) => r.qty) + rafa);
  return { dusulen: varsayilan, eksik: yuvarla(varsayilan + kayitsiz), raflar: raflar.filter((r) => r.qty > EPS), rafa, kayitsiz, sonradan: yuvarla(Math.max(0, kalkan(son, (k) => !sayilmayanda.has(k.shelf)))) };
}

module.exports = { rafaKaldirmalar, eksikHesapla };

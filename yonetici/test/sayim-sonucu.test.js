// Bütün sayımların toplam sonucu (Ortaş İsmail, 2026-12-25): "yoktu, var oldu" / "vardı, eksik".
// "Stoğu düzelt" ile onayda yazılan fişler ürün + depo başına toplanır; geri alınan ve Vega'ya yazılmayan fark toplama girmez.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-sayimsonuc-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const vega = require('../server/vega');
const sonuc = require('../server/sayimsonuc');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const T = Date.now() - 3 * 3600 * 1000;
const stok = { 1: { 101: 5, 102: 4 }, 108: { 101: 10, 102: 0, 103: 6, 104: 8 } };
let filigran = 500;
const oku = () =>
  depo._goruntuKur({
    surum: 2, at: Date.now(), filigran: ++filigran, filigranAt: T - 200000,
    depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
    products: [101, 102, 103, 104].map((id) => ({ id: String(id), code: `K-${id}`, name: `Ürün ${id}`, unit: 'Adet' })),
    stock: stok, moved: [], barcodes: {}, receipts: [],
  });
oku();

// Gerçek sayimYaz'ın sözleşmesi: fark kadar fiş keser, satırları (önce, hedef, fark) döndürür.
let fisNo = 0;
vega.sayimHareketleri = async () => [];
vega.sayimYaz = async (cfg, kalemler, { depo: d }) => {
  const lines = kalemler.map((k) => {
    const once = stok[d][k.stokno] || 0;
    const fark = k.fark !== undefined ? k.fark : k.hedef - once;
    return { stokno: k.stokno, once, hedef: once + fark, fark };
  }).filter((l) => l.fark);
  for (const l of lines) stok[d][l.stokno] = l.hedef;
  const docs = [true, false].filter((g) => lines.some((l) => l.fark > 0 === g)).map((giris) => ({ belgeNo: `T${++fisNo}`, giris }));
  return { docs, lines };
};
vega.sayimGeriAl = async () => {};

const oturum = (id, d = 108) =>
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,?,1,'RAFSIZ','OPEN','ADMIN',?,?)", id, 'SAY-' + id, 'Sayım ' + id, T, d);
let n = 0;
const gonder = (sid, kim, cihaz, satirlar, d = 108) => {
  const r = depo.islemler(cihaz, kim, [{ id: `s-${++n}`, type: 'COUNT_SUBMIT', createdAt: Date.now(), payload: { user: kim, device: cihaz, sessionId: sid, no: 'SAY-' + sid, depot: d, shelfless: true, lines: satirlar.map(([pid, q]) => ({ shelf: 'RAFSIZ', productId: pid, system: 0, counted: q })) } }]);
  assert.ok(r[0].ok, r[0].error);
};
const kodlar = (l) => l.map((u) => [u.urunKod, u.depo, u.fark]);

test('hiç karar yokken fark listeleri boştur; sayılanlar ve süren sayım görünür', () => {
  oturum('A');
  gonder('A', 'sefa', 'TRM-1', [['101', 7], ['102', 3]]);
  gonder('A', 'batuhan', 'TRM-2', [['103', 6], ['104', 5]]);
  const r = sonuc.hesapla();
  assert.deepStrictEqual([r.toplam.artanUrun, r.toplam.eksilenUrun, r.sayimlar.length], [0, 0, 1]);
  assert.deepStrictEqual([r.toplam.sayilanUrun, r.toplam.farksizUrun, r.toplam.yazilmadiUrun], [4, 1, 3]);
});

test('stoğu düzelt: artan "var oldu", azalan "eksik" listesine düşer; önce/sonra ve sayan görünür', async () => {
  await depo.sayimUrunDuzelt('A', '101');
  await depo.sayimUrunDuzelt('A', '102');
  const r = sonuc.hesapla();
  assert.deepStrictEqual(kodlar(r.artan), [['K-102', 108, 3]]);
  assert.deepStrictEqual(kodlar(r.eksilen), [['K-101', 108, -3]]);
  assert.deepStrictEqual([r.artan[0].once, r.artan[0].sonra], [0, 3]);
  assert.deepStrictEqual(r.eksilen[0].sayanlar, ['sefa']);
  assert.strictEqual(r.toplam.net, 0);
});

test('kabul edilen ama Vega\'ya yazılmayan fark ayrı listededir, toplama girmez', () => {
  depo.sayimUrunKabul('A', '104');
  const r = sonuc.hesapla();
  assert.deepStrictEqual(kodlar(r.yazilmayan), [['K-104', 108, -3]]);
  assert.strictEqual(r.toplam.eksilenAdet, 3);
});

test('onayda yazılan fark da toplanır; satırdan düzeltilen ürün iki kez sayılmaz, kabul listesi boşalır', async () => {
  await depo.sayimOnayla('A', { vegaYaz: true });
  const r = sonuc.hesapla();
  assert.deepStrictEqual(kodlar(r.eksilen).sort(), [['K-101', 108, -3], ['K-104', 108, -3]]);
  assert.strictEqual(r.yazilmayan.length, 0);
  assert.strictEqual(r.eksilen.find((u) => u.productId === '104').kayitlar[0].yol, 'ONAY');
  assert.deepStrictEqual(r.sayimlar.map((s) => [s.no, s.urun, s.yazilan, s.artan, s.eksilen, s.sayanlar]), [['SAY-A', 4, 3, 3, 6, ['batuhan', 'sefa']]]);
});

test('aynı ürün başka sayımda yeniden düzeltilirse farklar toplanır; başka depo ayrı satırdır', async () => {
  oku();
  oturum('B');
  gonder('B', 'mustafa', 'TRM-3', [['101', 9]]);
  await depo.sayimUrunDuzelt('B', '101');
  oturum('M', 1);
  gonder('M', 'mustafa', 'TRM-3', [['101', 4]], 1);
  await depo.sayimUrunDuzelt('M', '101');
  const r = sonuc.hesapla();
  const u = r.eksilen.filter((x) => x.productId === '101').map((x) => [x.depo, x.fark, x.kayitlar.length, x.once, x.sonra]);
  assert.deepStrictEqual(u.sort((a, b) => a[0] - b[0]), [[1, -1, 1, 5, 4], [108, -1, 2, 10, 9]]);
  assert.deepStrictEqual(kodlar(sonuc.hesapla({ depo: '1' }).eksilen), [['K-101', 1, -1]]);
  assert.deepStrictEqual(kodlar(sonuc.hesapla({ kisi: 'mustafa' }).artan), [['K-101', 108, 2]]);
});

test('aynı sayımda ikinci düzeltme öncekinin miktarını silmez', async () => {
  oku();
  gonder('B', 'mustafa', 'TRM-3', [['101', 12]]);
  await depo.sayimUrunDuzelt('B', '101');
  const u = sonuc.hesapla({ kisi: 'mustafa' }).artan.find((x) => x.depo === 108);
  assert.deepStrictEqual([u.fark, u.sonra, u.kayitlar[0].eksikKayit], [5, 12, false]);
});

test('eski sürümde ezilmiş düzeltme işaretlenir', () => {
  const k = db.get("SELECT belge FROM count_karar WHERE session_id='B' AND product_id='101'");
  const b = JSON.parse(k.belge);
  db.run("UPDATE count_karar SET belge=? WHERE session_id='B' AND product_id='101'", JSON.stringify({ ...b, lines: b.lines.slice(-1) }));
  assert.strictEqual(sonuc.hesapla().toplam.eksikKayit, 1);
  db.run("UPDATE count_karar SET belge=? WHERE session_id='B' AND product_id='101'", k.belge);
});

test('geri alınan düzeltme ve onay toplamdan çıkar; tarih süzgeci düzeltme gününe bakar', async () => {
  await depo.sayimUrunDuzeltmeGeriAl('B', '101');
  await depo.sayimGeriAl('A');
  const r = sonuc.hesapla();
  assert.deepStrictEqual(kodlar(r.eksilen).sort(), [['K-101', 1, -1], ['K-101', 108, -3]]);
  assert.strictEqual(sonuc.hesapla({ bit: '2020-01-01' }).sayimlar.length, 0);
  assert.strictEqual(sonuc.hesapla({ bas: '2020-01-01' }).toplam.eksilenUrun, 2);
});

test('Excel: toplam, iki ürün listesi ve sayımlar sayfası', async () => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await sonuc.excel(sonuc.hesapla(), {}));
  const adlar = wb.worksheets.map((w) => w.name);
  for (const a of ['Toplam', 'Yoktu, var oldu', 'Vardı, eksik', 'Sayımlar']) assert.ok(adlar.includes(a), a);
  assert.deepStrictEqual(wb.getWorksheet('Vardı, eksik').getRow(2).values.slice(1, 8), ['K-101', 'Ürün 101', 'Adet', 'TOYBELEN', 10, 7, -3]);
});

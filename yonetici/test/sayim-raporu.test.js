// Sayım sonucu raporu, birleştirilen sayımlar (Ortaş İsmail, 2026-12-31): "buyken bu yaptın, eklendi diye rapor lazım",
// "birleştirince sonuç gelmiyor", "1300 ürün saymış olamaz" (yalnız düzeltilen ürünler sayılan diye gösteriliyordu).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-sayimrapor-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const vega = require('../server/vega');
const sonuc = require('../server/sayimsonuc');
const birlestir = require('../server/sayimbirlestir');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const T = Date.now() - 3 * 3600 * 1000;
const stok = { 1: { 201: 5, 202: 8 }, 108: { 101: 5, 102: 4, 103: 6, 104: 8, 105: 2, 106: 9 } };
let filigran = 500;
const oku = () => depo._goruntuKur({
  surum: 2, at: Date.now(), filigran: ++filigran, filigranAt: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
  products: [101, 102, 103, 104, 105, 106, 201, 202].map((id) => ({ id: String(id), code: `K-${id}`, name: `Ürün ${id}`, unit: 'Adet' })),
  stock: JSON.parse(JSON.stringify(stok)), moved: [], barcodes: {}, receipts: [],
});
oku();
let fisNo = 0;
vega.sayimHareketleri = async () => [];
vega.sayimYaz = async (cfg, kalemler, { depo: d }) => {
  const lines = kalemler.map((k) => {
    const once = stok[d][k.stokno] || 0;
    const fark = k.fark !== undefined ? k.fark : k.hedef - once;
    return { stokno: k.stokno, once, hedef: once + fark, fark };
  }).filter((l) => l.fark);
  for (const l of lines) stok[d][l.stokno] = l.hedef;
  return { docs: [true, false].filter((g) => lines.some((l) => l.fark > 0 === g)).map((giris) => ({ belgeNo: `T${++fisNo}`, giris })), lines };
};
vega.sayimGeriAl = async () => {};
const oturum = (id, d, kind) => db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,?,1,?,'OPEN','ADMIN',?,?)", id, `SAY-${id}`, `Sayım ${id}`, kind, T, d);
let n = 0;
const gonder = (sid, kim, d, lines, ek) => {
  const r = depo.islemler('TRM-1', kim, [{ id: `s-${++n}`, type: 'COUNT_SUBMIT', createdAt: Date.now(), payload: { user: kim, device: 'TRM-1', sessionId: sid, no: `SAY-${sid}`, depot: d, lines, ...ek } }]);
  assert.ok(r[0].ok, r[0].error);
};
const rafsiz = (sid, kim, l) => gonder(sid, kim, 108, l.map(([productId, counted]) => ({ shelf: '', productId, system: 0, counted })), { shelfless: true });
const ozet = (r) => Object.fromEntries(r.sayilan.map((u) => [u.productId, [u.sayilan, u.once, u.sonra, u.fark, u.sonuc]]));

test('birleşik düzeltmeden sonra sayılan bütün ürünler görünür: eklendi, düşüldü, fark yok', async () => {
  oturum('P', 108, 'RAFSIZ');
  oturum('R', 108, 'RAFSIZ');
  rafsiz('P', 'sefa', [['101', 7], ['102', 4], ['103', 6]]);
  rafsiz('R', 'batuhan', [['104', 5], ['105', 2]]);
  const o = await birlestir.hesapla(['P', 'R']);
  await birlestir.duzelt({ sayimlar: ['P', 'R'], urunler: o.urunler.filter((x) => x.farkli).map((x) => ({ id: x.productId, fark: x.fark })) });
  oku();
  const r = sonuc.hesapla();
  assert.deepStrictEqual(ozet(r), {
    101: [7, 5, 7, 2, 'EKLENDI'], 102: [4, 4, 4, 0, 'FARK_YOK'], 103: [6, 6, 6, 0, 'FARK_YOK'], 104: [5, 8, 5, -3, 'DUSULDU'], 105: [2, 2, 2, 0, 'FARK_YOK'],
  });
  assert.deepStrictEqual([r.toplam.sayilanUrun, r.toplam.sayilanAdet, r.toplam.farksizUrun, r.toplam.artanUrun, r.toplam.eksilenUrun, r.toplam.yazilmadiUrun], [5, 24, 3, 1, 1, 0]);
  // Birleşen sayımlar listeden düşmez; birleşik satır yalnız düzeltilen 2 ürünü değil, sayılan 5 ürünü yazar.
  assert.deepStrictEqual(Object.fromEntries(r.sayimlar.map((s) => [s.no, [s.urun, s.yazilan]])), { 'BRL-0001': [5, 2], 'SAY-P': [3, 0], 'SAY-R': [2, 0] });
  assert.deepStrictEqual(r.sayimlar.find((x) => x.no === 'SAY-P').birlesikler, ['BRL-0001']);
});

test('yalnız seçilen sayımların sonucu; onaylanmış sayım da seçilir', async () => {
  oturum('M', 108, 'RAFSIZ');
  rafsiz('M', 'mustafa', [['106', 10]]);
  await depo.sayimOnayla('M', { vegaYaz: true });
  await depo.sayimOnayla('P');
  await depo.sayimOnayla('R');
  oku();
  assert.deepStrictEqual(ozet(sonuc.hesapla({ sayimlar: ['M'] })), { 106: [10, 9, 10, 1, 'EKLENDI'] });
  assert.deepStrictEqual(Object.keys(ozet(sonuc.hesapla({ sayimlar: ['P', 'R'] }))), ['101', '102', '103', '104', '105']);
  assert.strictEqual(sonuc.hesapla().toplam.sayilanUrun, 6);
  // Birleşenlerden yalnız biri seçilince ötekinin düzeltmesi gelmez.
  const r = sonuc.hesapla({ sayimlar: ['P'] });
  assert.deepStrictEqual([Object.keys(ozet(r)), r.toplam.artanUrun, r.toplam.eksilenUrun, r.toplam.sayilmadanUrun], [['101', '102', '103'], 1, 0, 0]);
  assert.deepStrictEqual([sonuc.hesapla({ bit: '2020-01-01' }).sayilan.length, sonuc.hesapla({ kisi: 'batuhan' }).toplam.sayilanUrun], [0, 2]);
});

test('düzeltmeden sonra yeniden sayılan üründe yazılmamış fark görünür; başka sayımla düzeltilen ayrılır', async () => {
  await new Promise((r) => setTimeout(r, 5));
  oturum('Y', 108, 'RAFSIZ');
  rafsiz('Y', 'sefa', [['102', 1], ['104', 5]]);
  await depo.sayimDondur();
  const r = ozet(sonuc.hesapla());
  assert.deepStrictEqual([r[102][4], r[104][4]], ['YAZILMADI', 'DUSULDU']);
  assert.strictEqual(sonuc.hesapla().sayilan.find((u) => u.productId === '102').bekleyen, -3);
  await depo.sayimUrunDuzelt('Y', '102');
  oku();
  assert.deepStrictEqual(ozet(sonuc.hesapla())[102].slice(3), [-3, 'DUSULDU']);
  assert.deepStrictEqual(ozet(sonuc.hesapla({ sayimlar: ['P'] }))[102].slice(3), [0, 'BASKA']);
});

test('raflı sayım: aynı rafta son sayılan geçerli, sayılmayan rafı kalan ürün "fark yok" görünmez', async () => {
  for (const r of ['A-01', 'A-02', 'A-03']) depo.rafEkle(1, r);
  depo.miktarAyarla(1, '201', 'A-01', 3, { kind: 'ADJUST', ts: T });
  depo.miktarAyarla(1, '201', 'A-02', 2, { kind: 'ADJUST', ts: T });
  depo.miktarAyarla(1, '202', 'A-03', 8, { kind: 'ADJUST', ts: T });
  oku();
  oturum('K1', 1, 'RAF');
  oturum('K2', 1, 'RAF');
  gonder('K1', 'sefa', 1, [{ shelf: 'A-01', productId: '201', system: 3, counted: 3 }], { shelves: ['A-01'] });
  await new Promise((r) => setTimeout(r, 5));
  gonder('K2', 'sefa', 1, [{ shelf: 'A-01', productId: '201', system: 3, counted: 3 }, { shelf: 'A-03', productId: '202', system: 8, counted: 8 }], { shelves: ['A-01', 'A-03'] });
  oku();
  await depo.sayimDondur();
  const r = sonuc.hesapla({ depo: '1' });
  assert.deepStrictEqual(ozet(r), { 201: [3, 5, 5, 0, 'RAF_KALDI'], 202: [8, 8, 8, 0, 'FARK_YOK'] });
  assert.deepStrictEqual(r.sayilan.find((u) => u.productId === '201').kalanRaflar, ['A-02']);
});

test('Excel: sayılan ürünler sayfası önce, sonra ve sonucu yazar', async () => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await sonuc.excel(sonuc.hesapla({ sayimlar: ['M'] }), {}));
  assert.deepStrictEqual(wb.getWorksheet('Sayılan ürünler').getRow(2).values.slice(1, 10), ['K-106', 'Ürün 106', 'Adet', 'TOYBELEN', 10, 9, 10, 1, 'Eklendi (+1)']);
});

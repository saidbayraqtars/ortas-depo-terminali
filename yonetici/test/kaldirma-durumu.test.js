// Rafa kaldırma durumu, ürün × depo (depo.kaldirmaDurumu): hangi ürün hangi depoda rafa kalktı / kalkmadı. Vega'sız; görüntü elle verilir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-kdurum-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1, depolar: [1, 108] } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const belge = (id, d, ts, satirlar) => ({
  id, izahat: '20', tur: 'Alış faturası', docNo: id, supplier: 'Tedarikçi', date: '01.11.2026', ts, depo: d, depoAd: String(d),
  lines: satirlar.map(([pid, accepted]) => ({ id: `${id}-${pid}`, productId: pid, accepted })),
});
depo._goruntuKur({
  surum: 2,
  at: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
  products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '102', code: 'HF-0310', name: 'Hava filtresi', unit: 'Adet' },
    { id: '103', code: 'AN-0040', name: 'Antifriz 4 L', unit: 'Adet' },
  ],
  stock: { 1: { 101: 20, 102: 10, 103: 5 }, 108: { 101: 8 } },
  moved: [],
  barcodes: { 101: ['8691234500412'] },
  receipts: [
    belge('M-1', 1, 1, [['101', 20], ['102', 10], ['103', 5]]),
    belge('T-1', 108, 2, [['101', 8]]),
  ],
});
depo.rafEkle(1, 'A-01-01');
depo.rafEkle(108, 'TK-01');

let n = 0;
const op = (type, payload) => ({ id: `op-${++n}`, type, createdAt: Date.now(), payload: { user: 'ali', device: 'TRM-01', ...payload } });
const calistir = (...ops) => assert.ok(depo.islemler('TRM-01', 'ali', ops).every((x) => x.ok));
const satir = (r, kod) => r.urunler.find((u) => u.urunKod === kod);

test('hiçbir şey rafa kalkmadıysa her ürün YOK, depo hücreleri ayrı', () => {
  const r = depo.kaldirmaDurumu();
  assert.deepStrictEqual(r.ozet.urun, 3);
  assert.deepStrictEqual([r.ozet.yok, r.ozet.kismen, r.ozet.tamam], [3, 0, 0]);
  assert.deepStrictEqual(satir(r, 'YF-1042').depolar.map((d) => [d.depo, d.durum, d.gelen, d.rafa]), [[1, 'YOK', 20, 0], [108, 'YOK', 8, 0]]);
});

test('bir depoda kalkan, öteki depoda kalkmayan ürün: genel durum en kötü depodakidir', () => {
  calistir(op('PUTAWAY', { productId: '101', shelf: 'A-01-01', qty: 20, depot: 1 }));
  const r = depo.kaldirmaDurumu();
  const u = satir(r, 'YF-1042');
  assert.strictEqual(u.durum, 'YOK');
  assert.deepStrictEqual(u.depolar.map((d) => [d.depo, d.durum]), [[1, 'TAMAM'], [108, 'YOK']]);
  assert.deepStrictEqual(r.ozet.depolar.map((d) => [d.depo, d.tamam, d.kismen, d.yok]), [[1, 1, 0, 2], [108, 0, 0, 1]]);
});

test('kısmen kalkan ürün KISMEN; süzgeçler durum ve metinle çalışır', () => {
  calistir(op('PUTAWAY', { productId: '102', shelf: 'A-01-01', qty: 4, depot: 1 }));
  assert.strictEqual(satir(depo.kaldirmaDurumu(), 'HF-0310').durum, 'KISMEN');
  assert.deepStrictEqual(depo.kaldirmaDurumu({ durum: 'KISMEN' }).urunler.map((u) => u.urunKod), ['HF-0310']);
  assert.deepStrictEqual(depo.kaldirmaDurumu({ metin: '8691234500412' }).urunler.map((u) => u.urunKod), ['YF-1042'], 'barkodla bulunur');
  assert.deepStrictEqual(depo.kaldirmaDurumu({ depoNo: 108 }).urunler.map((u) => u.urunKod), ['YF-1042'], 'depo seçiliyse yalnız o depo sayılır');
});

test('sıralama: en kötü durum üstte', () => {
  const sira = depo.kaldirmaDurumu().urunler.map((u) => u.durum);
  assert.deepStrictEqual(sira, [...sira].sort((a, b) => ({ YOK: 0, KISMEN: 1, TAMAM: 2 }[a] - { YOK: 0, KISMEN: 1, TAMAM: 2 }[b])));
});

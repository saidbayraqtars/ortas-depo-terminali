// Mal kabul özeti (2026-12-04, İsmail: "1800+ bekleyen ürün var"): bekleyen mal depoda duruyor mu (Vega stoku − raf), yaşı, kim ne kadar rafa kaldırdı.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-kabul-ozet-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const gun = 86400000;
const belge = (id, ts, satirlar) => ({
  id, izahat: '20', tur: 'Alış faturası', docNo: id, supplier: 'Tedarikçi', date: '01.12.2026', ts, depo: 1, depoAd: 'MERKEZ',
  lines: satirlar.map(([pid, accepted]) => ({ id: `${id}-${pid}`, productId: pid, accepted })),
});
depo._goruntuKur({
  surum: 2, at: Date.now(), depolar: [{ ind: 1, ad: 'MERKEZ' }],
  products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '102', code: 'HF-0310', name: 'Hava filtresi', unit: 'Adet' },
    { id: '103', code: 'AN-0040', name: 'Antifriz 4 L', unit: 'Adet' },
  ],
  // 102: 5 geldi, Vega'da 1 kaldı (4'ü rafa konmadan satılmış).
  stock: { 1: { 101: 10, 102: 1, 103: 4 } }, moved: [], barcodes: {},
  receipts: [belge('FAT-1', Date.now() - 10 * gun, [['101', 10], ['102', 5]]), belge('FAT-2', Date.now(), [['103', 4]])],
});
depo.rafEkle(1, 'A-01-01');

let n = 0;
const op = (type, payload, user) => ({ id: `ko-${++n}`, type, createdAt: Date.now(), payload: { user, device: 'TRM-01', ...payload } });

test('bekleyen depoda olan / olmayan diye ayrılır, depoda olanın yaşı sayılır', () => {
  const r = depo.islemler('TRM-01', 'ali', [op('PUTAWAY', { receiptId: 'BEK-1', lineId: 'BEK-1-103', productId: '103', shelf: 'A-01-01', qty: 2, depot: 1 }, 'ali')]);
  assert.ok(r.every((x) => x.ok), JSON.stringify(r));
  const o = depo.kabulOzet();
  const d = o.depolar.find((x) => x.depo === 1);
  assert.deepStrictEqual(d.bekleyen, { urun: 3, adet: 17 });
  // 101: 10 depoda; 102: 1 depoda, 4 yok; 103: 2 bekliyor, Vega 4 − raf 2 = 2 depoda.
  assert.deepStrictEqual(d.isVar, { urun: 3, adet: 13 });
  assert.deepStrictEqual(d.cikmis, { urun: 1, adet: 4 });
  assert.deepStrictEqual(d.yas.bugun, { urun: 1, adet: 2 });
  assert.deepStrictEqual(d.yas.g8, { urun: 2, adet: 11 });
  // En uzun bekleyen önce.
  assert.strictEqual(o.enEski[0].gun, 10);
  assert.ok(['101', '102'].includes(o.enEski[0].productId));
});

test('kişi başına rafa kaldırma: bugün, son 7 gün', () => {
  const k = depo.kabulOzet().kisiler.find((x) => x.user === 'ali');
  assert.deepStrictEqual(k.bugun, { adet: 2, urun: 1 });
  assert.deepStrictEqual(k.hafta, { adet: 2, urun: 1 });
  assert.deepStrictEqual(k.dun, { adet: 0, urun: 0 });
});

test('bekleyen listesinde her ürünün depoda olan / olmayan miktarı', () => {
  const l = depo.bekleyenListe().urunler;
  const hf = l.find((x) => x.productId === '102');
  assert.strictEqual(hf.isVar, 1);
  assert.strictEqual(hf.cikmis, 4);
  const an = l.find((x) => x.productId === '103');
  assert.strictEqual(an.raf, 2);
  assert.strictEqual(an.isVar, 2);
});

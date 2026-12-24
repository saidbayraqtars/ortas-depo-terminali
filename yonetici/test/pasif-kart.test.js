// Pasif kart (Ortaş, 2026-12-24): NGK-48266 Vega'da "Stok Durum: Pasif" olduğu halde terminal normal ürün gibi okuyordu.
// Pasiflik Vega'nın STATUS alanından da okunur; terminale gitmeyen pasif kart `passives` içinde kodu ve barkodlarıyla gider ki
// okutulunca "ürün pasif" densin. Rafta duran pasif kart ürün olarak, `passive` işaretiyle gider.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-pasif-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

test.after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const kur = (pasif) => {
  depo._goruntuKur({
    surum: 2, at: Date.now(), depolar: [{ ind: 1, ad: 'MERKEZ' }],
    products: [
      { id: '101', code: 'NGK-48266', name: 'BOBİN ATEŞLEME CİVİC 06-->', unit: 'Adet', ...(pasif ? { pasif: true } : {}) },
      { id: '102', code: 'OEM-1', name: 'Aktif kart', unit: 'Adet' },
    ],
    stock: { 1: { 101: 2, 102: 5 } }, moved: ['101', '102'], barcodes: { 101: ['5151321564650'], 102: ['111'] }, receipts: [],
  });
  depo.degisti();
};
const parca = (ad) => {
  const out = [];
  for (const [k, p] of depo._masterParcalari(3)) if (/^b\d+$/.test(k)) out.push(...(JSON.parse(p.json)[ad] || []));
  return out;
};

test('aktif kart ürün olarak gider; pasif yapılınca yalnız uyarı listesinde kalır', () => {
  kur(false);
  assert.deepStrictEqual(parca('products').map((p) => p.code).sort(), ['NGK-48266', 'OEM-1']);
  assert.deepStrictEqual(parca('passives'), []);
  kur(true);
  assert.deepStrictEqual(parca('products').map((p) => p.code), ['OEM-1']);
  assert.deepStrictEqual(parca('passives'), [{ code: 'NGK-48266', name: 'BOBİN ATEŞLEME CİVİC 06-->', barcodes: ['5151321564650'] }]);
  assert.ok(!depo.urunListesi({ aktif: true }).liste.some((u) => u.id === '101'), 'Yalnız aktif ürünler süzgeci');
});

test('rafta duran pasif kart işaretiyle ürün olarak gider, uyarı listesinden çıkar; raftan bitince geri döner', () => {
  kur(true);
  db.run("INSERT INTO location(depo, product_id, shelf, qty, updated_at) VALUES(1, '101', 'A-01', 2, 0)");
  depo.degisti();
  assert.strictEqual(parca('products').find((p) => p.code === 'NGK-48266').passive, true);
  assert.ok(!('passive' in parca('products').find((p) => p.code === 'OEM-1')), 'aktif kartın metni değişmez');
  assert.deepStrictEqual(parca('passives'), []);
  db.run("DELETE FROM location WHERE product_id='101'");
  depo.degisti();
  assert.deepStrictEqual(parca('products').map((p) => p.code), ['OEM-1']);
  assert.strictEqual(parca('passives').length, 1);
});

// Ürünler ekranı: "terminalde / terminalde yok" rozeti ve sağ bölmedeki kontroller ana veriyle (masterGovde) aynı kuralı izler.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-terminal-durumu-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');

config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

depo._goruntuKur({
  surum: 2,
  at: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }],
  products: [
    { id: '201', code: 'CNT-1100', name: 'Silindir kapak contası', unit: 'Adet' },
    { id: '202', code: 'CNT-1160', name: 'Conta takımı 1.6', unit: 'Adet', pasif: true },
    { id: '203', code: 'CNT-0420', name: 'Egzoz contası', unit: 'Adet' },
    { id: '204', code: 'CNT-0500', name: 'Pasif ama rafta', unit: 'Adet', pasif: true },
  ],
  stock: { 1: { 201: 4, 202: 3 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
depo.rafEkle(1, 'A-01-01');
db.run("INSERT INTO location(depo, product_id, shelf, qty, updated_at) VALUES(1, '204', 'A-01-01', 2, 0)");
depo.degisti();

const durum = (q) => depo.urunListesi({ q }).liste.find((u) => u.code === q);

test('liste rozeti ana veriyle aynı: pasif ve kapsam dışı kart terminale gitmez, rafta duran pasif kart gider', () => {
  const gonderilen = new Set(JSON.parse(depo.master().json).products.map((p) => p.id));
  for (const [kod, id] of [['CNT-1100', '201'], ['CNT-1160', '202'], ['CNT-0420', '203'], ['CNT-0500', '204']]) {
    assert.strictEqual(durum(kod).terminalde, gonderilen.has(id), kod);
  }
  assert.deepStrictEqual(['CNT-1100', 'CNT-1160', 'CNT-0420', 'CNT-0500'].map((k) => durum(k).terminalde), [true, false, false, true]);
});

test('ayrıntıda tutmayan koşul ve ne yapılacağı yazılır; "Tüm kartlar" kapsamı stoksuz kartı da gönderir', () => {
  const pasif = depo.urunDetay('202').terminal;
  assert.strictEqual(pasif.terminalde, false);
  assert.ok(pasif.kontroller.some((k) => !k.ok && k.baslik === 'Kart pasif.'));
  assert.match(pasif.ipucu, /aktif yapınca/);
  const kapsamDisi = depo.urunDetay('203').terminal;
  assert.ok(kapsamDisi.kontroller.some((k) => !k.ok && k.baslik === 'Ürün listesi kapsamında değil.'));
  config.update({ urun: { kapsam: 'tum', gun: 365 } });
  depo.degisti();
  assert.strictEqual(durum('CNT-0420').terminalde, true);
  assert.ok(JSON.parse(depo.master().json).products.some((p) => p.id === '203'));
  assert.strictEqual(depo.urunDetay('202').terminal.terminalde, false, 'pasif kart kapsam ne olursa olsun gitmez');
});

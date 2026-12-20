// Ürün bazlı sayım (2026-12-20, Said): sayım raf bazlı değil, yapıştırılan stok kodlarının ürünleri için açılır; raftaki öteki
// ürünlere dokunulmaz. count_product satırı yoksa sayım eskisi gibi bütün ürünleri kapsar.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-urunsayim-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const T = Date.now() - 3600 * 1000;
depo._goruntuKur({
  surum: 2,
  at: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }],
  products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '102', code: 'HF-0310', name: 'Hava filtresi', unit: 'Adet' },
    { id: '103', code: 'AN-0040', name: 'Antifriz 4 L', unit: 'Adet' },
  ],
  stock: { 1: { 101: 10, 102: 4, 103: 6 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
for (const r of ['A-01', 'A-02']) depo.rafEkle(1, r);
const koy = (pid, raf, q) => db.tx(() => depo.miktarAyarla(1, pid, raf, q, { kind: 'ADJUST', ts: T - 600000 }));
koy('101', 'A-01', 6);
koy('101', 'A-02', 4);
koy('102', 'A-01', 4);
koy('103', 'A-01', 6);

let n = 0;
const gonder = (type, payload) =>
  depo.islemler('TRM-01', 'ali', [{ id: `u-${++n}`, type, createdAt: Date.now(), payload: { user: 'ali', device: 'TRM-01', ...payload } }], { sentAt: Date.now() });
const oturum = (id, urunler = []) => {
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo, scope) VALUES(?,?,'Ürün',1,'RAF','OPEN','ADMIN',?,1,'A-01,A-02')", id, id, Date.now() - 600000);
  for (const p of urunler) db.run('INSERT INTO count_product(session_id, product_id) VALUES(?,?)', id, p);
};

test('ürün bazlı sayım: raftaki öteki ürünler sıfırlanmaz, yalnız sayımın ürünü raf okutulana eşitlenir', () => {
  oturum('P1', ['101']);
  const r = gonder('COUNT_SUBMIT', {
    sessionId: 'P1', no: 'P1', depot: 1, shelves: ['A-01', 'A-02'],
    lines: [
      { shelf: 'A-01', productId: '101', system: 6, counted: 5 },
      { shelf: 'A-02', productId: '101', system: 4, counted: 4 },
    ],
  });
  assert.ok(r[0].ok, r[0].error);
  assert.strictEqual(depo.miktar(1, '101', 'A-01'), 5);
  assert.strictEqual(depo.miktar(1, '102', 'A-01'), 4, 'okutulmayan ürün (sayımda değil) yerinde kalır');
  assert.strictEqual(depo.miktar(1, '103', 'A-01'), 6, 'okutulmayan ürün (sayımda değil) yerinde kalır');
});

test('ürün bazlı sayım: sayımda olmayan ürünün satırı gönderilse de yok sayılır', () => {
  oturum('P2', ['101']);
  const r = gonder('COUNT_SUBMIT', {
    sessionId: 'P2', no: 'P2', depot: 1, shelves: ['A-01'],
    lines: [
      { shelf: 'A-01', productId: '101', system: 5, counted: 5 },
      { shelf: 'A-01', productId: '102', system: 4, counted: 0 },
    ],
  });
  assert.ok(r[0].ok, r[0].error);
  assert.strictEqual(depo.miktar(1, '102', 'A-01'), 4, 'sayımın ürünü değil, dokunulmaz');
  const o = depo.sayimOzet('P2');
  assert.deepStrictEqual(o.urunler.map((u) => u.productId), ['101']);
  assert.strictEqual(o.oturum.urunSayisi, 1);
});

test('ürün bazlı sayım: raf boş bildirilirse yalnız sayımın ürünü sıfırlanır', () => {
  oturum('P3', ['103']);
  const r = gonder('COUNT_SUBMIT', { sessionId: 'P3', no: 'P3', depot: 1, shelves: ['A-01'], lines: [] });
  assert.ok(r[0].ok, r[0].error);
  assert.strictEqual(depo.miktar(1, '103', 'A-01'), 0);
  assert.strictEqual(depo.miktar(1, '101', 'A-01'), 5, 'sayımda olmayan ürün yerinde');
  assert.strictEqual(depo.miktar(1, '102', 'A-01'), 4);
});

test('ürünsüz (eski) sayım bütün ürünleri kapsar', () => {
  oturum('P4');
  const r = gonder('COUNT_SUBMIT', { sessionId: 'P4', no: 'P4', depot: 1, shelves: ['A-01'], lines: [{ shelf: 'A-01', productId: '101', system: 5, counted: 5 }] });
  assert.ok(r[0].ok, r[0].error);
  assert.strictEqual(depo.miktar(1, '102', 'A-01'), 0, 'okutulmayan ürün raf sayımında sıfırlanır (eski davranış)');
});

test('ana veride yalnız ürün bazlı sayım products taşır', () => {
  oturum('P5', ['101', '102']);
  const bas = JSON.parse(depo.master().json);
  const p5 = bas.counts.find((c) => c.id === 'P5');
  assert.deepStrictEqual([...p5.products].sort(), ['101', '102']);
  assert.strictEqual(bas.counts.find((c) => c.id === 'P4').products, undefined);
});

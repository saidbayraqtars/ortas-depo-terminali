// Ürünler ekranı (İsmail, 2026-12-22): sayılmış / sayılmamış süzgeci, yalnız aktif, sayılmamışlara sayım iş emri.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-sayimemri-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

depo._goruntuKur({
  surum: 2,
  at: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 2, ad: 'TOYBELEN' }],
  products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '102', code: 'HF-0310', name: 'Hava filtresi', unit: 'Adet' },
    { id: '103', code: 'AN-0040', name: 'Antifriz 4 L', unit: 'Adet' },
    { id: '104', code: 'ESKI', name: '(PASİF) Eski parça', unit: 'Adet', pasif: true },
  ],
  stock: { 1: { 101: 10, 102: 4, 103: 6, 104: 2 }, 2: { 101: 3 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
for (const r of ['A-01', 'A-02']) depo.rafEkle(1, r);
const koy = (pid, raf, q) => db.tx(() => depo.miktarAyarla(1, pid, raf, q, { kind: 'ADJUST', ts: Date.now() - 600000 }));
koy('101', 'A-01', 6);
koy('101', 'A-02', 4);
koy('102', 'A-01', 4);

const sayim = (id, status, d, satirlar) => {
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo, scope) VALUES(?,?,'S',1,'RAF',?,'ADMIN',?,?,'')", id, id, status, Date.now(), d);
  for (const [raf, pid] of satirlar) db.run('INSERT INTO count_line(session_id, shelf, product_id, counted, submitted_at) VALUES(?,?,?,1,?)', id, raf, pid, Date.now());
};
const liste = (o) => depo.urunListesi({ depo: 1, ...o });
const durum = (pid, o) => liste(o).liste.find((u) => u.id === pid)?.sayim?.durum || 'yok';

test('sayım durumu: hiç, eksik raf, tam; iptal sayım sayılmaz', () => {
  sayim('I', 'CANCELLED', 1, [['A-01', '102']]);
  assert.strictEqual(durum('102'), 'yok');
  sayim('S1', 'APPROVED', 1, [['A-01', '101'], ['A-01', '102']]);
  assert.strictEqual(durum('102'), 'sayildi');
  const u = liste().liste.find((x) => x.id === '101');
  assert.deepStrictEqual([u.sayim.durum, u.sayim.raflar], ['eksik', ['A-02']]);
  assert.strictEqual(durum('103'), 'yok');
});

test('süzgeç, sayaç, yalnız aktif ve sıralama (sayılan en altta)', () => {
  const r = liste({ aktif: true });
  assert.deepStrictEqual(r.liste.map((u) => u.id), ['103', '101', '102']);
  assert.deepStrictEqual(r.sayac, { sayilmis: 1, sayilmamis: 2 });
  assert.deepStrictEqual(liste({ aktif: true, filtre: 'sayilmis' }).liste.map((u) => u.id), ['102']);
  assert.deepStrictEqual(liste({ filtre: 'sayilmamis' }).liste.map((u) => u.id).sort(), ['101', '103', '104']);
});

test('bütün depolarda: stoku olan bir depo sayılmadıysa eksik', () => {
  sayim('S2', 'APPROVED', 1, [['A-02', '101']]);
  assert.strictEqual(durum('101'), 'sayildi');
  assert.strictEqual(durum('101', { depo: null }), 'eksik');
});

test('iş emri: raflı sayımda rafı olmayan ürün yanında açılan rafsız sayıma girer, hiçbiri atlanmaz; üründe "İş emrinde" görünür', () => {
  const r = depo.urunSayimiAc(1, { urunler: ['102', '103'] });
  assert.deepStrictEqual([r.urun, r.raf, r.rafsiz.urun], [1, 1, 1]);
  assert.strictEqual(db.get('SELECT kind FROM count_session WHERE id=?', r.rafsiz.id).kind, 'RAFSIZ');
  assert.deepStrictEqual(db.all('SELECT product_id FROM count_product WHERE session_id=?', r.rafsiz.id).map((x) => x.product_id), ['103']);
  assert.strictEqual(db.get('SELECT kind, scope FROM count_session WHERE id=?', r.id).scope, 'A-01');
  const z = depo.urunSayimiAc(1, { urunler: ['103'], rafsiz: true });
  assert.strictEqual(db.get('SELECT kind FROM count_session WHERE id=?', z.id).kind, 'RAFSIZ');
  assert.strictEqual(liste().liste.find((u) => u.id === '103').isEmri, true);
  const y = depo.urunSayimiAc(1, { urunler: ['103'] });
  assert.deepStrictEqual([db.get('SELECT kind FROM count_session WHERE id=?', y.id).kind, y.urun, y.rafsiz], ['RAFSIZ', 1, null]);
  assert.throws(() => depo.urunSayimiAc(1, { urunler: [] }), /seçilmedi/);
});

// İsmail 2026-12-31: "hiç sayılmamış, rafa da konmamış ürünleri nasıl bulacağım".
test("süzgeç: sayılmamış ve rafta yok; Vega'da stoğu olan, hiçbir rafta durmayan, hiç sayılmamış ürün", () => {
  const l = liste({ aktif: true, filtre: 'sayilmamis-rafsiz' });
  const beklenen = liste({ aktif: true }).liste.filter((u) => !u.sayim && u.vegaStock > 0 && !u.raf).map((u) => u.id);
  assert.deepStrictEqual(l.liste.map((u) => u.id), beklenen);
  assert.ok(!l.liste.some((u) => ['101', '102'].includes(u.id)), 'rafta duran ya da sayılmış ürün girmez');
  assert.strictEqual(l.toplam, beklenen.length);
});

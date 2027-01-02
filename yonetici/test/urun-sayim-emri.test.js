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

// İsmail 2027-01-02: 717 kodluk liste iki sayıma bölününce "ürünler eksik" göründü; rafı olmayan ürün de raf okutularak sayılıp rafa yazılsın.
test('iş emri: rafı olmayan ürün de aynı sayımda, ikinci sayım açılmaz; üründe "İş emrinde" görünür', () => {
  const once = db.get('SELECT COUNT(*) n FROM count_session').n;
  const r = depo.urunSayimiAc(1, { urunler: ['102', '103'] });
  assert.strictEqual(db.get('SELECT COUNT(*) n FROM count_session').n, once + 1);
  assert.deepStrictEqual([r.urun, r.raf, r.rafsiz, r.rafiYok], [2, 1, false, 1]);
  const s = db.get('SELECT kind, scope FROM count_session WHERE id=?', r.id);
  assert.deepStrictEqual([s.kind, s.scope], ['RAF', ''], 'rafı bilinmeyen ürün hangi rafta bulunursa orada sayılır: raf sınırı yok');
  assert.deepStrictEqual(db.all('SELECT product_id, shelves FROM count_product WHERE session_id=? ORDER BY product_id', r.id).map((x) => [x.product_id, x.shelves || '']), [['102', 'A-01'], ['103', '']]);
  assert.strictEqual(liste().liste.find((u) => u.id === '103').isEmri, true);
  const hepsiRafli = depo.urunSayimiAc(1, { urunler: ['102'] });
  assert.strictEqual(db.get('SELECT scope FROM count_session WHERE id=?', hepsiRafli.id).scope, 'A-01');
  const hepsiRafsiz = depo.urunSayimiAc(1, { urunler: ['103'] });
  assert.deepStrictEqual([db.get('SELECT kind FROM count_session WHERE id=?', hepsiRafsiz.id).kind, hepsiRafsiz.urun, hepsiRafsiz.rafiYok], ['RAF', 1, 1]);
  const z = depo.urunSayimiAc(1, { urunler: ['103'], rafsiz: true });
  assert.strictEqual(db.get('SELECT kind FROM count_session WHERE id=?', z.id).kind, 'RAFSIZ');
  assert.throws(() => depo.urunSayimiAc(1, { urunler: [] }), /seçilmedi/);
});

test('depoda hiç raf tanımlı değilse ürün sayımı rafsız açılır', () => {
  const r = depo.urunSayimiAc(2, { urunler: ['101', '103'] });
  assert.deepStrictEqual([db.get('SELECT kind FROM count_session WHERE id=?', r.id).kind, r.urun, r.raf, r.rafsiz], ['RAFSIZ', 2, 0, true]);
});

test('rafı olmayan ürün okutulduğu rafa kaydedilir: raf stoğu ve adresi oluşur; okutulmayan sayılmış sayılmaz', () => {
  const r = depo.urunSayimiAc(1, { urunler: ['103', '104'] });
  const t = Date.now();
  const c = depo.islemler('TRM-01', 'sefa', [{ id: 'op-rafsiz-1', type: 'COUNT_SUBMIT', createdAt: t, payload: {
    user: 'sefa', device: 'TRM-01', sessionId: r.id, depot: 1, shelves: [{ shelf: 'A-02', start: t - 5000, end: t }],
    lines: [{ shelf: 'A-02', productId: '103', system: 0, counted: 7, at: t - 1000 }],
  } }], { sentAt: t });
  assert.ok(c[0].ok, c[0].error);
  assert.strictEqual(db.get("SELECT qty FROM location WHERE depo=1 AND product_id='103' AND shelf='A-02'")?.qty, 7);
  assert.ok(db.get("SELECT 1 FROM product_home WHERE depo=1 AND product_id='103' AND shelf='A-02'"), 'raf, ürünün adresi olur');
  assert.strictEqual(db.get("SELECT qty FROM location WHERE depo=1 AND product_id='101' AND shelf='A-02'").qty, 4, 'raftaki öteki ürüne dokunulmaz');
  const oz = depo.sayimOzet(r.id);
  assert.deepStrictEqual(oz.urunler.map((u) => [u.productId, u.sayilan]), [['103', 7]], 'okutulmayan ürün 0 sayılmış görünmez');
});

// İsmail 2026-12-31: "hiç sayılmamış, rafa da konmamış ürünleri nasıl bulacağım".
test("süzgeç: sayılmamış ve rafta yok; Vega'da stoğu olan, hiçbir rafta durmayan, hiç sayılmamış ürün", () => {
  const l = liste({ aktif: true, filtre: 'sayilmamis-rafsiz' });
  const beklenen = liste({ aktif: true }).liste.filter((u) => !u.sayim && u.vegaStock > 0 && !u.raf).map((u) => u.id);
  assert.deepStrictEqual(l.liste.map((u) => u.id), beklenen);
  assert.ok(!l.liste.some((u) => ['101', '102'].includes(u.id)), 'rafta duran ya da sayılmış ürün girmez');
  assert.strictEqual(l.toplam, beklenen.length);
});

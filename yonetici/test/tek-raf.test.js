// "Tek rafa düşürülecek" listesi (tekraf.js): kodları yapıştırarak ekleme, açık/tamam durumu, TK raflarının sayılmaması,
// terminale giden ana veri alanı. Vega'sız; görüntü elle verilir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-tekraf-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const tekraf = require('../server/tekraf');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

depo._goruntuKur({
  surum: 2,
  at: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
  products: [
    { id: '101', code: 'MOBİS-18843-10062', name: 'Filtre A', unit: 'Adet' },
    { id: '102', code: 'AYD-01640', name: 'Balata B', unit: 'Adet' },
    { id: '103', code: 'GOETZE-14-028400-00', name: 'Segman C', unit: 'Adet' },
    { id: '104', code: 'GOETZE-14-028400-00', name: 'Segman C (ikiz kart)', unit: 'Adet' },
    { id: '105', code: 'PSB-41201', name: 'Disk D', unit: 'Adet' },
  ],
  stock: { 1: { 101: 5, 102: 3, 103: 2, 105: 1 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
const ev = (pid, ...raflar) => {
  for (const r of raflar) db.run("INSERT OR IGNORE INTO product_home(depo, product_id, shelf, source, updated_at) VALUES(1,?,?,'IMPORT',?)", pid, r, Date.now());
};
const konum = (pid, raf, qty) => db.run('INSERT OR REPLACE INTO location(depo, product_id, shelf, qty, updated_at) VALUES(1,?,?,?,?)', pid, raf, qty, Date.now());
ev('101', 'KAT-1-A1', 'KAT-2-B2');
konum('101', 'KAT-1-A1', 3);
konum('101', 'KAT-2-B2', 2);
ev('102', 'KO-4-E7', 'TK2-VW-28'); // ikinci adres Toybelen rafı: sayılmaz
ev('103', 'KAT-3-C1', 'KAT-3-C2');
ev('104', 'KAT-3-C1', 'KAT-3-C2'); // ikiz kart: adres kopyalanmış, stoku yok
ev('105', 'KUTU-1-9', 'KUTU-1-10', 'TK1-A');

test('kodlar yapıştırılır: İ/I ve boşluk farkı yok sayılır, bulunamayan ve belirsiz bildirilir', () => {
  const s = tekraf.ekle('MOBIS-18843-10062\n psb-41201 \nYOK-KOD\nAYD-01640\nGOETZE-14-028400-00\n', 'ali');
  assert.strictEqual(s.eklenen, 4, JSON.stringify(s));
  assert.deepStrictEqual(s.bulunamayan, ['YOK-KOD']);
  assert.deepStrictEqual(s.belirsiz, [], 'ikiz kartlardan Vega stoğu olan seçilir');
  const t = tekraf.ekle('AYD-01640');
  assert.deepStrictEqual({ eklenen: t.eklenen, zatenVar: t.zatenVar }, { eklenen: 0, zatenVar: 1 });
  const ids = db.all('SELECT product_id FROM tek_raf ORDER BY product_id').map((r) => r.product_id);
  assert.deepStrictEqual(ids, ['101', '102', '103', '105'], 'ikiz kartın stoklu olanı (103) eklendi');
});

test('açık = TK dışı birden fazla adres; terminale yalnız açıklar gider', () => {
  const l = tekraf.liste();
  const by = Object.fromEntries(l.kayitlar.map((x) => [x.id, x]));
  assert.strictEqual(by['101'].acik, true);
  assert.deepStrictEqual(by['101'].raflar.map((r) => `${r.raf}:${r.qty}`), ['KAT-1-A1:3', 'KAT-2-B2:2']);
  assert.strictEqual(by['102'].acik, false, 'TK2 rafı sayılmaz: tek adres kalır');
  assert.deepStrictEqual(by['102'].raflar.map((r) => r.raf), ['KO-4-E7']);
  assert.strictEqual(by['105'].acik, true);
  assert.deepStrictEqual(by['105'].raflar.map((r) => r.raf), ['KUTU-1-10', 'KUTU-1-9']);
  assert.strictEqual(l.acik, 3);
  assert.strictEqual(l.tamam, 1);
  assert.deepStrictEqual(tekraf.terminalGorunumu(), { depot: 1, exclude: ['TK'], products: ['101', '103', '105'] });
});

test('ana veri head parçasında tekRaf gider; adres silinince ürün listeden düşer', () => {
  const once = JSON.parse(depo.master().json).tekRaf;
  assert.deepStrictEqual(once.products, ['101', '103', '105']);
  db.run("DELETE FROM product_home WHERE depo=1 AND product_id='103' AND shelf='KAT-3-C2'");
  depo.degisti();
  const sonra = JSON.parse(depo.master().json).tekRaf;
  assert.deepStrictEqual(sonra.products, ['101', '105']);
  assert.strictEqual(tekraf.liste().kayitlar.find((x) => x.id === '103').acik, false);
});

test('tekilleştirilemiyor: terminal bildirir, uyarı susar, yönetici görür ve yeniden açabilir', () => {
  let no = 0;
  const gonder = (cihaz, kim, payload) => {
    const r = depo.islemler(cihaz, kim, [{ id: `skip-${++no}`, type: 'SINGLE_SHELF_SKIP', createdAt: Date.now(), payload: { user: kim, ...payload } }]);
    assert.strictEqual(r[0].ok, true, JSON.stringify(r));
  };
  // Eski kayıt listesi: 101 ve 105 açık. 101 için çalışan "olmuyor" der.
  gonder('K1', 'ali', { productId: '101', depot: 1, reason: 'Tek rafa sığmıyor' });
  let l = tekraf.liste();
  const k = l.kayitlar.find((x) => x.id === '101');
  assert.strictEqual(k.durum, 'TEKILLESTIRILEMEZ');
  assert.strictEqual(k.acik, false);
  assert.deepStrictEqual({ kim: k.tekillesmez.kim, cihaz: k.tekillesmez.cihaz, neden: k.tekillesmez.neden }, { kim: 'ali', cihaz: 'K1', neden: 'Tek rafa sığmıyor' });
  assert.deepStrictEqual([l.acik, l.tekillesmez, l.tamam], [1, 1, 2]);
  assert.deepStrictEqual(tekraf.terminalGorunumu().products, ['105'], 'terminalde yalnız açık kalan');
  // ikinci bildirim ilkini ezmez; listede olmayan ürün sessizce geçer
  gonder('K2', 'veli', { productId: '101', depot: 1, reason: 'Başka neden' });
  gonder('K1', 'ali', { productId: '999', depot: 1, reason: 'x' });
  assert.strictEqual(tekraf.liste().kayitlar.find((x) => x.id === '101').tekillesmez.kim, 'ali');
  // tamamlananları temizle atlanmışa dokunmaz
  assert.deepStrictEqual(tekraf.tamamlananlariTemizle(), { kaldirilan: 2 });
  assert.ok(tekraf.liste().kayitlar.some((x) => x.id === '101'));
  // yeniden aç: terminalde uyarı döner
  assert.deepStrictEqual(tekraf.yenidenAc(['101', '555']), { acilan: 1 });
  assert.strictEqual(tekraf.liste().kayitlar.find((x) => x.id === '101').durum, 'ACIK');
  assert.deepStrictEqual(tekraf.terminalGorunumu().products, ['101', '105']);
});

test('kaldır; kayıt kalmayınca alan hiç gitmez', () => {
  assert.deepStrictEqual(tekraf.tamamlananlariTemizle(), { kaldirilan: 0 });
  assert.deepStrictEqual(tekraf.kaldir(['101', '105']), { kaldirilan: 2 });
  assert.strictEqual(tekraf.terminalGorunumu(), null);
  assert.ok(!('tekRaf' in JSON.parse(depo.master().json)));
  assert.deepStrictEqual(tekraf.kaldir([]), { kaldirilan: 0 });
});


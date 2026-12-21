// Sayım satırı kararları (Ortaş İsmail, 2026-12-21): ürünün sağındaki düğmeden üç yol.
//  1. Sayımı kabul et ("sayıldı" notu, Vega'ya yazmaz)  2. Stoğu düzelt (sayılanı doğru say, o depoda Vega stokunu düzelt)
//  3. Sayıma gönder (yeniden sayım; kaynak sayımın deposunda açılır, Toybelen sayımı Merkez'e düşmez).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-satirkarar-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const vega = require('../server/vega');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const T = Date.now() - 3 * 3600 * 1000;
const goruntu = (stok, filigran, filigranAt = Date.now() + 1) =>
  depo._goruntuKur({
    surum: 2,
    at: Date.now(),
    filigran,
    filigranAt,
    depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
    products: [
      { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
      { id: '102', code: 'HF-0310', name: 'Hava filtresi', unit: 'Adet' },
      { id: '103', code: 'AN-0040', name: 'Antifriz 4 L', unit: 'Adet' },
    ],
    stock: { 108: stok },
    moved: [],
    barcodes: {},
    receipts: [],
  });
goruntu({ 101: 10, 102: 2, 103: 6 }, 500, T - 200000);

// Vega'ya gerçek bağlanılmaz: dondurma hareket okumasını ve fiş yazma/silmeyi kaydeden sahte işlevlerle değiştiriyoruz.
let hareketler = [];
vega.sayimHareketleri = async () => hareketler;
let yazilan = [];
let geriAlinan = [];
let fisNo = 0;
vega.sayimYaz = async (cfg, kalemler, secenek) => {
  yazilan.push({ kalemler, secenek });
  return { docs: [{ belgeNo: `SY-${++fisNo}`, giris: kalemler[0].fark > 0 || kalemler[0].hedef > 0, kalem: kalemler.length }], lines: [] };
};
vega.sayimGeriAl = async (cfg, docs) => {
  geriAlinan.push(docs);
};

const oturum = (id, depoNo = 108) =>
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,?,1,'RAFSIZ','OPEN','ADMIN',?,?)", id, 'SAY-' + id, 'Toybelen', T - 600000, depoNo);
let n = 0;
const gonder = (sid, cihaz, satirlar, an) => {
  const r = depo.islemler(cihaz, 'ali', [{ id: `k-${++n}`, type: 'COUNT_SUBMIT', createdAt: an, payload: { user: 'ali', device: cihaz, sessionId: sid, no: 'SAY-' + sid, depot: 108, shelfless: true, lines: satirlar.map(([pid, q, at]) => ({ shelf: 'RAFSIZ', productId: pid, system: 0, counted: q, at })) } }], { sentAt: Date.now() });
  assert.ok(r[0].ok, r[0].error);
};
const urunu = (sid, pid, secenek) => depo.sayimOzet(sid, secenek).urunler.find((x) => x.productId === pid);

oturum('D1');
gonder('D1', 'TRM-01', [['101', 7, T + 1000], ['102', 3, T + 2000]], T + 3000);

test('sayımı kabul et: "sayıldı" notu düşer, Vega\'ya yazılmaz, fark yerinde kalır', () => {
  depo.sayimUrunKabul('D1', '101');
  const u = urunu('D1', '101');
  assert.strictEqual(u.kabul, true);
  assert.strictEqual(u.karar.tur, 'KABUL');
  assert.strictEqual(u.karar.gecerli, true);
  assert.strictEqual(u.karar.not, 'sayıldı');
  assert.strictEqual(u.fark, -3, 'kabul farkı kapatmaz; fark onayda ya da stoğu düzeltle yazılır');
  assert.strictEqual(yazilan.length, 0, 'Vega\'ya yazılmadı');
  assert.strictEqual(depo.sayimOzet('D1').toplam.vegaFarkli, 2);
});

test('kabul kaldırılır; hiç okutulmamış ürün kabul edilemez', () => {
  depo.sayimUrunKabul('D1', '101', { kaldir: true });
  assert.strictEqual(urunu('D1', '101').karar, null);
  assert.throws(() => depo.sayimUrunKabul('D1', '103', { dahilSayilmayan: true }), /okutulmamış ürün kabul edilemez/);
  assert.throws(() => depo.sayimUrunKabul('D1', '999'), /Ürün bu sayımda yok/);
  assert.throws(() => depo.sayimUrunKabul('YOK', '101'), /Sayım bulunamadı/);
  depo.sayimUrunKabul('D1', '101');
});

test('stoğu düzelt: sayılan hedef olarak sayımın deposuna (Toybelen) yazılır, satır kapanır', async () => {
  const r = await depo.sayimUrunDuzelt('D1', '102');
  assert.strictEqual(yazilan.length, 1);
  assert.deepStrictEqual(yazilan[0].kalemler, [{ stokno: 102, hedef: 3 }]);
  assert.strictEqual(yazilan[0].secenek.depo, 108, 'Merkez\'e değil, sayımın deposuna');
  assert.deepStrictEqual(r.docs.map((d) => d.belgeNo), ['SY-1']);
  const u = urunu('D1', '102');
  assert.strictEqual(u.duzeltildi, true);
  assert.strictEqual(u.fark, 0);
  assert.deepStrictEqual(u.karar.belgeler.map((d) => d.belgeNo), ['SY-1']);
  assert.strictEqual(depo.sayimOzet('D1').toplam.vegaFarkli, 1, 'düzeltilen ürün fark listesinden çıktı');
});

test('aynı satır ikinci kez düzeltilmez; düzeltilmiş ürün kabul edilemez', async () => {
  await assert.rejects(() => depo.sayimUrunDuzelt('D1', '102'), /zaten düzeltildi/);
  assert.throws(() => depo.sayimUrunKabul('D1', '102'), /düzeltmeyi geri alın/);
  assert.throws(() => depo.sayimUrunKabul('D1', '102', { kaldir: true }), /düzeltmeyi geri alın/);
  assert.strictEqual(yazilan.length, 1);
});

test('fark yoksa düzeltilmez', async () => {
  gonder('D1', 'TRM-01', [['101', 10, T + 5000]], T + 6000);
  assert.strictEqual(urunu('D1', '101').fark, 0);
  await assert.rejects(() => depo.sayimUrunDuzelt('D1', '101'), /fark yok/);
  gonder('D1', 'TRM-01', [['101', 7, T + 8000]], T + 9000);
});

test('sayıma gönder: yeniden sayım kaynak sayımın deposunda açılır ve terminale o depoyla gider', () => {
  const r = depo.yenidenSayimAc('D1', { urunler: ['101'] });
  const y = db.get('SELECT * FROM count_session WHERE id=?', r.id);
  assert.strictEqual(y.depo, 108, 'Toybelen sayımı Merkez\'e düşmez');
  assert.strictEqual(y.kind, 'RAFSIZ');
  assert.strictEqual(y.kaynak, 'D1');
  const m = JSON.parse(depo.master().json);
  assert.strictEqual(m.counts.find((c) => c.id === r.id).depot, 108);
  assert.deepStrictEqual(m.counts.find((c) => c.id === r.id).products, ['101']);
  assert.strictEqual(urunu('D1', '101').yenidenSayim.id, r.id);
  db.run("UPDATE count_session SET status='CANCELLED' WHERE id=?", r.id);
});

test('onayda satırdan düzeltilen ürün tekrar yazılmaz (çift düzeltme olmaz)', async () => {
  yazilan = [];
  await depo.sayimOnayla('D1', { vegaYaz: true, stoknolar: ['101', '102'] });
  assert.strictEqual(yazilan.length, 1);
  assert.deepStrictEqual(yazilan[0].kalemler, [{ stokno: 101, hedef: 7 }], 'yalnız 101; 102 zaten düzeltilmişti');
  assert.strictEqual(db.get("SELECT status FROM count_session WHERE id='D1'").status, 'APPROVED');
});

test('onaylanmış sayımda satırdan düzeltme yapılamaz', async () => {
  await assert.rejects(() => depo.sayimUrunDuzelt('D1', '101'), /onaylanmış/);
});

test('düzeltmeden sonra ürün yeniden sayılıp toplam değişirse karar eskir; yeniden düzeltilince önceki fiş de kayıtta kalır; geri alma hepsini siler', async () => {
  oturum('D3');
  gonder('D3', 'TRM-01', [['102', 3, T + 1000]], T + 2000);
  yazilan = [];
  await depo.sayimUrunDuzelt('D3', '102');
  assert.strictEqual(urunu('D3', '102').duzeltildi, true);
  // Başka bir terminal de aynı ürünü saydı: toplam 5 oldu.
  gonder('D3', 'TRM-02', [['102', 2, T + 5000]], T + 6000);
  let u = urunu('D3', '102');
  assert.strictEqual(u.sayilan, 5);
  assert.strictEqual(u.duzeltildi, false);
  assert.strictEqual(u.karar.gecerli, false, 'karar eskidi');
  assert.strictEqual(u.fark, 3, 'yeni toplam 5 − Vega 2');
  assert.throws(() => depo.sayimUrunKabul('D3', '102'), /düzeltmeyi geri alın/, 'eski düzeltme fişleri ezilemez');
  await depo.sayimUrunDuzelt('D3', '102');
  assert.deepStrictEqual(yazilan[1].kalemler, [{ stokno: 102, hedef: 5 }]);
  u = urunu('D3', '102');
  assert.strictEqual(u.duzeltildi, true);
  assert.deepStrictEqual(u.karar.belgeler.map((d) => d.belgeNo), ['SY-3', 'SY-4']);
  await depo.sayimUrunDuzeltmeGeriAl('D3', '102');
  assert.deepStrictEqual(geriAlinan.at(-1).map((d) => d.belgeNo), ['SY-3', 'SY-4']);
  assert.strictEqual(urunu('D3', '102').karar, null);
  await assert.rejects(() => depo.sayimUrunDuzeltmeGeriAl('D3', '102'), /geri alınacak/);
});

test('Vega farkı dondurulmuşsa düzeltme dondurulan farkı yazar (sayımdan sonraki satış karışmaz)', async () => {
  oturum('D2');
  gonder('D2', 'TRM-01', [['101', 5, T + 8000]], T + 9000);
  gonder('D2', 'TRM-02', [['101', 3, T + 12000]], T + 13000);
  // Sayımdan sonra Vega'da: 101'den 1 satış, 4 alış faturası; şu anki Vega stoku 13 (sayım anında 10).
  db.run('INSERT INTO vega_filigran(at, ind) VALUES(?, 500)', T - 100000);
  goruntu({ 101: 13, 102: 2, 103: 6 }, 600);
  hareketler = [
    { stokno: '101', ind: 510, tip: 21, miktar: -1 },
    { stokno: '101', ind: 520, tip: 20, miktar: 4 },
  ];
  yazilan = [];
  await depo.sayimUrunDuzelt('D2', '101');
  const u = urunu('D2', '101');
  assert.strictEqual(u.donmus, true);
  assert.deepStrictEqual(yazilan[0].kalemler, [{ stokno: 101, fark: -2 }], 'sayım anındaki Vega 10: 8 − 10; şu anki stokla −5 olurdu');
  assert.strictEqual(u.duzeltildi, true);
  assert.strictEqual(u.fark, 0);
});

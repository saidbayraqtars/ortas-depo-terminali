// Raflı sayımda "bu ürün başka rafta da sayıldı" uyarısı (Ortaş İsmail, 2026-12-25): 6-7 kişi aynı anda sayarken.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-baskaraf-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });
depo._goruntuKur({
  surum: 2, at: Date.now(), filigran: 1, filigranAt: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
  products: ['101', '102', '103', '104', '105'].map((id) => ({ id, code: 'K-' + id, name: 'Ürün ' + id, unit: 'Adet' })),
  stock: {}, moved: [], barcodes: {}, receipts: [],
});
for (const r of ['KAT-1', 'KAT-2', 'KAT-3']) for (const d of [1, 108]) depo.rafEkle(d, r, {});

const oturum = (id, { d = 1, kaynak = '' } = {}) =>
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo, kaynak) VALUES(?,?,'Sayım',1,'RAF','OPEN','ADMIN',?,?,?)", id, 'SAY-' + id, Date.now(), d, kaynak);
const okut = (sid, kim, raf, pid, ek = {}) => depo.sayimIzle({ sessionId: sid, shelf: raf, productId: pid, user: kim, device: 'TRM-' + kim, ...ek }).raflar;
const kisa = (l) => l.map((x) => [x.shelf, x.user, x.durum, x.adet, x.sayimNo]);
let n = 0;
const gonder = (sid, kim, raf, satirlar) => {
  const r = depo.islemler('TRM-' + kim, kim, [{ id: `b-${++n}`, type: 'COUNT_SUBMIT', createdAt: Date.now(), payload: { user: kim, device: 'TRM-' + kim, sessionId: sid, no: 'SAY', depot: 1, shelves: [raf], lines: satirlar.map(([pid, q]) => ({ shelf: raf, productId: pid, system: 0, counted: q })) } }]);
  assert.ok(r[0].ok, r[0].error);
};

test('biri KAT-3\'te okutmuşken başkası aynı ürünü KAT-2\'de okutunca haber verilir; gönderilmesi beklenmez', () => {
  oturum('A');
  assert.deepStrictEqual(okut('A', 'sefa', 'KAT-3', '101'), []);
  assert.deepStrictEqual(kisa(okut('A', 'batuhan', 'KAT-2', '101')), [['KAT-3', 'sefa', 'SAYIYOR', undefined, undefined]]);
  assert.deepStrictEqual(okut('A', 'batuhan', 'KAT-2', '102'), [], 'başka ürün');
});

test('kendi okuttuğu ve aynı sayımda aynı raf uyarı değildir', () => {
  assert.deepStrictEqual(kisa(okut('A', 'sefa', 'KAT-1', '101')), [['KAT-2', 'batuhan', 'SAYIYOR', undefined, undefined]], 'kendi KAT-3 kaydı yok');
  assert.ok(!okut('A', 'mustafa', 'KAT-3', '101').some((x) => x.shelf === 'KAT-3'), 'KAT-3 raf uyarısıyla söylenir');
});

test('gönderince adet görünür; okuttuğunu silip gönderenin izi kalkar', () => {
  oturum('B');
  okut('B', 'sefa', 'KAT-3', '102');
  okut('B', 'sefa', 'KAT-3', '103');
  gonder('B', 'sefa', 'KAT-3', [['102', 4]]);
  assert.deepStrictEqual(kisa(okut('B', 'ali', 'KAT-2', '102').filter((x) => x.user === 'sefa')), [['KAT-3', 'sefa', 'GONDERDI', 4, undefined]]);
  assert.deepStrictEqual(okut('B', 'ali', 'KAT-2', '103'), []);
});

test('aynı depoda ayrı sayım da görülür (sayım numarasıyla); başka depo ve biten sayım görülmez', () => {
  oturum('C');
  oturum('T', { d: 108 });
  assert.deepStrictEqual(kisa(okut('C', 'veli', 'KAT-1', '102').filter((x) => x.user === 'sefa')), [['KAT-3', 'sefa', 'GONDERDI', 4, 'SAY-B']]);
  assert.deepStrictEqual(okut('T', 'veli', 'KAT-1', '102'), []);
  db.run("UPDATE count_session SET status='APPROVED' WHERE id='B'");
  assert.deepStrictEqual(okut('C', 'hasan', 'KAT-2', '102').filter((x) => x.sayimNo === 'SAY-B'), []);
});

test('30 yukarıda, 49 aşağıda: gönderilmeden adet görünür ve güncellenir; 0 olunca iz silinir', () => {
  oturum('E');
  okut('E', 'sefa', 'KAT-3', '101', { qty: 1 });
  okut('E', 'sefa', 'KAT-3', '101', { qty: 30 });
  const sefa = () => kisa(okut('E', 'ismail', 'KAT-2', '101', { qty: 49 }).filter((x) => x.user === 'sefa' && !x.sayimNo));
  assert.deepStrictEqual(sefa(), [['KAT-3', 'sefa', 'SAYIYOR', 30, undefined]]);
  gonder('E', 'sefa', 'KAT-3', [['101', 30]]);
  assert.deepStrictEqual(sefa(), [['KAT-3', 'sefa', 'GONDERDI', 30, undefined]]);
  gonder('E', 'ismail', 'KAT-2', [['101', 49]]);
  assert.strictEqual(depo.sayimOzet('E').urunler.find((u) => u.productId === '101').sayilan, 79);
  okut('E', 'ali', 'KAT-1', '102', { qty: 2 });
  okut('E', 'ali', 'KAT-1', '102', { qty: 0 });
  assert.deepStrictEqual(okut('E', 'veli', 'KAT-2', '102', { qty: 1 }).filter((x) => x.user === 'ali'), []);
});

test('kendi başka sayımda gönderdiği raf görünür; başka sayımın 24 saatten eski kaydı görünmez', () => {
  oturum('F1');
  oturum('F2');
  gonder('F1', 'cem', 'KAT-3', [['102', 8]]);
  const f = () => kisa(okut('F2', 'cem', 'KAT-2', '102', { qty: 1 }).filter((x) => x.sayimNo === 'SAY-F1'));
  assert.deepStrictEqual(f(), [['KAT-3', 'cem', 'GONDERDI', 8, 'SAY-F1']]);
  db.run("UPDATE count_line SET submitted_at=submitted_at-90000000 WHERE session_id='F1'");
  assert.deepStrictEqual(f(), []);
});

test('yeniden sayımda kaynak sayım uyarı üretmez', () => {
  oturum('K');
  gonder('K', 'sefa', 'KAT-3', [['103', 2]]);
  oturum('Y', { kaynak: 'K' });
  assert.deepStrictEqual(okut('Y', 'ali', 'KAT-2', '103'), []);
});

test('terminalde başlatılan serbest sayımlar da birbirini görür', () => {
  assert.deepStrictEqual(okut('LOCAL-1', 'sefa', 'KAT-3', '101', { depot: 108 }), []);
  assert.deepStrictEqual(kisa(okut('LOCAL-2', 'ali', 'KAT-2', '101', { depot: 108 })), [['KAT-3', 'sefa', 'SAYIYOR', undefined, undefined]]);
  assert.deepStrictEqual(okut('YOK', 'ali', 'KAT-2', '101'), []);
});

test('7 kişi aynı ürünü 7 ayrı rafta sayıp gönderince raflar toplanır, hiçbiri ezilmez', () => {
  oturum('Z');
  const kisiler = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  kisiler.forEach((k, i) => { depo.rafEkle(1, `KO-${i}`, {}); okut('Z', k, `KO-${i}`, '104'); });
  assert.strictEqual(okut('Z', 'h', 'KAT-1', '104').length, 7);
  kisiler.forEach((k, i) => gonder('Z', k, `KO-${i}`, [['104', i + 1]]));
  assert.strictEqual(depo.sayimOzet('Z').urunler.find((u) => u.productId === '104').sayilan, 28);
});

test('ayrı sayımlarda sayılan raflar: önce gönderenin farkı "kesin değil" olur, eksik diye yazılmaya hazır görünmez', () => {
  oturum('P1');
  oturum('P2');
  depo.rafEkle(1, 'P-1', {});
  depo.rafEkle(1, 'P-2', {});
  gonder('P1', 'sefa', 'P-1', [['105', 4]]);
  gonder('P2', 'ali', 'P-2', [['105', 6]]);
  const u = (sid) => depo.sayimOzet(sid).urunler.find((x) => x.productId === '105');
  assert.ok(u('P1').sayilmayanRaflar.some((r) => r.shelf === 'P-2'));
  assert.strictEqual(u('P2').hedef, 6, 'yalnız bu sayımda sayılan');
  assert.deepStrictEqual(u('P2').sayilmayanRaflar.filter((r) => r.sayim).map((r) => [r.shelf, r.qty]), [['P-1', 4]], 'öteki rafın başka sayımda sayıldığı görünür');
});

test('kendi aynı sayımda gönderdiği raf da toplama girer (sayım kapanıp yeniden açılınca terminalde satırı kalmaz)', () => {
  oturum('Q1');
  gonder('Q1', 'veli', 'KAT-1', [['105', 5]]);
  const l = kisa(okut('Q1', 'veli', 'KAT-2', '105', { qty: 49 }).filter((x) => !x.sayimNo));
  assert.deepStrictEqual(l, [['KAT-1', 'veli', 'GONDERDI', 5, undefined]]);
});

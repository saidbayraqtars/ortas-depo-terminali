// Çevrimdışı kalan terminalin sayımı boşa düşmesin (Said, 2026-12-25): geç gelen gönderim, kapatılmış/onaylanmış sayım, yeniden deneme,
// kopan bağlantıda çift gönderim, geç gelen eski sayımın yeniyi ezmemesi, düzeltme fişinin farkı ikinci kez doğurmaması.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-cevrimdisi-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const vega = require('../server/vega');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });
const goruntu = (stok, filigran = 500, filigranAt = Date.now() + 1) => depo._goruntuKur({
  surum: 2, at: Date.now(), filigran, filigranAt, depolar: [{ ind: 1, ad: 'MERKEZ' }],
  products: Array.from({ length: 12 }, (_, i) => ({ id: String(101 + i), code: `K-${101 + i}`, name: `Ürün ${101 + i}`, unit: 'Adet' })),
  stock: { 1: stok }, moved: [], barcodes: {}, receipts: [],
});
goruntu({ 101: 80 });
for (const r of ['KAT-1', 'KAT-2', 'KAT-3', 'KAT-4', 'KAT-5']) depo.rafEkle(1, r, {});
const SAAT = 3600000;
const oturum = (id, ek = {}) => db.run(
  "INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, closed_at, depo) VALUES(?,?,'Sayım',1,?,?,'ADMIN',?,?,1)",
  id, 'SAY-' + id, ek.kind || 'RAF', ek.status || 'OPEN', Date.now() - 5 * SAAT, ek.status ? Date.now() : null);
const durum = (id, st) => db.run('UPDATE count_session SET status=?, closed_at=? WHERE id=?', st, Date.now(), id);
let n = 0;
/** Terminal gönderimi: `an` rafın sayıldığı an. Çevrimdışı terminalde gönderim (sentAt) çok sonradır. */
const islem = (sid, kim, raf, satirlar, an, ek = {}) => ({
  id: ek.id || `ç-${++n}`, type: 'COUNT_SUBMIT', createdAt: an + 1000,
  payload: { user: kim, device: 'TRM-' + kim, sessionId: sid, no: 'SAY-' + sid, title: 'Sayım', depot: 1, shelves: [raf], shelfTimes: [{ shelf: raf, start: an - 1000, end: an }],
    lines: satirlar.map(([pid, q]) => ({ shelf: raf, productId: pid, system: 0, counted: q, at: an })), ...(ek.payload || {}) },
});
const yolla = (op) => depo.islemler(op.payload.device, op.payload.user, [op], { sentAt: Date.now() })[0];
const sayilan = (sid, pid) => depo.sayimOzet(sid).urunler.find((u) => u.productId === pid)?.sayilan;

test('cevap kaybolursa aynı gönderim yeniden gelir: iki kez sayılmaz', () => {
  oturum('A');
  const op = islem('A', 'veli', 'KAT-1', [['102', 7]], Date.now() - SAAT);
  assert.ok(yolla(op).ok);
  assert.ok(yolla(op).ok);
  assert.strictEqual(sayilan('A', '102'), 7);
  assert.strictEqual(depo.miktar(1, '102', 'KAT-1'), 7);
});

test('kapatılmış sayıma çevrimdışı terminalin sayımı alınır', () => {
  oturum('B');
  durum('B', 'CLOSED');
  assert.ok(yolla(islem('B', 'veli', 'KAT-1', [['103', 5]], Date.now() - 3 * SAAT)).ok);
  assert.strictEqual(sayilan('B', '103'), 5);
});

test('onaylanmış sayıma geç gelen raf sayımı kaybolmaz: onay bekleyen ayrı sayım olur, onaylanmış sayım değişmez', () => {
  oturum('C');
  assert.ok(yolla(islem('C', 'ali', 'KAT-2', [['104', 49]], Date.now() - 2 * SAAT)).ok);
  durum('C', 'APPROVED');
  const op = islem('C', 'veli', 'KAT-3', [['104', 30]], Date.now() - 3 * SAAT);
  assert.ok(yolla(op).ok);
  assert.strictEqual(sayilan('C', '104'), 49);
  const y = db.get("SELECT * FROM count_session WHERE note LIKE '%SAY-C%'");
  assert.ok(y);
  assert.strictEqual(y.status, 'CLOSED');
  assert.match(y.title, /geç gelen/);
  assert.match(y.note, /veli/);
  assert.strictEqual(sayilan(y.id, '104'), 30);
  assert.strictEqual(depo.miktar(1, '104', 'KAT-3'), 30);
  assert.ok(yolla(op).ok, 'yineleme');
  assert.strictEqual(db.get("SELECT COUNT(*) AS n FROM count_session WHERE note LIKE '%SAY-C%'").n, 1);
});

test('reddedilen sayım "Yeniden dene" ile yeniden değerlendirilir (rafsız: onay geri alınınca geçer)', async () => {
  oturum('D', { kind: 'RAFSIZ' });
  durum('D', 'APPROVED');
  const op = islem('D', 'veli', '#RAFSIZ', [['105', 9]], Date.now() - SAAT, { payload: { shelfless: true, shelves: undefined, shelfTimes: undefined } });
  const r = yolla(op);
  assert.ok(!r.ok);
  assert.match(r.error, /onay/i);
  await depo.sayimGeriAl('D');
  assert.ok(yolla(op).ok, 'yeniden deneme');
  assert.strictEqual(sayilan('D', '105'), 9);
  assert.ok(yolla(op).ok);
  assert.strictEqual(sayilan('D', '105'), 9);
});

test('iptal edilen sayıma gönderim alınmaz, raf değişmez', () => {
  oturum('E');
  durum('E', 'CANCELLED');
  assert.ok(!yolla(islem('E', 'veli', 'KAT-4', [['106', 3]], Date.now() - SAAT)).ok);
  assert.strictEqual(depo.miktar(1, '106', 'KAT-4'), 0);
});

test('çevrimdışı terminalin eski sayımı, aynı rafın başkasınca sonradan yapılan sayımını ezmez; nota düşer', () => {
  oturum('F');
  assert.ok(yolla(islem('F', 'ali', 'KAT-5', [['107', 28]], Date.now() - SAAT)).ok);
  assert.ok(yolla(islem('F', 'veli', 'KAT-5', [['107', 30]], Date.now() - 3 * SAAT)).ok, 'terminal kuyruğunda takılmaz');
  assert.strictEqual(sayilan('F', '107'), 28);
  assert.strictEqual(depo.miktar(1, '107', 'KAT-5'), 28);
  assert.match(db.get("SELECT note FROM count_session WHERE id='F'").note, /KAT-5.*veli/);
  // Aynı kişinin kendi rafını yeniden göndermesi ve gerçekten sonra sayan geçerli olur.
  assert.ok(yolla(islem('F', 'veli', 'KAT-5', [['107', 27]], Date.now() - 60000)).ok);
  assert.strictEqual(sayilan('F', '107'), 27);
});

test('Vega stoku düzeltildikten sonra çevrimdışı terminalin rafı gelirse aynı fark ikinci kez doğmaz', async () => {
  // G-2 49 + G-3 30 = 79, Vega 80. G-3 henüz gelmeden stok düzeltilir: Vega sayılana (49) çekilir.
  oturum('G');
  for (const r of ['G-2', 'G-3']) depo.rafEkle(1, r, {});
  db.tx(() => depo.miktarAyarla(1, '101', 'G-3', 30, { kind: 'ADJUST', ts: Date.now() - 20 * SAAT }));
  db.run('INSERT OR REPLACE INTO vega_filigran(at, ind) VALUES(?, 500)', Date.now() - 3 * SAAT - 60000);
  assert.ok(yolla(islem('G', 'ali', 'G-2', [['101', 49]], Date.now() - 3 * SAAT)).ok);
  const eskiH = vega.sayimHareketleri;
  const eskiY = vega.sayimYaz;
  vega.sayimHareketleri = async () => [];
  vega.sayimYaz = async (c, k) => ({ docs: [{ belgeNo: 'T1', giris: false }], lines: k.map((x) => ({ stokno: x.stokno, once: 80, hedef: 49, fark: -31 })) });
  try {
    goruntu({ 101: 80 }, 510);
    await depo.sayimDondur();
    assert.strictEqual(depo.sayimOzet('G').urunler.find((u) => u.productId === '101').fark, -31);
    await depo.sayimUrunDuzelt('G', '101');
    // Çevrimdışı terminal bağlandı: G-3'te gerçekten 30 saymış. Vega artık 49; fiş 94 sayımdan sonra görünüyor.
    assert.ok(yolla(islem('G', 'veli', 'G-3', [['101', 30]], Date.now() - 3 * SAAT)).ok);
    vega.sayimHareketleri = async () => [{ stokno: '101', ind: 520, tip: 94, miktar: -31 }];
    goruntu({ 101: 49 }, 530);
    await depo.sayimDondur();
    const u = depo.sayimOzet('G').urunler.find((x) => x.productId === '101');
    assert.strictEqual(u.sayilan, 79);
    assert.strictEqual(u.fark, 30);
  } finally {
    vega.sayimHareketleri = eskiH;
    vega.sayimYaz = eskiY;
  }
});

test('ana veri: kapanan/onaylanan sayım bildirilir (terminal gönderilmemiş sayımı silmesin), iptal edilen bildirilmez', () => {
  const k = depo.masterGovde ? depo.masterGovde().closedCounts : JSON.parse(depo.master().json).closedCounts;
  assert.ok(k.includes('B') && k.includes('C'));
  assert.ok(!k.includes('E') && !k.includes('F'));
});

test('6 terminal çevrimdışı sayıp karışık sırada bağlanınca hepsi toplanır', () => {
  oturum('H');
  const an = Date.now() - 4 * SAAT;
  const ops = ['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => { depo.rafEkle(1, `ÇD-${i}`, {}); return islem('H', k, `ÇD-${i}`, [['108', 10 + i]], an + i * 60000); });
  for (const i of [3, 0, 5, 1, 4, 2]) assert.ok(yolla(ops[i]).ok);
  for (const op of ops) assert.ok(yolla(op).ok);
  assert.strictEqual(sayilan('H', '108'), 75);
});

test('henüz göndermeyen terminal sayım ekranında görünür, gönderince kalkar', () => {
  oturum('I');
  depo.sayimIzle({ sessionId: 'I', shelf: 'KAT-1', user: 'veli', device: 'TRM-veli' });
  assert.deepStrictEqual(depo.sayimOzet('I').gondermeyen.map((x) => [x.user, x.raflar]), [['veli', ['KAT-1']]]);
  assert.ok(yolla(islem('I', 'veli', 'KAT-1', [['109', 1]], Date.now())).ok);
  assert.deepStrictEqual(depo.sayimOzet('I').gondermeyen, []);
});

test('geç gelen eski sayım, rafın başka bir sayımda sonradan sayılan miktarını ezmez; kendi satırı kayıtta durur', () => {
  oturum('J');
  oturum('K');
  assert.ok(yolla(islem('K', 'ali', 'KAT-4', [['110', 28]], Date.now() - SAAT)).ok);
  assert.ok(yolla(islem('J', 'veli', 'KAT-4', [['110', 30], ['111', 5]], Date.now() - 3 * SAAT)).ok);
  assert.strictEqual(depo.miktar(1, '110', 'KAT-4'), 28);
  assert.strictEqual(depo.miktar(1, '111', 'KAT-4'), 0, 'yeni sayımda rafta çıkmadı');
  assert.strictEqual(sayilan('J', '110'), 30);
  assert.match(db.get("SELECT note FROM count_session WHERE id='J'").note, /KAT-4.*başka bir sayımda/);
  // Zaman sırası doğruysa sonraki sayım raf stokunu değiştirir.
  assert.ok(yolla(islem('J', 'veli', 'KAT-4', [['110', 26]], Date.now() - 60000)).ok);
  assert.strictEqual(depo.miktar(1, '110', 'KAT-4'), 26);
});

test('rafsız: hata almış eski gönderim yeniden denenince aynı terminalin yeni gönderiminin yerine geçmez', async () => {
  oturum('L', { kind: 'RAFSIZ' });
  const rs = { payload: { shelfless: true, shelves: undefined, shelfTimes: undefined } };
  durum('L', 'APPROVED');
  const eski = islem('L', 'veli', '#RAFSIZ', [['102', 3]], Date.now() - 2 * SAAT, rs);
  assert.ok(!yolla(eski).ok);
  await depo.sayimGeriAl('L');
  assert.ok(yolla(islem('L', 'veli', '#RAFSIZ', [['102', 3], ['103', 4]], Date.now() - SAAT, rs)).ok);
  assert.ok(yolla(eski).ok);
  assert.strictEqual(sayilan('L', '102'), 3);
  assert.strictEqual(sayilan('L', '103'), 4);
});

test("Vega'dan kalkmış ürün sayıldıysa sessizce düşmez, sayımın notunda görünür", () => {
  oturum('M');
  assert.ok(yolla(islem('M', 'veli', 'KAT-1', [['112', 2], ['999', 6]], Date.now() - 60000)).ok);
  assert.match(db.get("SELECT note FROM count_session WHERE id='M'").note, /bulunamayan 1 ürün alınmadı \(kart 999 KAT-1 6 adet\)/);
  oturum('N', { kind: 'RAFSIZ' });
  assert.ok(yolla(islem('N', 'veli', '#RAFSIZ', [['112', 2], ['999', 6]], Date.now() - 60000, { payload: { shelfless: true, shelves: undefined, shelfTimes: undefined } })).ok);
  assert.match(db.get("SELECT note FROM count_session WHERE id='N'").note, /bulunamayan 1 ürün alınmadı \(kart 999 6 adet\)/);
});

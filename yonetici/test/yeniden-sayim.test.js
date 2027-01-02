// Yeniden sayım (Said, 2026-12-21): biten bir sayımdan seçilen ürünler, komple sayımı geri çevirmeden, yeni bir ürün bazlı sayım
// olarak terminale verilir. Kaynak sayıma dokunulmaz; yeni sayım kaynağını (kaynak) ve seçilen ürünleri (count_product) taşır.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-yenisayim-'));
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
    { id: '104', code: 'BJ-0001', name: 'Bujı', unit: 'Adet' },
  ],
  stock: { 1: { 101: 10, 102: 4, 103: 6, 104: 0 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
for (const r of ['A-01', 'A-02', 'A-03']) depo.rafEkle(1, r);
const koy = (pid, raf, q) => db.tx(() => depo.miktarAyarla(1, pid, raf, q, { kind: 'ADJUST', ts: T - 600000 }));
koy('101', 'A-01', 6);
koy('101', 'A-02', 4);
koy('102', 'A-01', 4);
koy('103', 'A-03', 6);

let n = 0;
const gonder = (type, payload) =>
  depo.islemler('TRM-01', 'ali', [{ id: `y-${++n}`, type, createdAt: Date.now(), payload: { user: 'ali', device: 'TRM-01', ...payload } }], { sentAt: Date.now() });
const oturum = (id, kind = 'RAF', durum = 'OPEN', scope = '') =>
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo, scope) VALUES(?,?,'Kaynak',1,?,?,'ADMIN',?,1,?)", id, 'SAY-' + id, kind, durum, Date.now() - 600000, scope);

// Kaynak raf sayımı: 101 iki rafta sayıldı, 102 A-01'de sayıldı, 103 A-03'te sıfır sayıldı (rafta yoktu), 104 hiç sayılmadı.
oturum('K1', 'RAF', 'CLOSED', 'A-01,A-02,A-03');
assert.ok(gonder('COUNT_SUBMIT', {
  sessionId: 'K1', no: 'SAY-K1', depot: 1, shelves: ['A-01', 'A-02', 'A-03'],
  lines: [
    { shelf: 'A-01', productId: '101', system: 6, counted: 5 },
    { shelf: 'A-02', productId: '101', system: 4, counted: 4 },
    { shelf: 'A-01', productId: '102', system: 4, counted: 4 },
  ],
})[0].ok);

test('seçilen ürünler yeni ürün bazlı sayım olur; kapsam ürünlerin sayıldığı raflardır', () => {
  const r = depo.yenidenSayimAc('K1', { urunler: ['101', '102'] });
  assert.strictEqual(r.urun, 2);
  assert.strictEqual(r.raf, 2);
  assert.strictEqual(r.rafsiz, null);
  const y = db.get('SELECT * FROM count_session WHERE id=?', r.id);
  assert.strictEqual(y.kind, 'RAF');
  assert.strictEqual(y.status, 'OPEN');
  assert.strictEqual(y.kaynak, 'K1');
  assert.strictEqual(y.blind, 1, 'yeniden sayım varsayılan kör');
  assert.strictEqual(y.title, 'SAY-K1 yeniden sayım');
  assert.strictEqual(y.depo, 1);
  assert.strictEqual(y.scope, 'A-01,A-02');
  assert.deepStrictEqual(db.all('SELECT product_id FROM count_product WHERE session_id=? ORDER BY product_id', r.id).map((x) => x.product_id), ['101', '102']);
  assert.notStrictEqual(r.no, 'SAY-K1');
});

test('kaynak sayıma dokunulmaz: durum, satırlar ve ürün sayısı aynı kalır', () => {
  const k = db.get('SELECT status, kind FROM count_session WHERE id=?', 'K1');
  assert.strictEqual(k.status, 'CLOSED');
  assert.strictEqual(db.all('SELECT * FROM count_line WHERE session_id=?', 'K1').length, 4, 'üç satır + A-03\'te sıfırlanan satır');
  assert.strictEqual(depo.sayimOzet('K1').oturum.urunSayisi, 0, 'kaynak sayım ürün bazlı değil');
});

test('sıfır sayılan ve şimdi rafta olmayan ürünün kaynak sayımdaki rafı da kapsama girer', () => {
  // 103 A-03'te (sayımdan önce 6'ydı) sayımda 0 sayıldı: şimdi A-03'te stoku yok ama kaynak satırında raf var.
  koy('103', 'A-03', 0);
  db.run("INSERT OR REPLACE INTO count_line(session_id, shelf, product_id, terminal_system, server_before, counted, user, device, submitted_at) VALUES('K1','A-03','103',6,6,0,'ali','TRM-01',?)", Date.now());
  const r = depo.yenidenSayimAc('K1', { urunler: ['103'], title: 'Antifriz kontrol', blind: false, note: 'Depocu bir daha baksın' });
  const y = db.get('SELECT * FROM count_session WHERE id=?', r.id);
  assert.strictEqual(y.scope, 'A-03');
  assert.strictEqual(y.title, 'Antifriz kontrol');
  assert.strictEqual(y.blind, 0);
  assert.strictEqual(y.note, 'Depocu bir daha baksın');
});

test('rafı hiç bilinmeyen ürün atlanmaz: yanında açılan rafsız sayıma girer; hepsi rafsızsa tek rafsız sayım', () => {
  const r = depo.yenidenSayimAc('K1', { urunler: ['101', '104'] });
  assert.strictEqual(r.urun, 1);
  assert.strictEqual(r.rafsiz.urun, 1);
  assert.deepStrictEqual(db.all('SELECT product_id FROM count_product WHERE session_id=?', r.rafsiz.id).map((x) => x.product_id), ['104']);
  const ek = db.get('SELECT * FROM count_session WHERE id=?', r.rafsiz.id);
  assert.deepStrictEqual([ek.kind, ek.title, ek.kaynak, ek.scope], ['RAFSIZ', 'SAY-K1 yeniden sayım · rafı olmayanlar', 'K1', '']);
  assert.deepStrictEqual(db.all('SELECT product_id FROM count_product WHERE session_id=?', r.id).map((x) => x.product_id), ['101']);
  const z = depo.yenidenSayimAc('K1', { urunler: ['104'] });
  assert.deepStrictEqual([db.get('SELECT kind FROM count_session WHERE id=?', z.id).kind, z.urun, z.raf, z.rafsiz], ['RAFSIZ', 1, 0, null]);
});

test('geçersiz istekler reddedilir: ürün yok, Vega\'da olmayan ürün, çok ürün, iptal sayım, olmayan sayım', () => {
  assert.throws(() => depo.yenidenSayimAc('K1', { urunler: [] }), /ürün seçilmedi/);
  assert.throws(() => depo.yenidenSayimAc('K1', {}), /ürün seçilmedi/);
  assert.throws(() => depo.yenidenSayimAc('K1', { urunler: ['999'] }), /Vega'da bulunamayan ürün: 999/);
  assert.throws(() => depo.yenidenSayimAc('K1', { urunler: Array.from({ length: 20001 }, (_, i) => String(1000 + i)) }), /en çok 20000/);
  assert.throws(() => depo.yenidenSayimAc('YOK', { urunler: ['101'] }), (e) => e.status === 404);
  oturum('K2', 'RAF', 'CANCELLED');
  assert.throws(() => depo.yenidenSayimAc('K2', { urunler: ['101'] }), (e) => e.status === 400 && /İptal/.test(e.message));
});

test('onaylanmış sayımdan da açılabilir', () => {
  oturum('K3', 'RAF', 'APPROVED');
  db.run("INSERT INTO count_line(session_id, shelf, product_id, terminal_system, server_before, counted, user, device, submitted_at) VALUES('K3','A-01','102',4,4,4,'ali','TRM-01',?)", Date.now());
  const r = depo.yenidenSayimAc('K3', { urunler: ['102'] });
  assert.strictEqual(db.get('SELECT kaynak FROM count_session WHERE id=?', r.id).kaynak, 'K3');
});

test('terminale ürün listesiyle gider; yeni sayımda yalnız seçilen ürün işlenir, öteki raf içeriğine dokunulmaz', () => {
  const r = depo.yenidenSayimAc('K1', { urunler: ['101'] });
  const bas = JSON.parse(depo.master().json);
  const c = bas.counts.find((x) => x.id === r.id);
  assert.deepStrictEqual(c.products, ['101']);
  assert.deepStrictEqual(c.scope, ['A-01', 'A-02']);
  const g = gonder('COUNT_SUBMIT', {
    sessionId: r.id, no: r.no, depot: 1, shelves: ['A-01', 'A-02'],
    lines: [
      { shelf: 'A-01', productId: '101', system: 5, counted: 7 },
      { shelf: 'A-02', productId: '101', system: 4, counted: 4 },
      { shelf: 'A-01', productId: '102', system: 4, counted: 0 },
    ],
  });
  assert.ok(g[0].ok, g[0].error);
  assert.strictEqual(depo.miktar(1, '101', 'A-01'), 7, 'yeniden sayılan ürün güncellendi');
  assert.strictEqual(depo.miktar(1, '102', 'A-01'), 4, 'seçilmeyen ürüne dokunulmadı');
});

test('kaynak sayımın özeti: ürün başına yeniden sayım, iptal edilen sayılmaz; yeni sayımın kaynak numarası', () => {
  const ad = depo.sayimOzet('K1');
  const u101 = ad.urunler.find((u) => u.productId === '101');
  assert.ok(u101.yenidenSayim, '101 yeniden sayıma verildi');
  assert.strictEqual(u101.yenidenSayim.status, 'OPEN');
  const yeni = db.get('SELECT id, no FROM count_session WHERE id=?', u101.yenidenSayim.id);
  assert.strictEqual(u101.yenidenSayim.no, yeni.no);
  assert.strictEqual(depo.sayimOzet(yeni.id).oturum.kaynakNo, 'SAY-K1');
  assert.strictEqual(depo.sayimOzet(yeni.id).oturum.urunSayisi, 1);
  // Yeniden sayımı iptal edince kaynakta görünmez.
  const iptal = depo.yenidenSayimAc('K1', { urunler: ['102'] });
  assert.strictEqual(depo.sayimOzet('K1').urunler.find((u) => u.productId === '102').yenidenSayim.id, iptal.id, 'en son açılan');
  db.run("UPDATE count_session SET status='CANCELLED' WHERE id=?", iptal.id);
  const sonra = depo.sayimOzet('K1').urunler.find((u) => u.productId === '102').yenidenSayim;
  assert.ok(!sonra || sonra.id !== iptal.id, 'iptal edilen yeniden sayım artık görünmez');
});

// ---- Rafsız kaynak -----------------------------------------------------------------------------
oturum('R1', 'RAFSIZ', 'CLOSED');
const rsatir = (productId, counted) => ({ shelf: 'RAFSIZ', productId, system: 0, counted, at: Date.now() - 1000 });
assert.ok(gonder('COUNT_SUBMIT', { sessionId: 'R1', no: 'SAY-R1', depot: 1, shelfless: true, lines: [rsatir('101', 8), rsatir('102', 3)] })[0].ok);

test('rafsız kaynaktan rafsız ürün bazlı sayım açılır ve terminale rafsız + ürün listesiyle gider', () => {
  const r = depo.yenidenSayimAc('R1', { urunler: ['102'] });
  assert.strictEqual(r.raf, 0);
  const y = db.get('SELECT * FROM count_session WHERE id=?', r.id);
  assert.strictEqual(y.kind, 'RAFSIZ');
  assert.strictEqual(y.scope, '');
  assert.strictEqual(y.kaynak, 'R1');
  const c = JSON.parse(depo.master().json).counts.find((x) => x.id === r.id);
  assert.strictEqual(c.shelfless, true);
  assert.deepStrictEqual(c.products, ['102']);
  assert.strictEqual(depo.sayimOzet(r.id).oturum.urunSayisi, 1);
});

test('rafsız yeniden sayımda seçilmeyen ürünün satırı yok sayılır', () => {
  const r = depo.yenidenSayimAc('R1', { urunler: ['102'] });
  const g = gonder('COUNT_SUBMIT', { sessionId: r.id, no: r.no, depot: 1, shelfless: true, lines: [rsatir('102', 5), rsatir('101', 9)] });
  assert.ok(g[0].ok, g[0].error);
  const o = depo.sayimOzet(r.id);
  assert.deepStrictEqual(o.urunler.map((u) => u.productId), ['102']);
  assert.strictEqual(o.urunler[0].sayilan, 5);
  assert.deepStrictEqual(depo.sayimOzet('R1').urunler.find((u) => u.productId === '101').yenidenSayim, null, '101 rafsız kaynakta yeniden sayıma verilmedi');
});

test('rafsız yeniden sayımda "sayılmayanları ekle" yalnız seçilen ürünleri getirir', () => {
  const r = depo.yenidenSayimAc('R1', { urunler: ['101', '103'] });
  const o = depo.sayimOzet(r.id, { dahilSayilmayan: true });
  assert.deepStrictEqual(o.urunler.map((u) => u.productId).sort(), ['101', '103']);
  assert.ok(o.urunler.every((u) => u.sayilmadi && u.sayilan === 0));
});

test('ürün bazlı sayımda her ürün sayıldı / sayılmadı görünür; raflı sayımda sayılmayı bekleyen raf sayısı da', () => {
  const r = depo.yenidenSayimAc('K1', { urunler: ['101', '102'] });
  let o = depo.sayimOzet(r.id);
  assert.deepStrictEqual(o.urunDurum.map((d) => [d.productId, d.sayildi]).sort(), [['101', false], ['102', false]]);
  assert.strictEqual(o.urunDurum.find((d) => d.productId === '101').kalanRaf, 2, '101 iki rafta (A-01, A-02)');
  assert.strictEqual(o.urunDurum.find((d) => d.productId === '102').kalanRaf, 1);
  // Yalnız A-02 sayıldı (orada yalnız 101 var): 101 sayıldı ama A-01 kaldı; 102 A-01'de, henüz sayılmadı.
  assert.ok(gonder('COUNT_SUBMIT', { sessionId: r.id, no: r.no, depot: 1, shelves: ['A-02'], lines: [{ shelf: 'A-02', productId: '101', system: 4, counted: 4 }] })[0].ok);
  o = depo.sayimOzet(r.id);
  const d101 = o.urunDurum.find((d) => d.productId === '101');
  assert.strictEqual(d101.sayildi, true);
  assert.strictEqual(d101.kalanRaf, 1, 'A-01 kaldı');
  assert.strictEqual(o.urunDurum.find((d) => d.productId === '102').sayildi, false);
  assert.deepStrictEqual(o.urunDurum.map((d) => d.productId), ['102', '101'], 'sayılmayanlar önce');
  assert.strictEqual(depo.sayimOzet('K1').urunDurum, null, 'ürün bazlı olmayan sayımda yok');
});

test('rafsız yeniden sayımda ürün durumu: raf sayısı yok', () => {
  const r = depo.yenidenSayimAc('R1', { urunler: ['101', '102'] });
  assert.ok(gonder('COUNT_SUBMIT', { sessionId: r.id, no: r.no, depot: 1, shelfless: true, lines: [rsatir('101', 8)] })[0].ok);
  const o = depo.sayimOzet(r.id);
  assert.deepStrictEqual(o.urunDurum.map((d) => [d.productId, d.sayildi, d.kalanRaf]), [['102', false, 0], ['101', true, 0]]);
});

// İsmail 2026-12-22: rafı sayılmamış üründe fark 0 görünüyordu; program sayılmayan raftaki kaydı var sayıyor, bunu söylemeli.
test('sayılmayan raf adıyla bildirilir; raf sayılınca uyarı kalkar ve eksik ortaya çıkar', () => {
  koy('104', 'A-02', 1);
  koy('104', 'A-03', 1);
  oturum('E1', 'RAF', 'OPEN', 'A-02,A-03');
  db.run("INSERT INTO count_product(session_id, product_id) VALUES('E1','104')");
  assert.ok(gonder('COUNT_SUBMIT', { sessionId: 'E1', no: 'SAY-E1', depot: 1, shelves: ['A-02'], lines: [{ shelf: 'A-02', productId: '104', system: 1, counted: 1 }] })[0].ok);
  let o = depo.sayimOzet('E1');
  assert.deepStrictEqual(o.urunler[0].sayilmayanRaflar, [{ shelf: 'A-03', qty: 1 }]);
  assert.strictEqual(o.toplam.eksikRaf, 1);
  assert.deepStrictEqual(o.urunDurum[0].raflar, [{ shelf: 'A-03', qty: 1 }]);
  const once = o.urunler[0].fark;
  assert.ok(gonder('COUNT_SUBMIT', { sessionId: 'E1', no: 'SAY-E1', depot: 1, shelves: ['A-03'], lines: [] })[0].ok);
  o = depo.sayimOzet('E1');
  assert.deepStrictEqual(o.urunler[0].sayilmayanRaflar, []);
  assert.strictEqual(o.toplam.eksikRaf, 0);
  assert.strictEqual(o.urunler[0].hedef, 1);
  assert.ok(o.urunler[0].fark <= once);
});

// İsmail 2026-12-31: "gönderdiğim ürünleri raf adresi sırası yapsa hızlı hızlı okuturlar". Sıfır sayılan raf stokta görünmez; terminal
// sırayı ancak sunucunun verdiği raflarla kurabilir.
test('terminale ürünün sayılacağı raflar gider: sıfır sayılmış raf dahil; rafsız sayımda gitmez', () => {
  oturum('P1');
  koy('103', 'A-03', 2);
  assert.ok(gonder('COUNT_SUBMIT', { sessionId: 'P1', no: 'SAY-P1', depot: 1, shelves: ['A-03'], lines: [{ shelf: 'A-03', productId: '103', system: 2, counted: 0 }] })[0].ok);
  assert.strictEqual(db.all("SELECT 1 FROM location WHERE product_id='103' AND shelf='A-03' AND qty>0").length, 0);
  const r = depo.yenidenSayimAc('P1', { urunler: ['103'] });
  const bul = (id) => JSON.parse(depo.master().json).counts.find((c) => c.id === id);
  assert.deepStrictEqual(bul(r.id).productShelves, { 103: 'A-03' });
  const rs = depo.yenidenSayimAc('R1', { urunler: ['101'] });
  assert.deepStrictEqual([bul(rs.id).products, bul(rs.id).productShelves], [['101'], undefined]);
});

test('yeniden sayımda hiç okutulmayan ürün bir daha verilince önceki sayımın rafları korunur', () => {
  const y1 = depo.yenidenSayimAc('P1', { urunler: ['103'] });
  const y2 = depo.yenidenSayimAc(y1.id, { urunler: ['103'] });
  assert.deepStrictEqual([y2.raf, y2.rafsiz], [1, null]);
  assert.strictEqual(db.get('SELECT shelves FROM count_product WHERE session_id=?', y2.id).shelves, 'A-03');
});

// İsmail 2026-12-31: "142 sayıma gönder diyeceğim, 85 tane attı". SAY-0062, rafları yazmayan 3.6.x ile açılmıştı; ilk sayımda 0 sayılan
// ürünün rafında stok görünmüyor, SAY-0062'de de okutulmadığı için satırı yok. Rafı asıl sayımda duruyor.
test('raf listesi olmayan yeniden sayımın kalanları: raf daha eski kaynak sayımdan bulunur, ürün eksilmez', () => {
  const y1 = depo.yenidenSayimAc('P1', { urunler: ['103'] });
  db.run("UPDATE count_product SET shelves='' WHERE session_id=?", y1.id);
  db.run("UPDATE count_session SET status='CLOSED' WHERE id=?", y1.id);
  assert.strictEqual(depo.sayimOzet(y1.id).urunDurum[0].yeniden, undefined);
  const y2 = depo.yenidenSayimAc(y1.id, { urunler: ['103'] });
  assert.deepStrictEqual([y2.urun, y2.raf, y2.rafsiz], [1, 1, null]);
  assert.strictEqual(db.get('SELECT shelves FROM count_product WHERE session_id=?', y2.id).shelves, 'A-03');
  // Artık açık bir sayımda: "Sayılmayanları yeniden say" onu ikinci kez vermez.
  assert.strictEqual(depo.sayimOzet(y1.id).urunDurum[0].yeniden, y2.no);
});

test('stoku, hareketi, rafı olmayan ürün açık ürün bazlı sayımdaysa terminale gider; sayım kapanınca gitmez', () => {
  depo._goruntuKur({ surum: 2, at: Date.now(), depolar: [{ ind: 1, ad: 'MERKEZ' }], products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '105', code: 'YOK-1', name: 'Stoksuz', unit: 'Adet' },
    { id: '106', code: 'YOK-2', name: 'Stoksuz pasif', unit: 'Adet', pasif: true },
  ], stock: { 1: { 101: 10 } }, moved: [], barcodes: {}, receipts: [] });
  const giden = () => { depo.degisti(); return JSON.parse(depo.master().json).products.map((p) => p.id); };
  const parcada = () => { depo.degisti(); return [...depo._masterParcalari(3).entries()].filter(([k]) => /^b\d/.test(k)).flatMap(([, x]) => JSON.parse(x.json).products.map((p) => p.id)); };
  assert.ok(!giden().includes('105') && !parcada().includes('105'));
  const r = depo.urunSayimiAc(1, { urunler: ['105', '106'], rafsiz: true });
  assert.ok(giden().includes('105') && giden().includes('106'));
  assert.ok(parcada().includes('105') && parcada().includes('106'));
  db.run("UPDATE count_session SET status='CLOSED' WHERE id=?", r.id);
  assert.ok(!giden().includes('105') && !parcada().includes('105'));
});

test('yapıştırılan kodlar: rafı olmayanın kimliği de döner', () => {
  const u = depo.urunRaflari(1, 'YF-1042\nYOK-1\nYOK-1\nOLMAYAN');
  assert.deepStrictEqual([u.rafsiz, u.rafsizUrun, u.bulunamayan], [['YOK-1'], ['105'], ['OLMAYAN']]);
});

// İsmail 2027-01-02: "ürünün 2 raf adresi var; 1. rafa gitti baktı yok, 2. rafa gidecek göstermiyor".
const adres = (d, pid, raf, kaynak) => db.run('INSERT INTO product_home(depo, product_id, shelf, source, updated_at) VALUES(?,?,?,?,?)', d, pid, raf, kaynak, Date.now());
const raflari = (sid, pid) => db.get('SELECT shelves FROM count_product WHERE session_id=? AND product_id=?', sid, pid).shelves.split(',').sort();

test('ikinci raf adresi stoksuz olsa da sayıma girer; başka deponun bölgesindeki liste kopyası girmez', () => {
  depo._goruntuKur({ surum: 2, at: Date.now(), depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 2, ad: 'TOYBELEN' }], products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '201', code: 'IKI-1', name: 'İki adresli', unit: 'Adet' },
  ], stock: { 1: { 201: 3 } }, moved: [], barcodes: {}, receipts: [] });
  for (const r of ['A-07', 'A-08', 'A-09', 'TK2-X-7']) depo.rafEkle(1, r);
  depo.rafEkle(2, 'TK2-X-7');
  db.tx(() => depo.miktarAyarla(2, '101', 'TK2-X-7', 2, { kind: 'ADJUST', ts: T }));
  koy('201', 'A-07', 3);
  adres(1, '201', 'A-08', 'IMPORT');
  adres(1, '201', 'A-09', 'ADMIN');
  adres(1, '201', 'TK2-X-7', 'IMPORT');
  oturum('Z1');
  assert.ok(gonder('COUNT_SUBMIT', { sessionId: 'Z1', no: 'SAY-Z1', depot: 1, shelves: ['A-07'], lines: [{ shelf: 'A-07', productId: '201', system: 3, counted: 2 }] })[0].ok);
  const r = depo.yenidenSayimAc('Z1', { urunler: ['201'] });
  assert.deepStrictEqual(raflari(r.id, '201'), ['A-07', 'A-08', 'A-09']);
  assert.strictEqual(db.get('SELECT scope FROM count_session WHERE id=?', r.id).scope, 'A-07,A-08,A-09', 'ikinci raf okutulunca "bu sayımda değil" denmez');
  const e = depo.urunSayimiAc(1, { urunler: ['201'] });
  assert.deepStrictEqual(raflari(e.id, '201'), ['A-07', 'A-08', 'A-09']);
});

test('bakılan rafta ürün yoksa 0 sayılmış yazılır, liste adresi silinmez; bakılmayan rafı eksik görünür', () => {
  const r = depo.yenidenSayimAc('Z1', { urunler: ['201'] });
  const say = (raf, lines = []) => {
    const t = Date.now();
    const [c] = gonder('COUNT_SUBMIT', { sessionId: r.id, no: r.no, depot: 1, shelves: [raf], lines, shelfTimes: [{ shelf: raf, start: t - 1000, end: t }] });
    assert.ok(c.ok, c.error);
    return depo.sayimOzet(r.id);
  };
  let o = say('A-08');
  assert.deepStrictEqual([o.urunDurum[0].sayildi, o.urunDurum[0].raflar.map((x) => x.shelf)], [true, ['A-07', 'A-09']]);
  assert.strictEqual(db.get("SELECT counted FROM count_line WHERE session_id=? AND shelf='A-08' AND product_id='201'", r.id).counted, 0);
  assert.ok(db.get("SELECT 1 FROM product_home WHERE depo=1 AND product_id='201' AND shelf='A-08'"), 'liste adresi durur');
  say('A-07');
  o = say('A-09', [{ shelf: 'A-09', productId: '201', system: 0, counted: 3 }]);
  assert.deepStrictEqual([o.urunDurum[0].kalanRaf, o.urunler[0].sayilan, o.urunler[0].sayilmayanRaflar], [0, 3, []]);
});

test('zaman göndermeyen terminal: rafa sonradan konan mal aranan ürün diye sıfırlanmaz', () => {
  const r = depo.yenidenSayimAc('Z1', { urunler: ['201'] });
  koy('201', 'A-08', 5);
  db.run("UPDATE location SET updated_at=? WHERE depo=1 AND product_id='201' AND shelf='A-08'", Date.now() + 60000);
  assert.ok(gonder('COUNT_SUBMIT', { sessionId: r.id, no: r.no, depot: 1, shelves: ['A-08'], lines: [] })[0].ok);
  assert.strictEqual(db.get("SELECT qty FROM location WHERE depo=1 AND product_id='201' AND shelf='A-08'").qty, 5);
});

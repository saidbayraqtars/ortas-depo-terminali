// Ortaş İsmail ve Said, 2027-01-02: tek sayım ekranında fark Vega'ya göre olmalı (sayılan 8, Vega 8 iken sayılmayan raftaki 8 kayıt
// yüzünden fark +8 çıkıyordu) ve yıl devri satış gibi düşülmemeli (sayılan 6, Vega 7, fark −4 yazıyordu).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-vegafarki-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const donem = require('../server/donem');
const vega = require('../server/vega');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const T = Date.now() - 3600 * 1000;
const URUN = ['101', '102', '103', '104'];
const stok = { 101: 8, 102: 4, 103: 7, 104: 5 };
let ind = 500;
let hareket = [];
vega.sayimHareketleri = async () => hareket;
const goruntu = () => depo._goruntuKur({
  surum: 2, at: Date.now(), filigran: (ind += 10), filigranAt: Date.now() + 1, depolar: [{ ind: 1, ad: 'MERKEZ' }],
  products: URUN.map((id) => ({ id, code: `K-${id}`, name: `Ürün ${id}`, unit: 'Adet' })), stock: { 1: { ...stok } }, moved: [], barcodes: {}, receipts: [],
});
goruntu();
db.run('INSERT INTO vega_filigran(at, ind) VALUES(?, 500)', T - 60000);
for (const r of ['A-1', 'A-2', 'B-1', 'B-2', 'C-1', 'D-1', 'D-2']) depo.rafEkle(1, r);
const koy = (pid, raf, q) => db.tx(() => depo.miktarAyarla(1, pid, raf, q, { kind: 'ADJUST', ts: T - 600000 }));
const oturum = (id, durum = 'OPEN') => db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,'x',1,'RAF',?,'ADMIN',?,1)", id, `SAY-${id}`, durum, T - 600000);
let n = 0;
const say = (sid, raf, satirlar, at = T) => assert.ok(depo.islemler('TRM-01', 'ali', [{ id: `v${++n}`, type: 'COUNT_SUBMIT', createdAt: at + 20000, payload: {
  user: 'ali', device: 'TRM-01', sessionId: sid, no: `SAY-${sid}`, depot: 1, shelves: [raf], shelfTimes: [{ shelf: raf, start: at, end: at + 10000 }],
  lines: satirlar.map(([productId, counted]) => ({ shelf: raf, productId, system: 0, counted, at: at + 10000 })),
} }], { sentAt: Date.now() })[0].ok);
const u = (sid, pid) => depo.sayimOzet(sid).urunler.find((x) => x.productId === pid);

test('sayılan = Vega ise fark 0: sayılmayan raftaki kayıt eklenmez, satır kesin değil kalır', async () => {
  koy('101', 'A-1', 8); koy('101', 'A-2', 8);
  oturum('S1');
  say('S1', 'A-1', [['101', 8]]);
  assert.deepStrictEqual([u('S1', '101').fark, u('S1', '101').hedef, u('S1', '101').sayilmayanRaflar], [0, 8, [{ shelf: 'A-2', qty: 8 }]]);
  goruntu();
  await depo.sayimDondur();
  assert.deepStrictEqual([u('S1', '101').donmus, u('S1', '101').fark, u('S1', '101').farkHam], [true, 0, 8]);
});

test('sayılmayan raf sonradan başka sayımda 0 sayılınca dondurulmuş fark değişmez; eski sürümün kaydında da', () => {
  oturum('S2');
  say('S2', 'A-2', [['101', 0]], T + 600000);
  assert.strictEqual(depo.miktar(1, '101', 'A-2'), 0);
  assert.strictEqual(u('S1', '101').fark, 0);
  db.run("UPDATE count_urun SET detay=json_remove(detay, '$.sayilmayan') WHERE session_id='S1'");
  assert.strictEqual(u('S1', '101').fark, 0);
});

test('sayımdan sonra rafa kaldırılan mal eksik sayılmaz', async () => {
  koy('102', 'B-1', 3);
  oturum('S3');
  say('S3', 'B-1', [['102', 3]]);
  db.tx(() => depo.miktarAyarla(1, '102', 'B-2', 1, { kind: 'PUTAWAY', ts: T + 60000 }));
  assert.strictEqual(u('S3', '102').fark, 0);
  goruntu();
  await depo.sayimDondur();
  assert.strictEqual(u('S3', '102').fark, 0);
});

test('seçim verilmeden onaylanınca kesin olmayan fark yazılmaz; onaylanan fark raf değişince değişmez', async () => {
  koy('104', 'D-1', 2); koy('104', 'D-2', 3);
  oturum('S4');
  say('S4', 'D-1', [['104', 2]]);
  goruntu();
  await depo.sayimDondur();
  assert.strictEqual(u('S4', '104').fark, -3);
  const eski = vega.sayimYaz;
  let yazilan = null;
  vega.sayimYaz = async (c, k) => { yazilan = k; return { docs: [], lines: [] }; };
  try {
    await depo.sayimOnayla('S4', { vegaYaz: true });
  } finally {
    vega.sayimYaz = eski;
  }
  assert.strictEqual(yazilan, null);
  koy('104', 'D-2', 9);
  assert.strictEqual(u('S4', '104').fark, -3);
});

test('düşülen Vega hareketinin belge türü görünür; devir düzeltmesi 2027 farklarını bir kez yeniden hesaplatır', async () => {
  koy('103', 'C-1', 6);
  oturum('S5');
  say('S5', 'C-1', [['103', 6]]);
  hareket = [{ stokno: '103', ind: 505, tip: 33, miktar: -3 }];
  goruntu();
  await depo.sayimDondur();
  assert.deepStrictEqual([u('S5', '103').fark, u('S5', '103').duzeltmeNedeni], [-4, [{ ad: 'Stok çıkış fişi', miktar: -3 }]]);
  // Yeni sürüm aynı satırın devir olduğunu bilir, hareket olarak dönmez.
  hareket = [];
  const t27 = new Date(2027, 0, 2).getTime();
  db.run("UPDATE count_urun SET dondu_at=? WHERE session_id='S5'", t27);
  assert.strictEqual(depo.devirFarklariniTazele(), 1);
  assert.strictEqual(depo.devirFarklariniTazele(), 0);
  await new Promise((r) => setTimeout(r, 5));
  goruntu();
  await depo.sayimDondur();
  assert.deepStrictEqual([u('S5', '103').fark, u('S5', '103').duzeltmeNedeni], [-1, []]);
});

test('eski yılın kaydı yalnız devredilen stok onu içeriyorsa sayılır', () => {
  const s = (o) => ({ eski: 0, acilis: 0, acilisAdet: 0, ocak1: 0, ...o });
  const f = donem.eskiHareketSayilir;
  assert.strictEqual(f([s({ eski: 7, acilis: 7, acilisAdet: 1 })], true), true, 'satış devirden önce: devir onu içeriyor');
  assert.strictEqual(f([s({ eski: 4, acilis: 7, acilisAdet: 1 })], true), false, 'eski yıla devirden sonra girilen −3 bugünkü stokta yok');
  assert.strictEqual(f([s({ eski: 4 })], true), true, 'devri gelmemiş: eski bakiye okunuyor');
  assert.strictEqual(f([s({ eski: 4 })], false), false, 'devir tamam, ürün devredilmemiş');
  assert.strictEqual(f([s({ eski: 0 })], false), true, 'yıl bitmeden tükenmiş');
  assert.strictEqual(f([s({ eski: 4, ocak1: 4 })], true), true, '1 Ocak tarihli devir');
  assert.strictEqual(f([s({ eski: 5, acilis: 7, acilisAdet: 1 }), s({ eski: 2, acilisAdet: 1 })], true), true, 'bekleme deposu devirde ana depoya alınmış');
  assert.strictEqual(donem.ocak1Acilis(s({ eski: 4, ocak1: 2 })), false, '1 Ocak tarihli gerçek giriş');
});

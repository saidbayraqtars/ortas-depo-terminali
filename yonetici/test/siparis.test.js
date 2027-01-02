// v3 sipariş hazırlama (siparis.js): kaynaktan eşitleme, terminal görünümü, ORDER_PICK, eksik kararı, geri alma, kaynakta
// kapanma. Vega'sız: kaynağın döndürdüğü biçim (vega.js siparisGrupla) elle verilir; SQL'in kendisi vega-siparis.test.js'te.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-siparis-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const siparis = require('../server/siparis');

config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 }, siparis: { aktif: true, secimli: false } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

depo._goruntuKur({
  surum: 2,
  at: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
  products: [
    { id: '301', code: 'FLT-2210', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '302', code: 'FLT-3318', name: 'Hava filtresi', unit: 'Adet' },
    { id: '303', code: 'SLC-0160', name: 'Silecek lastiği', unit: 'Adet' },
  ],
  stock: { 1: { 301: 20, 302: 10, 303: 5 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
depo.rafEkle(1, 'B-03-01');
depo.rafEkle(1, 'B-04-02');
depo.rafEkle(1, 'C-01-04');
db.run("INSERT INTO location(depo, product_id, shelf, qty, updated_at) VALUES(1, '301', 'B-03-01', 8, 0)");
db.run("INSERT INTO location(depo, product_id, shelf, qty, updated_at) VALUES(1, '302', 'B-04-02', 5, 0)");
db.run("INSERT INTO location(depo, product_id, shelf, qty, updated_at) VALUES(1, '303', 'C-01-04', 3, 0)");

const FD = 'F0101D0020';
const kaynakSiparis = (ind, satirlar, ek = {}) => ({
  ref: `${FD}:${ind}:${ek.depo || 1}`,
  firmaDonem: FD,
  ind,
  no: `BYS-26-${String(ind).padStart(6, '0')}`,
  tarih: Date.now() - 3600000,
  cari: 'Doğan Fren Sistemleri',
  cariNo: '77',
  depo: 1,
  aciklama: '',
  kismi: false,
  satirlar: satirlar.map(([ref, stokno, kalan, istenen = kalan]) => ({ ref: String(ref), stokno, ad: `Ürün ${stokno}`, kod: `K-${stokno}`, istenen, giden: istenen - kalan, kalan, birim: 'ADET' })),
  ...ek,
});

let n = 0;
const op = (payload) => ({ id: `sip-op-${++n}`, type: 'ORDER_PICK', createdAt: Date.now(), payload: { user: 'furkan', device: 'TRM-01', ...payload } });
const yerel = (ind) => db.get('SELECT * FROM siparis WHERE kaynak_ref=?', `${FD}:${ind}:1`);
const terminalSiparis = (id) => JSON.parse(depo.master().json).orders?.list?.find((o) => o.id === id);

test('eşitleme: yeni sipariş ve satırları yazılır, terminale ana veri başlığında gider', () => {
  const r = siparis.esitle([kaynakSiparis(1291, [[11, '301', 8], [12, '302', 5], [13, '303', 10]])]);
  assert.deepStrictEqual(r, { yeni: 1, guncel: 0, kapanan: 0 });
  const s = yerel(1291);
  assert.strictEqual(s.durum, 'bekliyor');
  depo.degisti();
  const t = terminalSiparis(s.id);
  assert.strictEqual(t.no, 'BYS-26-001291');
  assert.strictEqual(t.customer, 'Doğan Fren Sistemleri');
  assert.deepStrictEqual(t.lines.map((l) => [l.productId, l.qty, l.picked]), [['301', 8, 0], ['302', 5, 0], ['303', 10, 0]]);
});

test('ORDER_PICK: toplanan raftan düşer, sipariş hazırlanıyor olur; fazlası reddedilir', () => {
  const s = yerel(1291);
  const r = depo.islemler('TRM-01', 'furkan', [op({ orderId: s.id, picks: [{ line: 1, productId: '301', shelf: 'B-03-01', qty: 4 }] })]);
  assert.deepStrictEqual(r, [{ id: `sip-op-${n}`, ok: true }]);
  assert.strictEqual(depo.miktar(1, '301', 'B-03-01'), 4);
  assert.strictEqual(yerel(1291).durum, 'hazirlaniyor');
  assert.strictEqual(yerel(1291).hazirlayan, 'furkan');
  assert.strictEqual(db.get("SELECT kind FROM movement WHERE product_id='301' ORDER BY id DESC LIMIT 1").kind, 'SIPARIS');
  const fazla = depo.islemler('TRM-01', 'furkan', [op({ orderId: s.id, picks: [{ line: 1, productId: '301', shelf: 'B-03-01', qty: 5 }] })]);
  assert.strictEqual(fazla[0].ok, false);
  assert.match(fazla[0].error, /toplanamaz/);
  assert.strictEqual(depo.miktar(1, '301', 'B-03-01'), 4, 'reddedilen işlem stoğa dokunmaz');
  const yanlis = depo.islemler('TRM-01', 'furkan', [op({ orderId: s.id, picks: [{ line: 1, productId: '302', shelf: 'B-04-02', qty: 1 }] })]);
  assert.strictEqual(yanlis[0].ok, false);
});

test('Bitir: kalanı eksikle kapat → hazır; Rafta bulamadım rafı sayıma işaretler; terminal listesinden düşer', () => {
  const s = yerel(1291);
  const r = depo.islemler('TRM-01', 'furkan', [op({
    orderId: s.id,
    picks: [{ line: 1, productId: '301', shelf: 'B-03-01', qty: 4 }, { line: 2, productId: '302', shelf: 'B-04-02', qty: 5 }, { line: 3, productId: '303', shelf: 'C-01-04', qty: 3 }],
    decisions: [{ line: 3, decision: 'kapat' }],
    notFound: [{ line: 3, productId: '303', shelf: 'C-01-04' }],
  })]);
  assert.strictEqual(r[0].ok, true, r[0].error);
  const x = yerel(1291);
  assert.strictEqual(x.durum, 'hazir');
  assert.ok(x.hazir_at);
  assert.strictEqual(siparis.rafUyarilari(1).length, 1);
  assert.strictEqual(siparis.rafUyarilari(1)[0].raf, 'C-01-04');
  depo.degisti();
  assert.strictEqual(terminalSiparis(s.id), undefined, 'hazır sipariş terminale gitmez');
  const d = siparis.detay(s.id);
  assert.deepStrictEqual(d.satirlar.map((l) => [l.toplanan, l.eksikKarar]), [[8, ''], [5, ''], [3, 'kapat']]);
  assert.strictEqual(d.eksik, 1);
});

test('yönetici: yeniden aç → hazırlanıyor; toplama geri al → mal rafa döner', () => {
  const s = yerel(1291);
  siparis.yenidenAc(s.id);
  assert.strictEqual(yerel(1291).durum, 'hazirlaniyor');
  const t = db.get("SELECT id FROM siparis_toplama WHERE siparis_id=? AND sira=2", s.id);
  siparis.toplamaGeriAl(t.id);
  assert.strictEqual(depo.miktar(1, '302', 'B-04-02'), 5);
  assert.strictEqual(siparis.detay(s.id).satirlar[1].toplanan, 0);
  assert.throws(() => siparis.toplamaGeriAl(t.id), /zaten/);
});

test('Beklet: kalan satırlar bekletilir, sipariş açık kalır ve terminalde görünür', () => {
  const s = yerel(1291);
  siparis.eksikKarar(s.id, 'beklet');
  assert.strictEqual(yerel(1291).durum, 'hazirlaniyor');
  depo.degisti();
  assert.ok(terminalSiparis(s.id));
});

test('kaynakta değişen kalan güncellenir; kaynakta kapanan: toplanmışsa işaretlenir, toplanmamışsa iptal', () => {
  siparis.esitle([
    kaynakSiparis(1291, [[11, '301', 8], [12, '302', 5], [13, '303', 10]]),
    kaynakSiparis(1295, [[21, '303', 2]]),
  ]);
  // 1295'in satırı Vega'da kısmen sevk edildi: kalan 2 → 1.
  siparis.esitle([kaynakSiparis(1291, [[11, '301', 8], [12, '302', 5], [13, '303', 10]]), kaynakSiparis(1295, [[21, '303', 1, 2]])]);
  assert.strictEqual(siparis.detay(yerel(1295).id).satirlar[0].kalan, 1);
  // İkisi de listeden çıktı (Vega'da faturalandı).
  const r = siparis.esitle([]);
  assert.strictEqual(r.kapanan, 2);
  assert.strictEqual(yerel(1295).durum, 'iptal');
  assert.ok(yerel(1291).kaynak_kapandi_at, 'toplanmış mal olan sipariş silinmez, işaretlenir');
  assert.notStrictEqual(yerel(1291).durum, 'iptal');
  depo.degisti();
  assert.strictEqual(terminalSiparis(yerel(1291).id), undefined);
  // Yeniden görünürse işaret kalkar, iptal geri açılır.
  siparis.esitle([kaynakSiparis(1295, [[21, '303', 1, 2]])]);
  assert.strictEqual(yerel(1295).durum, 'bekliyor');
});

test('işlendi/iptal siparişe toplama reddedilir; yetkisiz kullanıcı reddedilir', () => {
  const s = yerel(1295);
  db.run("UPDATE siparis SET durum='iptal' WHERE id=?", s.id);
  const r = depo.islemler('TRM-01', 'furkan', [op({ orderId: s.id, picks: [{ line: 1, productId: '303', shelf: 'C-01-04', qty: 1 }] })]);
  assert.strictEqual(r[0].ok, false);
  db.run("UPDATE siparis SET durum='bekliyor' WHERE id=?", s.id);
  db.run("INSERT INTO app_user(username, name, salt, pin_hash, role, perms, active, created_at) VALUES('ayse','Ayşe','x','y','custom','putaway',1,0)");
  const y = depo.islemler('TRM-01', 'ayse', [{ ...op({ orderId: s.id, picks: [{ line: 1, productId: '303', shelf: 'C-01-04', qty: 1 }] }), payload: { user: 'ayse', device: 'TRM-01', orderId: s.id, picks: [{ line: 1, productId: '303', shelf: 'C-01-04', qty: 1 }] } }]);
  assert.strictEqual(y[0].ok, false);
  assert.strictEqual(y[0].code, 'YETKI');
});

test('yönetici listesi durum sayılarını verir', () => {
  const l = siparis.liste();
  assert.ok(l.siparisler.length >= 2);
  assert.strictEqual(typeof l.sayilar.bekliyor, 'number');
  assert.ok(siparis.liste({ durum: 'bekliyor' }).siparisler.every((x) => x.durum === 'bekliyor'));
});

test('terminal sipariş kilidi (SIP-<id>, tür SIPARIS) yönetici ayrıntısında görünür', () => {
  const kilit = require('../server/kilit');
  const s = yerel(1295);
  const a = kilit.al({ belgeId: `SIP-${s.id}`, tur: 'SIPARIS', belgeNo: s.no, user: 'furkan', device: 'TRM-07' });
  assert.ok(a.ok);
  assert.strictEqual(kilit.liste().find((k) => k.id === `SIP-${s.id}`).tur, 'SIPARIS');
  assert.strictEqual(siparis.detay(s.id).kilit.device, 'TRM-07');
  const b = kilit.al({ belgeId: `SIP-${s.id}`, tur: 'SIPARIS', belgeNo: s.no, user: 'ayse', device: 'TRM-08' });
  assert.strictEqual(b.ok, false);
});

// 2026-12-18 gözden geçirme: toplanıp Vega'da henüz sevk edilmemiş mal ("sevk bekleyen") raftan düştü ama Vega stokunda duruyor.
// Sayım onu eksik sanıp Vega'dan çıkarmamalı (fatura kesilince ikinci kez düşerdi), Rafa Kaldır onu belgesiz stok saymamalı.
test('sevk bekleyen: sayımda sahte eksik çıkmaz, terminale gider, Vega sevk edince düşer, sevk edilen geri alınamaz', () => {
  db.run("UPDATE siparis_satir SET toplanan=0 WHERE product_id='303'");
  db.run("DELETE FROM location WHERE product_id='303'");
  db.run("INSERT INTO location(depo, product_id, shelf, qty, updated_at) VALUES(1, '303', 'C-01-04', 5, 0)");
  siparis.esitle([kaynakSiparis(1400, [[21, '303', 3]])]);
  const s = yerel(1400);
  const r = depo.islemler('TRM-01', 'furkan', [op({ orderId: s.id, picks: [{ line: 1, productId: '303', shelf: 'C-01-04', qty: 2 }] })]);
  assert.strictEqual(r[0].ok, true);
  assert.strictEqual(depo.miktar(1, '303', 'C-01-04'), 3);
  assert.strictEqual(siparis.sevkBekleyen(1).get('303'), 2);
  depo.degisti();
  assert.strictEqual(JSON.parse(depo.master().json).orders.awaiting['1']['303'], 2, 'terminal Rafa Kaldır sınırından düşer');

  // Sayım: rafta 3 sayıldı, Vega 5; 2'si sevk bekliyor → fark 0 (eskiden −2 çıkardı).
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, note, created_at, depo) VALUES('SV1','S-SV1','x',0,'RAF','OPEN','ADMIN','',?,1)", Date.now());
  depo.islemler('TRM-01', 'ali', [{ id: 'sv-count', type: 'COUNT_SUBMIT', createdAt: Date.now(), payload: { sessionId: 'SV1', shelves: ['C-01-04'], lines: [{ shelf: 'C-01-04', productId: '303', counted: 3, system: 3 }] } }]);
  const u = depo.sayimOzet('SV1').urunler.find((x) => x.productId === '303');
  assert.strictEqual(u.sevkBekleyen, 2);
  assert.strictEqual(u.hedef, 5);
  assert.strictEqual(u.fark, 0);

  // Vega'da 2 sevk edildi (kalan 3 → 1): toplanan sevk bekleyenden düşer, kalan 1 yeniden toplanacak.
  const toplamaId = db.get('SELECT id FROM siparis_toplama WHERE siparis_id=? ORDER BY id DESC', s.id).id;
  siparis.esitle([kaynakSiparis(1400, [[21, '303', 1, 3]])]);
  const l = db.get('SELECT * FROM siparis_satir WHERE siparis_id=?', s.id);
  assert.strictEqual(l.kalan, 1);
  assert.strictEqual(l.toplanan, 0);
  assert.strictEqual(l.sevk_edilen, 2);
  assert.strictEqual(siparis.sevkBekleyen(1).get('303'), undefined);
  assert.strictEqual(yerel(1400).durum, 'bekliyor');
  assert.throws(() => siparis.toplamaGeriAl(toplamaId), /sevk edildi/);
  assert.strictEqual(depo.miktar(1, '303', 'C-01-04'), 3, 'sevk edilen mal rafa geri konmaz');
});

test('çalışan raporu sipariş toplamayı sayar; silinmiş kartlı satır yöneticide işaretlenir', () => {
  const calisan = require('../server/calisan');
  const rapor = calisan.ozetle(db.all("SELECT user, kind, product_id, delta, ts FROM movement WHERE kind='SIPARIS'"));
  const f = rapor.calisanlar.find((c) => c.user === 'furkan');
  assert.ok(f && f.turler.SIPARIS.satir > 0);
  siparis.esitle([kaynakSiparis(1401, [[31, '999', 1]])]);
  const d = siparis.detay(yerel(1401).id);
  assert.strictEqual(d.satirlar[0].kartYok, true);
});

test('seçimli çalışma: yalnız yöneticinin gönderdiği sipariş terminale gider, başlanmadıysa geri çekilir', () => {
  config.update({ siparis: { aktif: true, secimli: true } });
  siparis.esitle([kaynakSiparis(9001, [[901, '301', 1]]), kaynakSiparis(9002, [[902, '302', 1]])], { tamListe: false });
  const a = yerel(9001), b = yerel(9002);
  depo.degisti();
  assert.strictEqual(terminalSiparis(a.id), undefined, 'gönderilmeden gitmez');
  assert.strictEqual(siparis.detay(a.id).terminalde, false);

  assert.strictEqual(siparis.terminale(a.id, true).terminalde, true);
  assert.strictEqual(terminalSiparis(a.id).no, 'BYS-26-009001');
  assert.strictEqual(terminalSiparis(b.id), undefined, 'öteki sipariş yöneticide kalır');
  // Vega yeniden okununca gönderim kaybolmaz.
  siparis.esitle([kaynakSiparis(9001, [[901, '301', 1]])], { tamListe: false });
  depo.degisti();
  assert.ok(terminalSiparis(a.id));

  siparis.terminale(a.id, false);
  assert.strictEqual(terminalSiparis(a.id), undefined);

  siparis.terminale(a.id, true);
  depo.miktarEkle(1, '301', 'B-03-01', 5, { ts: Date.now(), kind: 'TEST', user: 't' });
  const r = depo.islemler('TRM-01', 'furkan', [op({ orderId: a.id, depot: 1, picks: [{ line: 1, productId: '301', shelf: 'B-03-01', qty: 1 }] })], { sentAt: Date.now() });
  assert.ok(JSON.stringify(r).includes('sip-op'));
  assert.strictEqual(yerel(9001).durum, 'hazir');
  assert.throws(() => siparis.terminale(a.id, false), /toplanmaya başlanmış/);
  assert.throws(() => siparis.terminale(a.id, true), /zaten hazırlanmış/);
  config.update({ siparis: { aktif: true, secimli: false } });
  depo.degisti();
  assert.ok(terminalSiparis(b.id), 'ayar kapalıyken hepsi kendiliğinden gider');
});

test('notunda TERMİNAL yazan sipariş kendiliğinden terminale gider; geri çekilirse yeniden gitmez', () => {
  config.update({ siparis: { aktif: true, secimli: true } });
  for (const n of ['TERMİNAL', 'terminal', 'Terminal', 'Acil - TERMINAL.', 'not\nterminal']) assert.ok(siparis.nottaVar(n, 'TERMİNAL'), n);
  for (const n of ['', null, 'Otobüs terminalinden alınacak', 'TERMINALINDE']) assert.ok(!siparis.nottaVar(n, 'TERMİNAL'), String(n));
  assert.ok(!siparis.nottaVar('TERMİNAL', ''), 'kelime boşsa kapalı');

  const ver = (not) => { siparis.esitle([kaynakSiparis(9101, [[911, '301', 1]], { not }), kaynakSiparis(9102, [[912, '302', 1]], { not: 'acil' })], { tamListe: false }); depo.degisti(); };
  ver('');
  const id = yerel(9101).id;
  assert.strictEqual(terminalSiparis(id), undefined);
  ver('terminal'); // not Vega'da sonradan yazıldı
  assert.ok(terminalSiparis(id));
  assert.strictEqual(terminalSiparis(yerel(9102).id), undefined);
  assert.strictEqual(siparis.detay(id).nottan, true);
  siparis.terminale(id, false);
  ver('terminal');
  assert.strictEqual(terminalSiparis(id), undefined, 'yöneticinin geri çektiği sipariş her okumada geri gelmez');

  config.update({ siparis: { aktif: true, secimli: true, notKelime: '' } });
  siparis.esitle([kaynakSiparis(9103, [[913, '303', 1]], { not: 'TERMİNAL' })], { tamListe: false });
  depo.degisti();
  assert.strictEqual(terminalSiparis(yerel(9103).id), undefined, 'kelime boş bırakılınca yalnız elle gönderilir');
});

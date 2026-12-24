// Personel bazlı sayım (Ortaş, 2026-12-24): sayım yalnız seçilen kullanıcıların terminalinde görünür, yalnız onlardan gönderim
// alınır; hepsi terminalden bitirince kapanır. Seçim yoksa sayım eskisi gibi herkese açıktır ve terminalden kapanmaz.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-personel-'));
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
  ],
  stock: { 1: { 101: 10, 102: 4 }, 2: { 101: 3 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
depo.rafEkle(1, 'A-01');
depo.rafEkle(1, 'A-02');
db.tx(() => depo.miktarAyarla(1, '101', 'A-01', 10, { kind: 'ADJUST', ts: Date.now() - 600000 }));

const kullanici = (ad, { perms = '*', depots = '*', active = 1 } = {}) =>
  db.run("INSERT INTO app_user(username, name, pin_hash, salt, active, created_at, perms, depots) VALUES(?,?,'x','x',?,?,?,?)", ad, ad.toUpperCase(), active, Date.now(), perms, depots);
kullanici('ali');
kullanici('veli');
kullanici('can');
kullanici('kapali', { active: 0 });
kullanici('sayamaz', { perms: 'putaway' });
kullanici('toybelen', { depots: '2' });

const ac = (id, kind, personel) => {
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo, scope) VALUES(?,?,'S',1,?,'OPEN','ADMIN',?,1,'')", id, `SAY-${id}`, kind, Date.now());
  depo.sayimPersonelYaz(id, depo.sayimPersonelDogrula(1, personel));
  depo.degisti();
};
let n = 0;
const islem = (user, type, payload) => {
  const at = Date.now();
  return depo.islemler(`TRM-${user}`, user, [{ id: `p-${++n}`, type, createdAt: at, payload: { user, device: `TRM-${user}`, depot: 1, ...payload } }], { sentAt: at })[0];
};
const rafli = (user, sid, raf, adet, finish) => islem(user, 'COUNT_SUBMIT', { sessionId: sid, shelves: [raf], lines: [{ shelf: raf, productId: '101', system: 0, counted: adet }], ...(finish ? { finish: true } : {}) });
const rafsiz = (user, sid, adet, finish) => islem(user, 'COUNT_SUBMIT', { sessionId: sid, shelfless: true, lines: [{ shelf: 'RAFSIZ', productId: '101', system: 0, counted: adet }], ...(finish ? { finish: true } : {}) });
const durum = (sid) => db.get('SELECT status, closed_at FROM count_session WHERE id=?', sid);
const ana = () => JSON.parse(depo.master().json);
const kisi = (sid) => ana().userCounts?.find((c) => c.id === sid)?.users;

test('seçim denetlenir: olmayan, kapalı, sayım izni ya da deposu olmayan kullanıcı', () => {
  assert.deepStrictEqual(depo.sayimPersonelDogrula(1, undefined), []);
  assert.deepStrictEqual(depo.sayimPersonelDogrula(1, [' ALI ', 'ali']), ['ali']);
  assert.throws(() => depo.sayimPersonelDogrula(1, ['yok']), /Kullanıcı yok ya da kapalı/);
  assert.throws(() => depo.sayimPersonelDogrula(1, ['kapali']), /Kullanıcı yok ya da kapalı/);
  assert.throws(() => depo.sayimPersonelDogrula(1, ['sayamaz']), /yetkisi yok/);
  assert.throws(() => depo.sayimPersonelDogrula(1, ['toybelen']), /deposunda işlem yapamaz/);
});

test('ana veri: verilen sayım eski alana girmez; seçimsiz sayım herkese gider', () => {
  assert.strictEqual(ana().userCounts, undefined, 'personel sayımı yokken alan gönderilmez');
  ac('P1', 'RAF', ['ali', 'veli']);
  ac('H1', 'RAF', []);
  assert.deepStrictEqual(ana().counts.map((c) => c.id), ['H1'], 'eski terminal verilen sayımı görmez');
  assert.deepStrictEqual(kisi('P1'), ['ali', 'veli']);
  const bas = JSON.parse(depo._masterParcalari(2).get('head').json);
  assert.deepStrictEqual(bas.userCounts.map((c) => c.id), ['P1'], 'parçalı eşitlemede de gider');
});

test('verilmeyen kişi gönderemez; hepsi bitirince sayım kapanır', () => {
  const r = rafli('can', 'P1', 'A-01', 1, true);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /yalnız şu kişilere verildi: ALI, VELI/);
  assert.strictEqual(depo.miktar(1, '101', 'A-01'), 10, 'raf değişmedi');

  assert.ok(rafli('ali', 'P1', 'A-01', 8, true).ok);
  assert.strictEqual(durum('P1').status, 'OPEN', 'Veli bekleniyor');
  assert.deepStrictEqual(kisi('P1'), ['veli']);
  assert.ok(rafli('veli', 'P1', 'A-02', 2, true).ok);
  assert.strictEqual(durum('P1').status, 'CLOSED');
  assert.ok(durum('P1').closed_at > 0);
  assert.strictEqual(kisi('P1'), undefined);
  assert.strictEqual(depo.sayimOzet('P1').urunler.find((u) => u.productId === '101').sayilan, 10, 'iki kişinin rafları toplandı');
  assert.ok(depo.sayimOzet('P1').oturum.personel.every((p) => p.bittiAt));
});

test('herkese açık sayım terminalden kapanmaz', () => {
  assert.ok(rafli('can', 'H1', 'A-01', 8, true).ok);
  assert.strictEqual(durum('H1').status, 'OPEN');
});

test('rafsız: bitirmeden gönderim açık bırakır; saymadan bitirme kapatır; başkası bitiremez', () => {
  ac('Z1', 'RAFSIZ', ['ali', 'veli']);
  assert.ok(rafsiz('ali', 'Z1', 3, false).ok);
  assert.deepStrictEqual(kisi('Z1'), ['ali', 'veli']);
  assert.ok(rafsiz('ali', 'Z1', 5, true).ok);
  assert.deepStrictEqual(kisi('Z1'), ['veli']);
  assert.strictEqual(islem('can', 'COUNT_FINISH', { sessionId: 'Z1' }).ok, false);
  assert.strictEqual(durum('Z1').status, 'OPEN');
  assert.ok(islem('veli', 'COUNT_FINISH', { sessionId: 'Z1' }).ok);
  assert.strictEqual(durum('Z1').status, 'CLOSED');
  assert.strictEqual(depo.sayimOzet('Z1').urunler.find((u) => u.productId === '101').sayilan, 5);
});

test('kapatılan kullanıcı beklenmez; yeniden açılınca herkes yeniden bitirir', () => {
  ac('K1', 'RAF', ['ali', 'veli']);
  db.run("UPDATE app_user SET active=0 WHERE username='veli'");
  depo.degisti();
  assert.deepStrictEqual(kisi('K1'), ['ali']);
  assert.ok(rafli('ali', 'K1', 'A-01', 8, true).ok);
  assert.strictEqual(durum('K1').status, 'CLOSED');
  db.run("UPDATE app_user SET active=1 WHERE username='veli'");
  db.run("UPDATE count_session SET status='OPEN', closed_at=NULL WHERE id='K1'");
  depo.sayimPersonelSifirla('K1');
  depo.degisti();
  assert.deepStrictEqual(kisi('K1'), ['ali', 'veli']);
});

test('iptal edilen sayım bitirme işlemiyle açılıp kapanmaz', () => {
  ac('I1', 'RAF', ['ali']);
  db.run("UPDATE count_session SET status='CANCELLED' WHERE id='I1'");
  assert.ok(islem('ali', 'COUNT_FINISH', { sessionId: 'I1' }).ok);
  assert.strictEqual(durum('I1').status, 'CANCELLED');
});

test('ürün iş emri ve yeniden sayım da kişiye verilir', () => {
  const r = depo.urunSayimiAc(1, { urunler: ['101'], personel: ['ali'] });
  assert.deepStrictEqual(kisi(r.id), ['ali']);
  const y = depo.yenidenSayimAc('P1', { urunler: ['101'], personel: ['veli'] });
  assert.deepStrictEqual(kisi(y.id), ['veli']);
  assert.throws(() => depo.urunSayimiAc(1, { urunler: ['101'], personel: ['yok'] }), /Kullanıcı yok/);
});

// Sayım dönemi ve canlı sayım (Ortaş, 2027-01-02): eski sayımlar Vega'ya yazılmadan Onaylandı'ya taşınır, yeni dönem sıfırdan başlar;
// sayım sürerken satılan ürün sahte fark üretmez. Ölçüt Vega stoğudur, raf kaydı değil.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-donem-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const vega = require('../server/vega');
const birlestir = require('../server/sayimbirlestir');
const donem = require('../server/sayimdonem');
const { karar } = require('../server/canlifark');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });
depo.vegaYenile = async () => {};

const SAAT = 3600 * 1000;
const PID = Array.from({ length: 60 }, (_, i) => String(201 + i));
const stok = {};
let ind = 500;
let hareketler = [];
const hareket = (pid, miktar, tip = 21) => { hareketler.push({ stokno: pid, ind: ++ind, tip, miktar }); stok[pid] = (stok[pid] || 0) + miktar; };
const filigran = (at) => db.run('INSERT OR REPLACE INTO vega_filigran(at, ind) VALUES(?,?)', at, ind);
vega.sayimHareketleri = async (cfg, { stoknolar, altInd, ustInd }) => hareketler.filter((h) => stoknolar.map(String).includes(h.stokno) && h.ind > altInd && h.ind <= ustInd);
let yazim = 0;
vega.sayimYaz = async () => { yazim++; return { docs: [], lines: [] }; };
const oku = async () => {
  await new Promise((r) => setTimeout(r, 3));
  const at = Date.now();
  depo._goruntuKur({
    surum: 2, at, filigran: ind, filigranAt: at, depolar: [{ ind: 1, ad: 'TOYBELEN' }],
    products: PID.map((id) => ({ id, code: `K-${id}`, name: `Ürün ${id}`, unit: 'Adet' })), stock: { 1: { ...stok } }, moved: [], barcodes: {}, receipts: [],
  });
  await depo.sayimDondur();
};
let sno = 0;
const oturum = ({ at = Date.now(), status = 'OPEN', source = 'ADMIN', kind = 'RAF', blind = 1 } = {}) => {
  const id = `S${++sno}`;
  db.run('INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,?,?,?,?,?,?,1)', id, `SAY-${sno}`, 'Raf sayımı', blind, kind, status, source, at);
  return id;
};
let n = 0;
const say = (sid, raf, satir, an, kim = 'ali') => {
  depo.rafEkle(1, raf);
  const r = depo.islemler(`T-${kim}`, kim, [{ id: `d-${++n}`, type: 'COUNT_SUBMIT', createdAt: an, payload: {
    user: kim, device: `T-${kim}`, sessionId: sid, no: sid, depot: 1, shelves: [raf], shelfTimes: [{ shelf: raf, start: an, end: an }],
    lines: satir.map(([p, q]) => ({ shelf: raf, productId: p, system: 0, counted: q, at: an })),
  } }], { sentAt: Date.now() });
  assert.ok(r[0].ok, r[0].error);
};
const rafta = (pid, raf, q) => { depo.rafEkle(1, raf); db.tx(() => depo.miktarAyarla(1, pid, raf, q, { kind: 'ADJUST', ts: Date.now() - 20 * SAAT })); };
const urun = async (ids, pid) => (await birlestir.hesapla(ids, { goster: true, tek: true })).urunler.find((u) => u.productId === pid);

test.before(oku);

test('karar: hareket farkı tam kapatıyorsa fark yok; kapatmıyorsa aralık; hareket yoksa fark kesin', () => {
  assert.deepStrictEqual(karar(3, { belirsiz: [-3] }), { fark: 0, ek: -3, aciklandi: true, aralik: null });
  assert.deepStrictEqual(karar(4, { belirsiz: [-5] }), { fark: -1, ek: -5, aciklandi: false, aralik: [-1, 4] });
  assert.deepStrictEqual(karar(5, { belirsiz: [-2, -4] }), { fark: 1, ek: -4, aciklandi: false, aralik: [-1, 5] });
  assert.deepStrictEqual(karar(-3, { gec: [3] }), { fark: 0, ek: 3, aciklandi: true, aralik: null });
  // Çok satılan üründe rastlantı açıklama sayılmaz: gerçek eksik gizlenmez.
  assert.deepStrictEqual(karar(-2, { gec: [2, 1, 1] }), { fark: -2, ek: 0, aciklandi: false, aralik: null });
  assert.deepStrictEqual(karar(3, { belirsiz: [-1, -2, -4] }), { fark: 0, ek: -3, aciklandi: false, aralik: [-4, 3] });
  assert.deepStrictEqual(karar(-2, { gec: [1, 1, 1, 1] }), { fark: -2, ek: 0, aciklandi: false, aralik: null });
  assert.deepStrictEqual(karar(-7), { fark: -7, ek: 0, aciklandi: false, aralik: null });
});

test('yeni dönem: bitmemiş sayım varken açılmaz; hepsi Vega\'ya yazılmadan Onaylandı\'ya gider, eskiler tarihli dönemde toplanır', async () => {
  const t = Date.now() - 48 * SAAT;
  stok['201'] = 30; rafta('201', 'E-1', 10); rafta('201', 'E-2', 20);
  const eski = [oturum({ at: t }), oturum({ at: t + SAAT, blind: 0 }), oturum({ at: t + 2 * SAAT, source: 'TERMINAL' }), oturum({ at: t + 3 * SAAT, kind: 'RAFSIZ' })];
  say(eski[0], 'E-1', [['201', 10]], t + 4 * SAAT); await oku();
  db.run("UPDATE count_session SET status='CLOSED' WHERE id=?", eski[2]);
  assert.throws(() => donem.ac({ depo: 1, ad: 'Ocak 2027' }), /bitmemiş 4 sayım/);
  const r = await depo.sayimTopluOnayla(donem.bekleyenler(1).map((s) => s.id), { hepsi: true });
  assert.deepStrictEqual([r.onaylanan, r.hatalar.length, yazim], [4, 0, 0]);
  assert.throws(() => donem.ac({ depo: 1, ad: ' ' }), /ad yazın/);
  const d = donem.ac({ depo: 1, ad: 'Ocak 2027' });
  const l = donem.liste();
  assert.deepStrictEqual(l.map((x) => [x.ad, x.acik, x.sayim, x.onayli]), [['Ocak 2027', true, 0, 0], ['Önceki sayımlar', false, 4, 4]]);
  assert.strictEqual(l[1].bas, t);
  assert.strictEqual(l[1].bit, d.bas);
  assert.deepStrictEqual(db.all("SELECT COUNT(*) AS n FROM count_session WHERE status IN ('OPEN','CLOSED')")[0].n, 0);
});

test('eski dönem yeni sayıma karışmaz: "başka sayımda sayıldı", sayıldı durumu ve terminal uyarısı yalnız bu döneme bakar', async () => {
  const yeni = oturum();
  const acik = donem.acikDonem(1);
  assert.strictEqual(db.get('SELECT donem FROM count_session WHERE id=?', yeni).donem, acik.id);
  assert.strictEqual(depo.sayimDurumlari(1).get('201'), undefined, 'eski dönemde sayılan ürün yeni dönemde sayılmamıştır');
  await new Promise((r) => setTimeout(r, 5));
  filigran(Date.now() - 1);
  say(yeni, 'E-2', [['201', 20]], Date.now()); await oku();
  const u = depo.sayimOzet(yeni).urunler.find((x) => x.productId === '201');
  assert.strictEqual(u.sayilmayanRaflar.find((r) => r.shelf === 'E-1').sayim, undefined);
  assert.strictEqual(depo.sayimDurumlari(1).get('201').durum, 'eksik');
  const iz = depo.sayimIzle({ sessionId: yeni, shelf: 'E-3', productId: '201', depot: 1, qty: 1, user: 'x', device: 'T-x' });
  assert.deepStrictEqual(iz.raflar.map((r) => r.shelf), ['E-2']);
  // Aynı dönemde ikinci sayım: bu kez raf "öteki sayımda sayıldı" der.
  const b = oturum(); say(b, 'E-1', [['201', 10]], Date.now()); await oku();
  assert.ok(depo.sayimOzet(yeni).urunler.find((x) => x.productId === '201').sayilmayanRaflar.every((r) => r.shelf !== 'E-1' || r.sayim));
  const o = await birlestir.hesapla(donem.sayimIdleri(acik.id), { goster: true, tek: true });
  const x = o.urunler.find((y) => y.productId === '201');
  assert.deepStrictEqual([x.sayilan, x.vegaStock, x.fark, x.kesin], [30, 30, 0, true]);
  const dt = donem.detay(acik.id);
  assert.deepStrictEqual([dt.sayim, dt.rafli, dt.sayilanRaf, dt.kalanRaf, dt.urun], [2, 2, 2, 0, 1]);
});

test('geç gelen sayım, sayıldığı tarihin dönemine girer', () => {
  const eskiId = db.get("SELECT id FROM count_session WHERE status='APPROVED' AND kind='RAF' ORDER BY created_at LIMIT 1").id;
  const once = new Set(db.all('SELECT id FROM count_session').map((r) => r.id));
  say(eskiId, 'E-9', [['202', 1]], Date.now() - 30 * SAAT, 'veli');
  const gec = db.all('SELECT * FROM count_session').find((r) => !once.has(r.id));
  assert.strictEqual(gec.status, 'CLOSED');
  assert.strictEqual(donem.liste().find((d) => d.id === gec.donem).ad, 'Önceki sayımlar');
});

test('yeni dönemden önce okutulup sonra gönderilen sayım eski dönemde kalır; dönemde okutulan yeni döneme girer', () => {
  const eskiId = db.get("SELECT id FROM count_session WHERE status='APPROVED' AND kind='RAF' ORDER BY created_at LIMIT 1").id;
  const bas = donem.acikDonem(1).bas;
  const gonder = (sid, raf, an) => {
    const once = new Set(db.all('SELECT id FROM count_session').map((r) => r.id));
    depo.rafEkle(1, raf);
    const r = depo.islemler('T-gec', 'veli', [{ id: `g-${++n}`, type: 'COUNT_SUBMIT', createdAt: Date.now(), payload: {
      user: 'veli', device: 'T-gec', sessionId: sid, no: sid, depot: 1, shelves: [raf], shelfTimes: [{ shelf: raf, start: an - 5, end: an }],
      lines: [{ shelf: raf, productId: '203', system: 0, counted: 1, at: an }],
    } }], { sentAt: Date.now() });
    assert.ok(r[0].ok, r[0].error);
    const s = db.all('SELECT * FROM count_session').find((x) => !once.has(x.id));
    return donem.liste().find((d) => d.id === s.donem).acik;
  };
  assert.strictEqual(gonder(eskiId, 'E-10', bas - 1000), false, 'yöneticinin eski sayımı');
  assert.strictEqual(gonder('LOCAL-gec-1', 'E-11', bas - 1000), false, 'terminalden başlatılan sayım');
  assert.strictEqual(gonder(eskiId, 'E-12', Date.now()), true);
  assert.strictEqual(gonder('LOCAL-gec-2', 'E-13', Date.now()), true);
});

test('dönem: adlandırma, bitirme, yeniden açma, silme', async () => {
  const d = donem.acikDonem(1);
  assert.strictEqual(donem.adlandir(d.id, 'Toybelen Ocak 2027').ad, 'Toybelen Ocak 2027');
  assert.throws(() => donem.sil(d.id), /silinemez/);
  donem.bitir(d.id);
  await new Promise((r) => setTimeout(r, 5));
  const arada = oturum();
  assert.strictEqual(db.get('SELECT donem FROM count_session WHERE id=?', arada).donem, '');
  donem.yenidenAc(d.id);
  assert.strictEqual(db.get('SELECT donem FROM count_session WHERE id=?', arada).donem, d.id);
  const eski = donem.liste().find((x) => !x.acik);
  assert.throws(() => donem.yenidenAc(eski.id), /açıldı/);
});

test('sayımdan sonra satılan ürün fark vermez; Vega okunamayan sürede hareket yoksa fark yine kesindir', async () => {
  const an = Date.now() - 10 * SAAT;
  stok['210'] = 12; stok['211'] = 9; filigran(an - 3 * SAAT); // son okuma sayımdan 3 saat önce
  const a = oturum(); say(a, 'F-1', [['210', 12], ['211', 7]], an);
  filigran(an + 4 * SAAT); hareket('210', -5); await oku();
  const u = await urun([a], '210');
  assert.deepStrictEqual([u.fark, u.vegaSayimda, u.vegaStock, u.kesin], [0, 12, 7, true]);
  const v = await urun([a], '211');
  assert.deepStrictEqual([v.fark, v.kesin, v.nedenler], [-2, true, []]);
});

test('mal raftan sayımdan önce alınıp belgesi az sonra kesildiyse eksik görünmez; saatler sonra kesilen satış eksiği örtmez', async () => {
  const an = Date.now() - 9 * SAAT;
  stok['212'] = 30; stok['213'] = 30; filigran(an - 1000);
  const a = oturum(); say(a, 'F-2', [['212', 27], ['213', 27]], an);
  hareket('212', -3); filigran(an + 10 * 60000);
  hareket('213', -3); filigran(an + 5 * SAAT); await oku();
  const u = await urun([a], '212');
  assert.deepStrictEqual([u.fark, u.aciklandi, u.kesin], [0, true, true]);
  assert.match(u.aciklama.join(), /sayım Vega ile uyuşuyor/);
  assert.strictEqual((await urun([a], '213')).fark, -3);
});

test('iki sayımın arasında satılan ürün: satış farkı kapatıyorsa fark yok, kapatmıyorsa aralık ve "yeniden saydırın"', async () => {
  const an = Date.now() - 8 * SAAT;
  stok['214'] = 20; stok['215'] = 20; filigran(an - 1000);
  const [a, b] = [oturum(), oturum()];
  say(a, 'F-3', [['214', 8], ['215', 8]], an);
  hareket('214', -4); hareket('215', -4); filigran(an + SAAT - 1000);
  say(b, 'F-4', [['214', 12], ['215', 10]], an + SAAT, 'veli'); await oku();
  const u = await urun([a, b], '214');
  assert.deepStrictEqual([u.sayilan, u.fark, u.aciklandi, u.kesin], [20, 0, true, true]);
  const v = await urun([a, b], '215');
  assert.deepStrictEqual([v.sayilan, v.fark, v.aralik, v.kesin], [18, 2, [-2, 2], false]);
  assert.match(v.aciklama.join(), /−2 ile \+2 arasında; kesinleşmesi için yeniden saydırın/);
});

// Gerçek durumu bilinen rastgele senaryo: raflar farklı saatlerde sayılır, arada ve sonra rastgele raftan satış kesilir, bazı ürünlerde
// gerçekten eksik/fazla vardır. "Kesin" denen fark gerçeğin ta kendisi olmalı; değilse satır kesin değil ya da "açıklandı" işaretli olmalı.
test('rastgele canlı sayım: kesin denen fark gerçek farktır', async () => {
  let tohum = 1;
  const rast = (k) => { tohum = (tohum * 1103515245 + 12345) % 2147483648; return tohum % k; };
  const pidler = PID.slice(20, 60);
  const bas = Date.now() - 6 * SAAT;
  const raflar = ['G-1', 'G-2', 'G-3'];
  const gercek = new Map();
  for (const p of pidler) {
    const r = raflar.map(() => 5 + rast(20));
    gercek.set(p, r);
    stok[p] = r.reduce((t, x) => t + x, 0) + [0, 0, 0, 2, -3][rast(5)]; // Vega kimi üründe gerçekten farklı
  }
  const fark0 = new Map(pidler.map((p) => [p, gercek.get(p).reduce((t, x) => t + x, 0) - stok[p]]));
  filigran(bas - 1000);
  const sat = (adet) => { for (let i = 0; i < adet; i++) { const p = pidler[rast(pidler.length)]; const k = rast(3); const q = Math.min(1 + rast(3), gercek.get(p)[k]); if (q) { gercek.get(p)[k] -= q; hareket(p, -q); } } };
  const idler = raflar.map(() => oturum());
  raflar.forEach((raf, k) => {
    const an = bas + k * 30 * 60000;
    filigran(an - 500);
    say(idler[k], raf, pidler.map((p) => [p, gercek.get(p)[k]]), an, `k${k}`);
    sat(8);
  });
  filigran(bas + 4 * SAAT); sat(25); await oku();
  const o = await birlestir.hesapla(idler, { goster: true });
  let kesin = 0;
  for (const p of pidler) {
    const u = o.urunler.find((x) => x.productId === p);
    const dogru = fark0.get(p);
    if (u.kesin && !u.aciklandi) { kesin++; assert.strictEqual(u.fark, dogru, `${u.code}: ${u.fark} dedi, gerçek ${dogru}`); }
    if (u.aralik) assert.ok(u.aralik[0] <= dogru && dogru <= u.aralik[1], `${u.code}: gerçek ${dogru}, aralık ${u.aralik}`);
  }
  // Hareketle açıklanan farkların çoğu gerçekten farksız olmalı; yanılanlar listede görünür kalır, Vega'ya kendiliğinden yazılmaz.
  const aciklanan = o.urunler.filter((u) => pidler.includes(u.productId) && u.aciklandi);
  const yanilan = aciklanan.filter((u) => fark0.get(u.productId) !== 0);
  assert.ok(kesin >= 15, `kesin ${kesin}`);
  assert.ok(yanilan.length <= 1, `açıklanan ${aciklanan.length}, yanılan ${yanilan.length}`);
});

// Sayımları silme (İsmail, 2027-01-02: "eski sayım listelerini komple silmek, hiç sayım yapılmamış gibi").
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-sayim-sil-'));
const klasor = path.join(dir, 'yedek');
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ vega: { depo: 1 }, yedek: { klasor, adet: 2 } }));
const sunucu = require('../server/index');
const db = require('../server/db');
const depo = require('../server/depo');
let port;
test.before(async () => {
  port = await sunucu.baslat({ veriKlasoru: dir, port: 0, host: '127.0.0.1', arayuz: dir });
  depo._goruntuKur({
    surum: 2, at: Date.now(), depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 2, ad: 'TOYBELEN' }],
    products: [{ id: '101', code: 'YF-1', name: 'Yağ filtresi', unit: 'Adet' }, { id: '102', code: 'HF-1', name: 'Hava filtresi', unit: 'Adet' }],
    stock: { 1: { 101: 10, 102: 4 }, 2: { 101: 3 } }, moved: [], barcodes: {}, receipts: [],
  });
  depo.rafEkle(1, 'A-01');
  depo.rafEkle(2, 'TK1-1');
});
test.after(() => sunucu.durdur());

const api = async (yol, method = 'GET', body) => {
  const r = await fetch(`http://127.0.0.1:${port}/yonetim/api${yol}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { kod: r.status, veri: await r.json() };
};
const TABLO = ['count_session', 'count_line', 'count_shelf', 'count_product', 'count_user', 'count_kaynak', 'count_urun', 'count_karar', 'sayim_birlesim', 'sayim_donem', 'silinen_sayim', 'silinen_fis'];
test.beforeEach(() => { for (const t of TABLO) db.run(`DELETE FROM ${t}`); });

let n = 0;
const oturum = (d, durum = 'CLOSED', { donem = '', kaynak = '', docs = null } = {}) => {
  const id = `C${++n}`;
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo, donem, kaynak, vega_docs) VALUES(?,?,'x',1,'RAF',?,'ADMIN',?,?,?,?,?)", id, `SAY-${n}`, durum, Date.now() + n, d, donem, kaynak, docs && JSON.stringify({ docs }));
  return id;
};
const gonder = (sid, d, raf, adet, op = `op${++n}`) => depo.islemler('TRM-01', 'sefa', [{ id: op, type: 'COUNT_SUBMIT', createdAt: Date.now(), payload: { user: 'sefa', device: 'TRM-01', sessionId: sid, depot: d, shelves: [raf], lines: [{ shelf: raf, productId: '101', system: 0, counted: adet }] } }], { sentAt: Date.now() })[0];
const fis = (ind, tip = 93) => ({ firmaDonem: 'F0101D0020', tip, ind, belgeNo: `T${ind}` });
const say = (t, k = '1=1', ...p) => db.get(`SELECT COUNT(*) n FROM ${t} WHERE ${k}`, ...p).n;

test('bütün depolar: sayımların her izi gider, raf stoku ve hareketler kalır, ürün hiç sayılmamış görünür', async () => {
  const a = oturum(1, 'OPEN');
  assert.ok(gonder(a, 1, 'A-01', 6).ok);
  const b = oturum(2, 'APPROVED', { docs: [fis(7)] });
  db.run("INSERT INTO count_product(session_id, product_id, shelves) VALUES(?,'101','A-01')", a);
  db.run("INSERT INTO count_user(session_id, username) VALUES(?,'sefa')", a);
  db.run("INSERT INTO count_karar(session_id, product_id, karar, sayilan, fark, belge, at) VALUES(?,'101','DUZELTME',6,-4,?,1)", a, JSON.stringify({ docs: [fis(8, 94)] }));
  const urun = () => depo.urunListesi({ depo: 1 }).liste.find((u) => u.id === '101');
  assert.ok(urun().sayim);
  const once = [say('location'), say('movement'), db.get("SELECT qty FROM location WHERE depo=1 AND product_id='101' AND shelf='A-01'").qty];

  const o = (await api('/sayim-sil?depo=hepsi')).veri;
  assert.deepStrictEqual([o.sayim, o.suren, o.onayli, o.fis, o.depolar.map((d) => [d.depoAd, d.sayim])], [2, 1, 1, 2, [['MERKEZ', 1], ['TOYBELEN', 1]]]);
  const r = await api('/sayim-sil', 'POST', { depo: 'hepsi', beklenen: 2 });
  assert.deepStrictEqual([r.kod, r.veri.sayim, r.veri.fis], [200, 2, 2]);
  for (const t of TABLO.slice(0, 10)) assert.strictEqual(say(t), 0, t);
  assert.ok(!urun().sayim, 'hiç sayılmamış görünür');
  assert.deepStrictEqual([say('location'), say('movement'), db.get("SELECT qty FROM location WHERE depo=1 AND product_id='101' AND shelf='A-01'").qty], once);
  assert.deepStrictEqual(db.all('SELECT tip, ind FROM silinen_fis ORDER BY ind').map((x) => [x.tip, x.ind]), [[93, 7], [94, 8]]);

  // Silmeden önceki yedekte sayımlar duruyor.
  const d = new DatabaseSync(path.join(klasor, r.veri.yedek), { readOnly: true });
  assert.deepStrictEqual(d.prepare('SELECT id FROM count_session ORDER BY id').all().map((x) => x.id), [a, b]);
  d.close();
  // Terminalde kalan gönderim sayımı geri getirmez, nedenini söyler.
  const gec = gonder(a, 1, 'A-01', 9);
  assert.ok(!gec.ok);
  assert.match(gec.error, /SAY-\d+ yönetici programında silindi/);
  assert.strictEqual(say('count_session'), 0);
});

test('sayı tutmazsa, depo yazılmazsa ya da silinecek yoksa hiçbir şey silinmez ve yedek alınmaz', async () => {
  const yedekler = () => (fs.existsSync(klasor) ? fs.readdirSync(klasor).length : 0);
  const once = yedekler();
  oturum(1); oturum(1);
  assert.strictEqual((await api('/sayim-sil', 'POST', { depo: 'hepsi', beklenen: 1 })).kod, 409);
  assert.strictEqual((await api('/sayim-sil', 'POST', { depo: 'hepsi' })).kod, 409);
  assert.strictEqual((await api('/sayim-sil', 'POST', { beklenen: 2 })).kod, 400);
  assert.strictEqual((await api('/sayim-sil', 'POST', { depo: 2, beklenen: 0 })).kod, 400);
  assert.deepStrictEqual([say('count_session'), yedekler()], [2, once]);
});

test('yalnız seçilen depo; süren dönem istenirse kalır; birleşik düzeltme kaydı ve kaynak bağları ayıklanır', async () => {
  db.run("INSERT INTO sayim_donem(id, ad, depo, bas, at) VALUES('D1','Ocak',1,1,1)");
  db.run("INSERT INTO sayim_donem(id, ad, depo, bas, bit, at) VALUES('D0','Aralık',1,1,2,1)");
  const eski = oturum(1, 'APPROVED', { donem: 'D0' });
  const yeni = oturum(1, 'OPEN', { donem: 'D1', kaynak: eski });
  const toy = oturum(2);
  db.run('INSERT INTO count_kaynak(session_id, kaynak) VALUES(?,?)', yeni, eski);
  const birles = (id, l, ind) => db.run("INSERT INTO sayim_birlesim(id, no, depo, sayimlar, urunler, belge, eski, at) VALUES(?,?,1,?,'[]',?,?,1)", id, `BRL-${id}`, JSON.stringify(l), JSON.stringify({ docs: [fis(ind)] }), JSON.stringify(l.map((session_id) => ({ session_id, belge: null }))));
  birles('X', [eski], 20);
  birles('Y', [eski, yeni], 21);
  const o = (await api('/sayim-sil?depo=1&surenKalsin=1')).veri;
  assert.deepStrictEqual([o.sayim, o.fis, o.donem, o.acikDonemler.map((d) => d.ad)], [1, 1, 1, ['Ocak']]);
  const r = await api('/sayim-sil', 'POST', { depo: 1, surenKalsin: true, beklenen: 1 });
  assert.strictEqual(r.kod, 200, r.veri.error);
  assert.deepStrictEqual(db.all('SELECT id, kaynak FROM count_session ORDER BY id').map((s) => [s.id, s.kaynak]), [[yeni, ''], [toy, '']]);
  assert.deepStrictEqual([say('count_kaynak'), db.all('SELECT id FROM sayim_donem').map((d) => d.id)], [0, ['D1']]);
  const y = db.all('SELECT id, sayimlar, eski FROM sayim_birlesim');
  assert.deepStrictEqual(y.map((b) => [b.id, JSON.parse(b.sayimlar), JSON.parse(b.eski).map((k) => k.session_id)]), [['Y', [yeni], [yeni]]]);
  // Kalan sayımı da kapsayan birleşik fiş hâlâ programda: silinmiş fiş sayılmaz.
  assert.deepStrictEqual(db.all('SELECT ind FROM silinen_fis').map((x) => x.ind), [20]);

  const h = await api('/sayim-sil', 'POST', { depo: 1, beklenen: 1 });
  assert.deepStrictEqual([h.kod, db.all('SELECT id FROM count_session').map((s) => s.id), say('sayim_donem'), say('sayim_birlesim')], [200, [toy], 0, 0]);
});

test('silme yedeği, otomatik yedekler döndükçe silinmez', async () => {
  oturum(1);
  const r = await api('/sayim-sil', 'POST', { depo: 'hepsi', beklenen: 1 });
  for (const e of ['a', 'b', 'c', 'd']) sunucu.yedekAl(e);
  const l = fs.readdirSync(klasor);
  assert.ok(l.includes(r.veri.yedek));
  assert.strictEqual(l.filter((x) => x.endsWith('.db') && !x.endsWith('-sayim-silme.db')).length, 2);
});

// Yıl devri (2026 → 2027). Ortaş devri 1 Ocak satışları başladıktan sonra depo depo, parça parça giriyor: devri gelmemiş ürün eski
// yılın bakiyesiyle okunur, açılış fişi gelince kendiliğinden yalnız yeni yıldan.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const donem = require('../server/donem');

const LISTE = [{ ind: 21, yil: 2027 }, { ind: 20, yil: 2026 }, { ind: 19, yil: 2025 }];
const sec = (o) => donem.sec(o.liste || LISTE, { yil: 2027, dolu: async () => true, ...o });

test('sıra numarası: 2026 olduğu gibi, 2027 yıl ekli; yıllar arasında çakışmaz ve sıralıdır', () => {
  assert.strictEqual(donem.siraNo(2026, 105), 105);
  const n = donem.siraNo(2027, 105);
  assert.notStrictEqual(n, 105);
  assert.ok(n > donem.siraNo(2026, 2147483647));
  assert.ok(donem.siraNo(2028, 1) > donem.siraNo(2027, 2147483647));
  assert.ok(Number.isSafeInteger(donem.siraNo(2099, 2147483647)));
  assert.deepStrictEqual(donem.siraCoz(n), { yil: 2027, ind: 105 });
  assert.deepStrictEqual(donem.siraCoz(105), { yil: null, ind: 105 });
});

test('dönem seçimi: yılın dönemi; açılmamış ya da boşsa eski yıl; eski yıla kilitliyse uyarı', async () => {
  assert.deepStrictEqual(await sec({}), { aktif: LISTE[0], onceki: LISTE[1], kilitli: false, sonraki: null });
  assert.strictEqual((await sec({ dolu: async () => false })).aktif.yil, 2026);
  assert.strictEqual((await sec({ liste: LISTE.slice(1) })).aktif.yil, 2026);
  // Yıl içinde önceden açılmış yeni dönem, yıl değişene kadar kullanılmaz; 2026'da eski yıl birleştirilmez (eski davranış).
  assert.deepStrictEqual(await sec({ yil: 2026 }), { aktif: LISTE[1], onceki: null, kilitli: false, sonraki: null });
  const k = await sec({ elle: 20 });
  assert.deepStrictEqual([k.aktif.yil, k.kilitli, k.sonraki.yil], [2026, true, 2027]);
  assert.strictEqual((await sec({ elle: 20, dolu: async () => false })).kilitli, false);
  assert.strictEqual((await sec({ elle: 21 })).onceki.yil, 2026);
  assert.strictEqual(await sec({ liste: [] }), null);
});

test('birleştirme: devri gelmeyen eski bakiye + yeni hareket, devri gelen yalnız yeni yıl', () => {
  const eski = [
    { depo: 1, stokno: 101, kalan: 10 }, // devri yok, 2027'de 3 satıldı
    { depo: 1, stokno: 102, kalan: 5 }, // devri geldi
    { depo: 1, stokno: 103, kalan: 7 }, // 2027'de hiç kaydı yok
    { depo: 1, stokno: 104, kalan: 4 }, // devir 1 Ocak tarihli
    { depo: 1, stokno: 105, kalan: 4 }, // 1 Ocak'ta gerçek 2 adet giriş
    { depo: 108, stokno: 102, kalan: 6 }, // aynı ürün, başka deponun devri yok
    { depo: 1, stokno: 106, kalan: 2 }, // devri yok, 2'si de satıldı
  ];
  const yeni = [
    { depo: 1, stokno: 101, kalan: -3, acilis: 0, ocak1: 0 },
    { depo: 1, stokno: 102, kalan: 4, acilis: 1, ocak1: 0 },
    { depo: 1, stokno: 104, kalan: 4, acilis: 0, ocak1: 4 },
    { depo: 1, stokno: 105, kalan: 2, acilis: 0, ocak1: 2 },
    { depo: 1, stokno: 106, kalan: -2, acilis: 0, ocak1: 0 },
    { depo: 1, stokno: 107, kalan: 9, acilis: 0, ocak1: 0 },
  ];
  const { satirlar, depolar } = donem.birlestir(eski, yeni);
  assert.deepStrictEqual(Object.fromEntries(satirlar.map((x) => [`${x.depo}-${x.stokno}`, x.kalan])), { '1-101': 7, '1-102': 4, '1-103': 7, '1-104': 4, '1-105': 6, '1-107': 9, '108-102': 6 });
  assert.deepStrictEqual([...depolar], [[1, { eski: 6, acilis: 2 }], [108, { eski: 1, acilis: 0 }]]);
});

test('belge okuma ve canlı sayım aralığı yılbaşını aşar', () => {
  const plan = { aktif: LISTE[0], onceki: LISTE[1] };
  assert.deepStrictEqual(donem.okunacak(plan, LISTE, new Date(2026, 9, 31)).map((d) => d.ind), [21, 20]);
  assert.deepStrictEqual(donem.okunacak(plan, LISTE, new Date(2027, 1, 1)).map((d) => d.ind), [21]);
  assert.deepStrictEqual(donem.okunacak({ aktif: LISTE[1] }, LISTE, new Date(2025, 9, 31)).map((d) => d.ind), [20]);
  const n = (i) => donem.siraNo(2027, i);
  assert.deepStrictEqual(donem.araliklar(plan, LISTE, 900, n(50)), [{ donem: LISTE[1], alt: 900, ust: null }, { donem: LISTE[0], alt: 0, ust: 50 }]);
  assert.deepStrictEqual(donem.araliklar(plan, LISTE, n(10), n(50)), [{ donem: LISTE[0], alt: 10, ust: 50 }]);
  assert.deepStrictEqual(donem.araliklar(plan, LISTE, 10, 50), [{ donem: LISTE[1], alt: 10, ust: 50 }]);
  assert.deepStrictEqual(donem.araliklar({ aktif: LISTE[2] }, LISTE, 10, 50), [{ donem: LISTE[2], alt: 10, ust: 50 }]);
});

test('fiş tarihi: yeni yıl açılmadıysa eski dönemin son günü', () => {
  assert.deepStrictEqual(donem.fisTarihi(2026, new Date(2027, 0, 2, 9)), new Date(2026, 11, 31));
  assert.deepStrictEqual(donem.fisTarihi(2027, new Date(2027, 0, 2, 9)), new Date(2027, 0, 2));
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-donem-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const transfer = require('../server/transfer');
const vega = require('../server/vega');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { firma: 101, depo: 1, server: 'x', user: 'x' }, transfer: { aktif: true, yoldaDepo: 105, cift: [1, 108] } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });
const N = (i) => donem.siraNo(2027, i);
const belge = (id, q) => ({ id, izahat: '20', tur: 'Alış faturası', docNo: id, supplier: '', date: '', ts: Date.now(), depo: 1, depoAd: 'M', lines: [{ id: `${id}-101`, productId: '101', accepted: q }] });
const goruntu = (ek) => ({
  surum: 2, at: Date.now(), firma: 101, donem: 20, yil: 2026, filigran: 900000, filigranAt: Date.now(), sureler: {},
  depolar: [{ ind: 1, ad: 'M' }, { ind: 108, ad: 'T' }], products: [{ id: '101', code: 'A', name: 'A', unit: 'Adet' }], stock: { 1: { 101: 10 } }, moved: ['101'], barcodes: {}, receipts: [belge('20-105-1', 10)], ...ek,
});
const oku = async (g) => { vega.goruntu = async () => g; vega.transferOku = async () => ({ sevkler: [], havuz: [] }); return depo.vegaYenile('elle'); };

test('2026 belgesinin rafa kaldırılması, aynı numaralı 2027 belgesini kapatmaz', async () => {
  await oku(goruntu());
  db.run("INSERT INTO receipt_shelved(line_id, receipt_id, product_id, shelved, updated_at) VALUES('20-105-1-101','20-105-1','101',10,?)", Date.now());
  depo.degisti();
  assert.strictEqual(depo.bekleyenUrunler().get('1|101').bekleyen, 0);
  const r = await oku(goruntu({ donem: 21, yil: 2027, filigran: N(110), devir: { yil: 2027, onceki: 2026 }, receipts: [belge('20-105-1', 10), belge(`20-${N(105)}-1`, 4)] }));
  assert.strictEqual(r.devir.yil, 2027);
  assert.strictEqual(depo.bekleyenUrunler().get('1|101').bekleyen, 4);
});

test('eski sürümle yeni yıla geçilmişse o yılın yıl eklenmemiş kayıtları çevrilir, 2026 kayıtları durur', async () => {
  db.run('DELETE FROM vega_filigran');
  const t = Date.now() - 600000;
  for (const [i, x] of [899000, 900000, 899990, 120, 130].entries()) db.run('INSERT INTO vega_filigran(at, ind) VALUES(?,?)', t + i, x);
  const ekle = (id, ind, fd) => db.run("INSERT INTO transfer(id, kind, from_depo, to_depo, durum, user, device, created_at, vega_ind, firma_donem) VALUES(?,'RECEIVE',1,108,'YAZILDI','a','T',?,?,?)", id, t, ind, fd);
  ekle('g26', 105, 'F0101D0020');
  ekle('g27', 105, 'F0101D0021');
  await oku(goruntu({ donem: 21, yil: 2027, filigran: N(140) }));
  assert.deepStrictEqual(db.all('SELECT ind FROM vega_filigran ORDER BY at').map((x) => x.ind), [899000, 900000, 899990, N(120), N(130), N(140)]);
  assert.deepStrictEqual(db.all("SELECT vega_ind FROM transfer WHERE id IN ('g26','g27') ORDER BY id").map((x) => x.vega_ind), [105, N(105)]);
  assert.deepStrictEqual([...transfer.programKabulBelgeleri()].sort(), ['D129-105-108', `D129-${N(105)}-108`].sort());
});

test('dönem kilidi yüzünden yazılamayan gönderim deneme hakkını harcamaz, sırada bekler', async () => {
  db.run("INSERT INTO transfer(id, kind, from_depo, to_depo, durum, user, device, created_at) VALUES('b1','SEND',1,108,'BEKLIYOR','a','T',?)", Date.now());
  db.run("INSERT INTO transfer_line(transfer_id, product_id, qty, shelf) VALUES('b1','101',1,'')");
  vega.transferYaz = async () => { throw Object.assign(new Error('kilitli'), { bekle: true }); };
  await transfer.yaz();
  const x = db.get("SELECT durum, deneme, hata FROM transfer WHERE id='b1'");
  assert.deepStrictEqual([x.durum, x.deneme, x.hata], ['BEKLIYOR', 0, 'kilitli']);
});

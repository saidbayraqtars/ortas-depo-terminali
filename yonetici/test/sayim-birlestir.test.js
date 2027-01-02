// Sayımları birleştir (Ortaş İsmail, 2026-12-25): parça parça yapılan sayımlar ürün başına tek farkta toplanır, stok tek fişle düzeltilir.
// 80'lik üründe Kat 3'te 30 + Kat 2'de 49 = 79, 1 eksik. Aynı fark hiçbir yoldan ikinci kez yazılmamalı.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-birlestir-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const vega = require('../server/vega');
const birlestir = require('../server/sayimbirlestir');
const sonuc = require('../server/sayimsonuc');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

// Sahte Vega: hareketler IND sırasıyla tutulur (gerçek TBLDEPOENVANTER gibi), fiş kesilince ve geri alınınca stok değişir.
const T0 = Date.now() - 5 * 3600 * 1000;
const PID = Array.from({ length: 52 }, (_, i) => String(101 + i));
const stok = { 1: {}, 108: {} };
let ind = 500;
let hareketler = [];
let okumaHatasi = false;
let belgeler = [];
const hareket = (d, pid, miktar, tip) => { hareketler.push({ depo: d, stokno: pid, ind: ++ind, tip, miktar }); stok[d][pid] = (stok[d][pid] || 0) + miktar; };
const filigran = (at) => db.run('INSERT OR REPLACE INTO vega_filigran(at, ind) VALUES(?,?)', at, ind);
const bekle = (ms = 3) => new Promise((r) => setTimeout(r, ms));
/** Vega okuması + dondurma. */
const oku = async () => {
  await bekle();
  const at = Date.now();
  depo._goruntuKur({
    surum: 2, at, filigran: ind, filigranAt: at,
    depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
    products: PID.map((id) => ({ id, code: `K-${id}`, name: `Ürün ${id}`, unit: 'Adet' })),
    stock: JSON.parse(JSON.stringify(stok)), moved: [], barcodes: {}, receipts: belgeler,
  });
  await depo.sayimDondur();
  await bekle();
};
let fisNo = 0;
let yazimlar = [];
vega.sayimHareketleri = async (cfg, { depo: d, stoknolar, altInd, ustInd }) => {
  if (okumaHatasi) throw new Error('bağlantı yok');
  const depolar = [].concat(d).map(Number);
  return hareketler.filter((h) => depolar.includes(h.depo) && stoknolar.map(String).includes(h.stokno) && h.ind > altInd && h.ind <= ustInd);
};
vega.sayimYaz = async (cfg, kalemler, { depo: d }) => {
  const lines = kalemler.map((k) => {
    const once = stok[d][k.stokno] || 0;
    const fark = Math.round((k.fark !== undefined ? k.fark : k.hedef - once) * 10000) / 10000;
    return { stokno: k.stokno, once, hedef: once + fark, fark };
  }).filter((l) => l.fark);
  const docs = [true, false].filter((g) => lines.some((l) => l.fark > 0 === g)).map((giris) => ({ belgeNo: `T${++fisNo}`, giris, satir: lines.filter((l) => l.fark > 0 === giris) }));
  for (const l of lines) hareket(d, String(l.stokno), l.fark, l.fark > 0 ? 93 : 94);
  yazimlar.push({ depo: d, docs, lines });
  return { docs, lines };
};
vega.sayimGeriAl = async (cfg, docs) => {
  for (const d of docs) {
    const y = yazimlar.find((x) => x.docs.some((z) => z.belgeNo === d.belgeNo));
    for (const l of d.satir) stok[y.depo][l.stokno] -= l.fark;
  }
};

// Raf sayımı rafta okutulmayan ürünü sıfırlar: her test kendi raflarını kullanır (KAT-3 → KAT-3-T7).
let tno = 0;
const raf0 = (r) => `${r}-T${tno}`;
const kisa = (r) => r.replace(/-T\d+$/, '');
test.beforeEach((t) => { if (!/^düzeltme tek fiş|^onaylı sayım varken/.test(t.name)) tno++; });

let sno = 0;
const oturum = (kind = 'RAF', { d = 1, kaynak = '', status = 'OPEN' } = {}) => {
  const id = `S${++sno}`;
  db.run('INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo, kaynak) VALUES(?,?,?,1,?,?,?,?,?,?)', id, `SAY-${sno}`, `Sayım ${sno}`, kind, status, 'ADMIN', T0 + sno, d, kaynak);
  return id;
};
let n = 0;
/** `an`: rafın sayıldığı an (verilirse canlı sayım; o anın Vega filigranı da yazılır). */
const say = (sid, kim, rafAd, satir, { an = null, d = 1 } = {}) => {
  const raf = raf0(rafAd);
  depo.rafEkle(d, raf);
  const payload = { user: kim, device: `T-${kim}`, sessionId: sid, no: sid, depot: d, shelves: [raf], lines: satir.map(([p, q]) => ({ shelf: raf, productId: p, system: 0, counted: q, ...(an ? { at: an } : {}) })) };
  if (an) { filigran(an - 1); payload.shelfTimes = [{ shelf: raf, start: an, end: an }]; }
  const r = depo.islemler(`T-${kim}`, kim, [{ id: `b-${++n}`, type: 'COUNT_SUBMIT', createdAt: an || Date.now(), payload }], { sentAt: Date.now() });
  assert.ok(r[0].ok, r[0].error);
};
const rafsizSay = (sid, kim, satir, d = 1) => {
  const r = depo.islemler(`T-${kim}`, kim, [{ id: `b-${++n}`, type: 'COUNT_SUBMIT', createdAt: Date.now(), payload: { user: kim, device: `T-${kim}`, sessionId: sid, no: sid, depot: d, shelfless: true, lines: satir.map(([p, q]) => ({ shelf: '', productId: p, system: 0, counted: q })) } }]);
  assert.ok(r[0].ok, r[0].error);
};
const rafta = (pid, rafAd, q, d = 1) => { const raf = raf0(rafAd); depo.rafEkle(d, raf); db.tx(() => depo.miktarAyarla(d, pid, raf, q, { kind: 'ADJUST', ts: T0 })); };
const urun = async (ids, pid, s) => (await birlestir.hesapla(ids, s)).urunler.find((u) => u.productId === pid);
const duzelt = async (ids, pidler, s = {}) => {
  const o = await birlestir.hesapla(ids, s);
  return birlestir.duzelt({ sayimlar: ids, urunler: pidler.map((id) => ({ id, fark: o.urunler.find((u) => u.productId === id).fark })), ...s });
};

test('30 + 49 = 79, Vega 80: 1 eksik; iki sayımda da sayılan rafın "kesin değil"i kalkar', async () => {
  stok[1]['101'] = 80;
  rafta('101', 'KAT-3', 30); rafta('101', 'KAT-2', 50);
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-3', [['101', 30]]); await oku();
  say(b, 'batuhan', 'KAT-2', [['101', 49]]); await oku();
  assert.strictEqual(depo.sayimOzet(b).urunler[0].sayilmayanRaflar.length, 1, 'tek başına bakınca KAT-3 sayılmamış');
  const o = await birlestir.hesapla([b, a]);
  const u = o.urunler[0];
  assert.deepStrictEqual([u.sayilan, u.hedef, u.vegaStock, u.fark], [79, 79, 80, -1]);
  assert.deepStrictEqual(u.yerler.map((y) => [kisa(y.yer), y.adet, y.kisi]), [['KAT-2', 49, 'batuhan'], ['KAT-3', 30, 'sefa']]);
  assert.deepStrictEqual([u.kisiler, u.sayilmayanRaflar, u.kesin, u.donmus], [['batuhan', 'sefa'], [], true, true]);
  assert.deepStrictEqual([o.toplam.eksilenUrun, o.toplam.eksilenAdet, o.toplam.artanUrun, o.toplam.net], [1, 1, 0, -1]);
  assert.deepStrictEqual(o.sayimlar.map((s) => s.no), ['SAY-1', 'SAY-2']);
});

test('düzeltme tek fiş keser; sayımlar tek tek düzeltilince ya da onaylanınca aynı fark yeniden yazılmaz; rapor bir kez sayar', async () => {
  const ids = ['S1', 'S2'];
  yazimlar = [];
  const r = await duzelt(ids, ['101']);
  assert.strictEqual(stok[1]['101'], 79);
  assert.deepStrictEqual([r.docs.length, yazimlar.length], [1, 1]);
  await assert.rejects(depo.sayimUrunDuzelt('S1', '101'), /zaten düzeltildi/);
  const u = await urun(ids, '101');
  assert.deepStrictEqual([u.fark, u.duzeltildi, u.birlesim.no], [0, true, r.no]);
  await oku();
  await depo.sayimOnayla('S1', { vegaYaz: true });
  await depo.sayimOnayla('S2', { vegaYaz: true, dahilSayilmayan: true });
  assert.strictEqual(stok[1]['101'], 79);
  const x = sonuc.hesapla();
  assert.deepStrictEqual(x.eksilen.filter((k) => k.productId === '101').map((k) => [k.fark, k.once, k.sonra, k.sayanlar, k.kayitlar.length]), [[-1, 80, 79, ['batuhan', 'sefa'], 1]]);
  assert.ok(x.sayimlar.some((s) => s.birlesim && s.no === r.no && s.eksilen === 1));
});

test('onaylı sayım varken geri alınmaz; onay geri alınınca düzeltme de geri alınır, fark geri gelir', async () => {
  const b = birlestir.gecmis()[0];
  await assert.rejects(birlestir.geriAl(b.id), /onaylanmış/);
  await assert.rejects(birlestir.hesapla(['S1', 'S2']), /onaylanmış/);
  await depo.sayimGeriAl('S1'); await depo.sayimGeriAl('S2');
  await assert.rejects(depo.sayimUrunDuzeltmeGeriAl('S1', '101'), /Birleştir ekranından/);
  await birlestir.geriAl(b.id);
  assert.strictEqual(stok[1]['101'], 80);
  await assert.rejects(birlestir.geriAl(b.id), /zaten geri/);
  await oku();
  const u = await urun(['S1', 'S2'], '101');
  assert.deepStrictEqual([u.fark, u.duzeltildi], [-1, false]);
  assert.strictEqual(sonuc.hesapla().eksilen.filter((k) => k.productId === '101').length, 0);
  assert.ok(birlestir.gecmis()[0].geriAt);
});

test('iki sayımın farkı toplanmaz: −50 ve −31 görünen üründe birleşik fark −1', async () => {
  stok[1]['102'] = 80;
  rafta('102', 'KAT-3', 40); rafta('102', 'KAT-2', 40);
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-3', [['102', 30]]); await oku();
  assert.strictEqual(depo.sayimOzet(a).urunler[0].fark, -50);
  say(b, 'batuhan', 'KAT-2', [['102', 49]]); await oku();
  assert.strictEqual(depo.sayimOzet(b).urunler[0].fark, -31);
  assert.strictEqual((await urun([a, b], '102')).fark, -1);
  await duzelt([a, b], ['102']);
  assert.strictEqual(stok[1]['102'], 79);
});

for (const sira of ['AB', 'BA']) {
  test(`parça parça sayılan ürün tek sayımdan yazılmaz (${sira}): öteki sayımın malı Vega'dan silinmez`, async () => {
    const pid = sira === 'AB' ? '103' : '104';
    stok[1][pid] = 80;
    rafta(pid, 'KAT-3', 40); rafta(pid, 'KAT-2', 40);
    const s = { A: oturum(), B: oturum() };
    say(s.A, 'sefa', 'KAT-3', [[pid, 30]]); await oku();
    say(s.B, 'batuhan', 'KAT-2', [[pid, 49]]); await oku();
    for (const x of sira) {
      await assert.rejects(depo.sayimUrunDuzelt(s[x], pid), /Birleştir/);
      const f = depo.sayimOzet(s[x]).urunler.find((u) => u.productId === pid).fark;
      await assert.rejects(birlestir.topluDuzelt(s[x], { urunler: [{ id: pid, fark: f }] }), /Birleştir/);
      await assert.rejects(depo.sayimOnayla(s[x], { vegaYaz: true, stoknolar: [pid] }), /Birleştir/);
    }
    assert.strictEqual(stok[1][pid], 80);
    await duzelt([s.A, s.B], [pid]);
    await oku();
    assert.strictEqual(stok[1][pid], 79);
    const u = await urun([s.A, s.B], pid);
    assert.strictEqual(u.fark, 0);
  });
}

test('biri tek başına düzeltilmiş ürün: birleşik fark yalnız kalanı yazar', async () => {
  stok[1]['105'] = 80;
  rafta('105', 'KAT-3', 40); rafta('105', 'KAT-2', 40);
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-3', [['105', 30]]); await oku();
  await depo.sayimUrunDuzelt(a, '105');
  assert.strictEqual(stok[1]['105'], 30);
  await oku();
  say(b, 'batuhan', 'KAT-2', [['105', 49]]); await oku();
  assert.strictEqual((await urun([a, b], '105')).fark, 49);
  const r = await duzelt([a, b], ['105']);
  assert.strictEqual(stok[1]['105'], 79);
  const x = sonuc.hesapla().eksilen.find((k) => k.productId === '105');
  assert.deepStrictEqual([x.fark, x.kayitlar.length], [-1, 2], 'iki fişin toplamı');
  await birlestir.geriAl(r.id);
  assert.strictEqual(stok[1]['105'], 30, 'yalnız birleşik fiş silinir');
  assert.ok(depo.sayimOzet(a).urunler[0].duzeltildi, 'önceki satır düzeltmesi yerinde');
});

test('aynı rafı iki sayım saydıysa son sayılan geçerli, eskisi toplama girmez', async () => {
  stok[1]['106'] = 10;
  rafta('106', 'KAT-1', 10);
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-1', [['106', 7]]); await oku();
  say(b, 'batuhan', 'KAT-1', [['106', 9]]); await oku();
  const u = await urun([a, b], '106');
  assert.deepStrictEqual([u.sayilan, u.fark, u.kisiler], [9, -1, ['batuhan']]);
  assert.deepStrictEqual(u.yerler.map((y) => [y.adet, y.eski]), [[9, false], [7, true]]);
});

test('hiçbir sayımda sayılmayan raf: fark kesin değil', async () => {
  stok[1]['107'] = 30;
  for (const r of ['KAT-1', 'KAT-2', 'KAT-3']) rafta('107', r, 10);
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-1', [['107', 9]]); say(b, 'batuhan', 'KAT-2', [['107', 10]]); await oku();
  const o = await birlestir.hesapla([a, b]);
  assert.deepStrictEqual(o.urunler[0].sayilmayanRaflar.map((r) => [kisa(r.shelf), r.qty]), [['KAT-3', 10]]);
  assert.deepStrictEqual([o.urunler[0].kesin, o.toplam.bakilacak], [false, 1]);
});

test('rafsız: sayılanlar toplanır, Vega bir kez düşülür', async () => {
  stok[108]['110'] = 80; stok[108]['111'] = 5;
  const [a, b] = [oturum('RAFSIZ', { d: 108 }), oturum('RAFSIZ', { d: 108 })];
  rafsizSay(a, 'sefa', [['110', 30], ['111', 5]], 108); await oku();
  rafsizSay(b, 'batuhan', [['110', 49]], 108); await oku();
  assert.deepStrictEqual([a, b].map((s) => depo.sayimOzet(s).urunler.find((u) => u.productId === '110').fark), [-50, -31]);
  const u = await urun([a, b], '110');
  assert.deepStrictEqual([u.sayilan, u.fark, u.kesin], [79, -1, true]);
  assert.strictEqual((await urun([a, b], '111')).fark, 0);
  await duzelt([a, b], ['110']);
  assert.strictEqual(stok[108]['110'], 79);
  await oku();
  await depo.sayimOnayla(a, { vegaYaz: true }); await depo.sayimOnayla(b, { vegaYaz: true, dahilSayilmayan: true, stoknolar: ['110'] });
  assert.strictEqual(stok[108]['110'], 79);
});

test('rafsız: biri tek başına düzeltilmişse birleşik düzeltme stoğu toplam sayılana getirir', async () => {
  stok[108]['112'] = 80;
  const [a, b] = [oturum('RAFSIZ', { d: 108 }), oturum('RAFSIZ', { d: 108 })];
  rafsizSay(a, 'sefa', [['112', 30]], 108); rafsizSay(b, 'batuhan', [['112', 49]], 108); await oku();
  await depo.sayimUrunDuzelt(a, '112');
  assert.strictEqual(stok[108]['112'], 30);
  await oku();
  await duzelt([a, b], ['112']);
  assert.strictEqual(stok[108]['112'], 79);
});

test('rafsız yeniden sayım seçiliyse eskisinin yerine geçer', async () => {
  stok[108]['113'] = 20;
  const a = oturum('RAFSIZ', { d: 108 });
  rafsizSay(a, 'sefa', [['113', 12]], 108); await oku();
  const b = oturum('RAFSIZ', { d: 108, kaynak: a });
  rafsizSay(b, 'batuhan', [['113', 19]], 108); await oku();
  const u = await urun([a, b], '113');
  assert.deepStrictEqual([u.sayilan, u.fark, u.kisiler, u.yerler.map((y) => y.eski)], [19, -1, ['batuhan'], [false, true]]);
});

test('sayılmayan stoklu ürünler istenirse eklenir; hiçbir sayımda okutulmayan 0 sayılır', async () => {
  stok[108]['114'] = 4;
  const [a, b] = [oturum('RAFSIZ', { d: 108 }), oturum('RAFSIZ', { d: 108 })];
  rafsizSay(a, 'sefa', [['115', 1]], 108); rafsizSay(b, 'batuhan', [['115', 1]], 108); await oku();
  assert.strictEqual(await urun([a, b], '114'), undefined);
  const u = await urun([a, b], '114', { dahil: true });
  assert.deepStrictEqual([u.sayilmadi, u.sayilan, u.fark], [true, 0, -4]);
  await duzelt([a, b], ['114'], { dahil: true });
  assert.strictEqual(stok[108]['114'], 0);
  await oku();
  await depo.sayimOnayla(b, { vegaYaz: true, dahilSayilmayan: true, stoknolar: ['114'] });
  assert.strictEqual(stok[108]['114'], 0);
});

test('sayımlar arasında satış olduysa fark kesin değildir; sayımdan sonraki satış farka karışmaz', async () => {
  const an = T0 + 3600 * 1000;
  for (const p of ['120', '121']) { stok[1][p] = 80; rafta(p, 'KAT-3', 30); rafta(p, 'KAT-2', 50); }
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-3', [['120', 30], ['121', 30]], { an });
  await oku();
  hareket(1, '120', -5, 21); // iki sayımın arasında satış
  say(b, 'batuhan', 'KAT-2', [['120', 49], ['121', 49]], { an: an + 600000 });
  hareket(1, '121', -7, 21); // sayımdan sonra satış
  await oku();
  const o = await birlestir.hesapla([a, b]);
  const bul = (p) => o.urunler.find((u) => u.productId === p);
  assert.strictEqual(bul('120').kesin, false);
  assert.match(bul('120').nedenler.join(), /arasında Vega'da −5/);
  assert.deepStrictEqual([bul('121').fark, bul('121').vegaStock, bul('121').kesin], [-1, 73, true]);
  await duzelt([a, b], ['121']);
  assert.strictEqual(stok[1]['121'], 72, 'satış fişe karışmadı');
});

test('Vega hareketi okunamazsa liste yine gelir, ürünler "bakılacak" olur', async () => {
  const [a, b] = [oturum(), oturum()];
  stok[1]['122'] = 80; rafta('122', 'KAT-3', 30); rafta('122', 'KAT-2', 50);
  const an = T0 + 2 * 3600 * 1000;
  say(a, 'sefa', 'KAT-3', [['122', 30]], { an }); hareket(1, '130', -1, 21); say(b, 'batuhan', 'KAT-2', [['122', 49]], { an: an + 600000 }); await oku();
  okumaHatasi = true;
  const o = await birlestir.hesapla([a, b]);
  okumaHatasi = false;
  assert.ok(o.okunamadi);
  assert.strictEqual(o.urunler[0].kesin, false);
  assert.strictEqual((await birlestir.hesapla([a, b])).urunler[0].kesin, true);
});

test('seçilmemiş sayımda da sayılan ürün işaretlenir', async () => {
  stok[1]['123'] = 9;
  const [a, b, c] = [oturum(), oturum(), oturum()];
  say(a, 'sefa', 'KAT-1', [['123', 3]]); say(b, 'batuhan', 'KAT-2', [['123', 3]]); say(c, 'mustafa', 'KAT-3', [['123', 3]]); await oku();
  const u = await urun([a, b], '123');
  assert.strictEqual(u.kesin, false);
  assert.match(u.nedenler.join(), new RegExp(db.get('SELECT no FROM count_session WHERE id=?', c).no));
  assert.strictEqual((await urun([a, b, c], '123')).fark, 0);
});

test('birleşik düzeltmeden sonra yeniden sayılan ürün yeniden fark verir, eski fark tekrarlanmaz', async () => {
  stok[1]['124'] = 10; rafta('124', 'KAT-1', 5); rafta('124', 'KAT-2', 5);
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-1', [['124', 4]]); say(b, 'batuhan', 'KAT-2', [['124', 5]]); await oku();
  await duzelt([a, b], ['124']); await oku();
  assert.strictEqual(stok[1]['124'], 9);
  say(a, 'sefa', 'KAT-1', [['124', 6]]); await oku();
  const u = await urun([a, b], '124');
  assert.deepStrictEqual([u.duzeltildi, u.sayilan, u.fark], [false, 11, 2]);
  await duzelt([a, b], ['124']);
  assert.strictEqual(stok[1]['124'], 11);
});

test('ekrandaki fark değiştiyse hiçbir şey yazılmaz; çift tıklama ikinci fiş kesmez', async () => {
  stok[1]['125'] = 5; stok[1]['126'] = 5;
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-1', [['125', 3], ['126', 6]]); say(b, 'batuhan', 'KAT-2', [['125', 1]]); await oku();
  yazimlar = [];
  await assert.rejects(birlestir.duzelt({ sayimlar: [a, b], urunler: [{ id: '126', fark: 1 }, { id: '125', fark: -3 }] }), /değişti/);
  assert.strictEqual(yazimlar.length, 0);
  const istek = { sayimlar: [a, b], urunler: [{ id: '126', fark: 1 }, { id: '125', fark: -1 }] };
  const r = await Promise.allSettled([birlestir.duzelt(istek), birlestir.duzelt(istek), depo.sayimUrunDuzelt(a, '125')]);
  assert.deepStrictEqual(r.map((x) => x.status), ['fulfilled', 'rejected', 'rejected']);
  assert.deepStrictEqual([stok[1]['125'], stok[1]['126'], yazimlar.length, r[0].value.docs.length], [4, 6, 1, 2]);
});

test('Vega yazımı başarısızsa karar ve kayıt kalmaz', async () => {
  stok[1]['127'] = 5;
  const [a, b] = [oturum(), oturum()];
  say(a, 'sefa', 'KAT-1', [['127', 1]]); say(b, 'batuhan', 'KAT-2', [['127', 1]]); await oku();
  const asil = vega.sayimYaz;
  const once = birlestir.gecmis().length;
  vega.sayimYaz = async () => { throw new Error('bağlantı koptu'); };
  await assert.rejects(duzelt([a, b], ['127']), /bağlantı koptu/);
  vega.sayimYaz = asil;
  assert.strictEqual(birlestir.gecmis().length, once);
  assert.strictEqual((await urun([a, b], '127')).fark, -3);
});

test('yeniden say: ürünler iki sayımdan tek yeni sayıma gider; sayılana kadar fark kesin olmaz, gelince yenisi geçerli', async () => {
  const [p1, p2] = ['136', '137'];
  stok[1][p1] = 80;
  stok[1][p2] = 5;
  const a = oturum();
  const b = oturum();
  const ilgisiz = oturum();
  say(a, 'sefa', 'KAT-3', [[p1, 30]]);
  say(b, 'batuhan', 'KAT-2', [[p1, 49], [p2, 4]]);
  await oku();
  const r = birlestir.yenidenSay({ sayimlar: [a, b, ilgisiz], urunler: [p1, p2] });
  assert.deepStrictEqual([r.urun, r.raf, r.rafsiz], [2, 2, false]);
  const y = db.get('SELECT * FROM count_session WHERE id=?', r.id);
  assert.deepStrictEqual([y.title, y.status, y.kind, y.depo, y.blind], ['Birleşik yeniden sayım', 'OPEN', 'RAF', 1, 1]);
  assert.deepStrictEqual(y.scope.split(',').map(kisa).sort(), ['KAT-2', 'KAT-3'], 'ürünün iki sayımda sayıldığı raflar');
  assert.deepStrictEqual(depo.sayimOzet(r.id).oturum.kaynaklar.map((k) => k.id), [a, b], 'ürünü saymayan sayım kaynak değildir');
  // İki kaynak sayımda da "yeniden sayılıyor" görünür; yeni sayım seçilse de ürün onda sayılana kadar kesin değildir.
  for (const id of [a, b]) assert.strictEqual(depo.sayimOzet(id).urunler.find((u) => u.productId === p1).yenidenSayim.no, r.no);
  for (const ids of [[a, b], [a, b, r.id]]) {
    const u = await urun(ids, p1);
    assert.deepStrictEqual([u.fark, u.kesin, u.yenidenSayim?.no], [-1, false, r.no]);
  }
  await bekle();
  say(r.id, 'ali', 'KAT-3', [[p1, 31]]);
  say(r.id, 'ali', 'KAT-2', [[p1, 49], [p2, 5]]);
  await oku();
  const u = await urun([a, b, r.id], p1);
  assert.deepStrictEqual([u.sayilan, u.fark, u.kesin, u.yenidenSayim], [80, 0, true, null]);
  assert.strictEqual((await urun([a, b, r.id], p2)).fark, 0);
});

test('yeniden say, rafsız: yeni sayım iki kaynağın da yerine geçer', async () => {
  const p = '138';
  stok[1][p] = 10;
  const a = oturum('RAFSIZ');
  const b = oturum('RAFSIZ');
  rafsizSay(a, 'sefa', [[p, 4]]);
  rafsizSay(b, 'batuhan', [[p, 3]]);
  await oku();
  assert.strictEqual((await urun([a, b], p)).fark, -3);
  const r = birlestir.yenidenSay({ sayimlar: [a, b], urunler: [p] });
  await bekle();
  rafsizSay(r.id, 'ali', [[p, 9]]);
  await oku();
  const u = await urun([a, b, r.id], p);
  assert.deepStrictEqual([u.sayilan, u.fark], [9, -1]);
});

test('yeniden say: ürün seçilmezse ya da onaylı sayım varsa reddedilir', () => {
  const a = oturum();
  const b = oturum('RAF', { status: 'APPROVED' });
  assert.throws(() => birlestir.yenidenSay({ sayimlar: [a, oturum()], urunler: [] }), /ürün seçilmedi/);
  assert.throws(() => birlestir.yenidenSay({ sayimlar: [a, b], urunler: ['101'] }), /onaylanmış/);
});

test('uygun olmayan seçim reddedilir', async () => {
  const [r1, r2, z, t] = [oturum(), oturum(), oturum('RAFSIZ'), oturum('RAF', { d: 108 })];
  const iptal = oturum('RAF', { status: 'CANCELLED' });
  await assert.rejects(birlestir.hesapla([r1, r1]), /en az iki/);
  await assert.rejects(birlestir.hesapla([r1, z]), /Raflı ve rafsız/);
  await assert.rejects(birlestir.hesapla([r1, t]), /Farklı depo/);
  await assert.rejects(birlestir.hesapla([r1, iptal]), /iptal/);
  await assert.rejects(birlestir.hesapla([r1, 'yok']), /bulunamadı/);
  assert.strictEqual((await birlestir.hesapla([r1, r2])).urunler.length, 0);
});

// Sayı sınırı (20) kalktı (Ortaş, 2026-12-29): bir günde onlarca parça sayım açılıyor.
test('sayım sayısına sınır yok: 45 sayım tek sonuçta, tek fişle düzeltilir', async () => {
  stok[1]['129'] = 100; stok[1]['130'] = 7;
  const ids = Array.from({ length: 45 }, () => oturum());
  ids.forEach((id, i) => { rafta('129', `R-${i}`, 2); say(id, i % 2 ? 'sefa' : 'batuhan', `R-${i}`, [['129', 2]]); });
  await oku();
  const u = await urun(ids, '129');
  assert.deepStrictEqual([u.yerler.length, u.sayilan, u.fark, u.sayilmayanRaflar, u.kisiler], [45, 90, -10, [], ['batuhan', 'sefa']]);
  // Ekran hesabı parçalara bölünür; sonuç tek parça okunanla aynıdır.
  for (const dahil of [false, true]) {
    assert.deepStrictEqual(await birlestir.hesapla(ids, { dahil, parcali: true }), await birlestir.hesapla(ids, { dahil }));
  }
  const once = yazimlar.length;
  await duzelt(ids, ['129']);
  assert.strictEqual(yazimlar.length, once + 1);
  assert.strictEqual(stok[1]['129'], 90);
  assert.ok((await urun(ids, '129')).duzeltildi);
});

test('"sayılmayan ürünleri ekle": hiç sayılmamış ürün bir kez gelir, başka sayımın ürünü "yeniden sayılıyor" görünmez', async () => {
  stok[1]['131'] = 4; stok[1]['132'] = 5; rafta('131', 'KAT-1', 4);
  const [a, b] = [oturum(), oturum()];
  // Elle açılmış, 131'i sayacak ürün bazlı sayım: kaynağı yok, a ve b'nin yeniden sayımı değildir.
  const ayri = oturum(); db.run('INSERT INTO count_product(session_id, product_id) VALUES(?,?)', ayri, '131');
  say(a, 'sefa', 'KAT-3', [['132', 2]]); say(b, 'batuhan', 'KAT-2', [['132', 3]]); await oku();
  const l = (await birlestir.hesapla([a, b], { dahil: true })).urunler.filter((u) => u.productId === '131');
  assert.strictEqual(l.length, 1);
  assert.deepStrictEqual([l[0].sayilmadi, l[0].yenidenSayim, l[0].sayilmayanRaflar.map((r) => [kisa(r.shelf), r.qty])], [true, null, [['KAT-1', 4]]]);
  // Yalnız birinde karar verilmiş sayılmayan ürün kapanmış sayılmaz; ikisinde de varsa sayılır.
  const karar = (sid) => db.run("INSERT INTO count_karar(session_id, product_id, karar, sayilan, fark, note, at, kullanici) VALUES(?,'131','DUZELTME',0,0,'',?,'y')", sid, Date.now());
  karar(a);
  assert.strictEqual((await urun([a, b], '131', { dahil: true })).duzeltildi, false);
  karar(b);
  assert.strictEqual((await urun([a, b], '131', { dahil: true })).duzeltildi, true);
});

test('Vega hareketi ürün ürün saklanır: yeni sayım gelince yalnız değişen ürün sorulur', async () => {
  const [a, b, c] = [oturum(), oturum(), oturum()];
  const an = T0 + 3600 * 1000;
  for (const p of ['133', '134']) { stok[1][p] = p === '133' ? 13 : 10; rafta(p, 'KAT-3', 5); rafta(p, 'KAT-2', 5); }
  say(a, 'sefa', 'KAT-3', [['133', 5], ['134', 5]], { an }); hareket(1, '133', -1, 21);
  say(b, 'batuhan', 'KAT-2', [['133', 5], ['134', 5]], { an: an + 60000 }); await oku();
  const sorulan = [];
  const asil = vega.sayimHareketleri;
  vega.sayimHareketleri = (cfg, x) => { sorulan.push(x.stoknolar.map(String).sort()); return asil(cfg, x); };
  try {
    assert.match((await urun([a, b, c], '133')).nedenler.join(), /−1 hareket/);
    assert.strictEqual((await urun([a, b, c], '134')).kesin, true);
    assert.deepStrictEqual(sorulan, [['133', '134']], 'ikinci hesap Vega\'ya sormadı');
    rafta('134', 'KAT-1', 1); hareket(1, '134', -2, 21); hareket(1, '134', -3, 128);
    say(c, 'hamza', 'KAT-1', [['134', 1]], { an: an + 120000 });
    vega.sayimHareketleri = asil; await oku(); vega.sayimHareketleri = (cfg, x) => { sorulan.push(x.stoknolar.map(String).sort()); return asil(cfg, x); };
    assert.match((await urun([a, b, c], '134')).nedenler.join(), /−5 hareket/);
    assert.deepStrictEqual(sorulan.slice(1), [['134']]);
  } finally {
    vega.sayimHareketleri = asil;
  }
});

test('Excel: toplam ve ürün sayfası', async () => {
  const [a, b] = [oturum(), oturum()];
  stok[1]['128'] = 80; rafta('128', 'KAT-3', 30); rafta('128', 'KAT-2', 50);
  say(a, 'sefa', 'KAT-3', [['128', 30]]); say(b, 'batuhan', 'KAT-2', [['128', 49]]); await oku();
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await birlestir.excel(await birlestir.hesapla([a, b])));
  assert.deepStrictEqual(wb.worksheets.map((w) => w.name), ['Toplam', 'Ürünler']);
  assert.deepStrictEqual(wb.getWorksheet('Ürünler').getRow(2).values.slice(1, 10), ['K-128', 'Ürün 128', 'Adet', `${raf0('KAT-2')}: 49, ${raf0('KAT-3')}: 30`, 'batuhan, sefa', 79, 1, 80, 80]);
  assert.strictEqual(wb.getWorksheet('Ürünler').getRow(2).getCell(10).value, -1);
  assert.strictEqual(wb.getWorksheet('Ürünler').getRow(2).getCell(11).value, '1 eksik: hiçbir rafta kaydı yok');
});

// İsmail 2026-12-30: "2 sayıldıysa 3 eksik göstersin, hangi raflarda olduğunu açıklamasında belirtsin"; rafa kaldırılmayan var sayılamaz.
const kabulEt = (pid, q) => { belgeler = [...belgeler, { id: `F-${pid}`, no: `F-${pid}`, depo: 1, ts: T0 - 3600e3, type: '20', supplier: 'X', lines: [{ id: `F-${pid}-1`, productId: pid, accepted: q }] }]; };
const rafaKaldir = (pid, rafAd, q) => {
  const r = depo.islemler('T-x', 'x', [{ id: `b-${++n}`, type: 'PUTAWAY', createdAt: Date.now(), payload: { user: 'x', device: 'T-x', depot: 1, productId: pid, shelf: raf0(rafAd), qty: q } }], { sentAt: Date.now() });
  assert.ok(r[0].ok, r[0].error);
};

// Said 2027-01-02: raf kaydı ham stok değildir, Vega'nın bildiği ham stoktur. Vega 2 derken sayılmayan raftaki 3 eksik sayılmaz, rafı söylenir.
test('eksik Vega\'ya göredir: sayılmayan raftaki kayıt Vega\'da yoksa eksik değildir, varsa rafı yazılır', async () => {
  const [a, b] = [oturum(), oturum()];
  stok[1]['140'] = 2; rafta('140', 'KAT-9', 3);
  say(a, 'sefa', 'KAT-1', [['140', 2]]); say(b, 'batuhan', 'KAT-2', []); await oku();
  let u = await urun([a, b], '140');
  assert.deepStrictEqual([u.sayilan, u.eksik, u.vegaStock, u.fark, u.kesin], [2, 0, 2, 0, false]);
  assert.deepStrictEqual(u.aciklama, [`${raf0('KAT-9')} rafı sayılmadı; orada 3 görünüyor ama Vega stokunda karşılığı yok`]);
  stok[1]['140'] = 4; await oku();
  db.run("UPDATE count_urun SET durum='BEKLIYOR' WHERE product_id='140'"); await depo.sayimDondur();
  u = await urun([a, b], '140');
  assert.deepStrictEqual([u.eksik, u.fark, u.aciklama], [2, -2, [`2 eksik: ${raf0('KAT-9')} rafında görünüyor, o raf sayılmadı`]]);
  stok[1]['140'] = 2; await oku();
  db.run("UPDATE count_urun SET durum='BEKLIYOR' WHERE product_id='140'"); await depo.sayimDondur();
  // Raf boş sayılınca eksik kapanır.
  const c = oturum();
  say(c, 'sefa', 'KAT-9', []); await oku();
  u = await urun([a, b, c], '140');
  assert.deepStrictEqual([u.eksik, u.fark, u.kesin, u.aciklama], [0, 0, true, []]);
});

test('rafa kaldırılmayan mal eksik görünür, nedeni yazılır, kendiliğinden seçilmez; bilerek düzeltilirse görünen fark yazılır', async () => {
  const [a, b] = [oturum(), oturum()];
  stok[1]['141'] = 27; stok[1]['142'] = 9; stok[1]['143'] = 5;
  kabulEt('141', 25); kabulEt('142', 20); kabulEt('143', 2);
  say(a, 'sefa', 'KAT-1', [['141', 2], ['142', 1], ['143', 2]]); say(b, 'batuhan', 'KAT-2', []); await oku();
  const o = await birlestir.hesapla([a, b]);
  const al = (pid) => { const u = o.urunler.find((x) => x.productId === pid); return [u.eksik, u.fark, u.kesin, u.aciklama]; };
  assert.deepStrictEqual(al('141'), [25, -25, false, ['25 eksik: 25 adet ürün rafa kaldırılmalı']]);
  assert.deepStrictEqual(al('142'), [8, -8, false, ['8 eksik: 8 adet ürün rafa kaldırılmalı (kayıtta 20 bekliyor, Vega stokuna uymuyor)']]);
  assert.deepStrictEqual(al('143'), [3, -3, false, ['2 eksik: 2 adet ürün rafa kaldırılmalı', '1 eksik: hiçbir rafta kaydı yok']]);
  assert.deepStrictEqual([o.toplam.eksikUrun, o.toplam.eksikAdet], [3, 36]);
  await duzelt([a, b], ['143']);
  assert.deepStrictEqual(yazimlar[yazimlar.length - 1].lines.map((l) => [l.stokno, l.fark]), [[143, -3]]);
  assert.strictEqual(stok[1]['143'], 2);
});

test('sayımdan sonra rafa kaldırılan mal eksikten düşer; kalan eksik görünür', async () => {
  const [a, b] = [oturum(), oturum()];
  stok[1]['144'] = 27; kabulEt('144', 25);
  say(a, 'sefa', 'KAT-1', [['144', 2]]); say(b, 'batuhan', 'KAT-2', []); await oku();
  rafaKaldir('144', 'KAT-1', 10); await oku();
  let u = await urun([a, b], '144');
  assert.deepStrictEqual([u.eksik, u.fark, u.kesin], [15, -15, false]);
  assert.deepStrictEqual(u.aciklama, ['15 eksik: 15 adet ürün rafa kaldırılmalı', '10 adet sayımdan sonra rafa kaldırıldı']);
  rafaKaldir('144', 'KAT-7', 15); await oku(); // sayılmamış rafa konsa da mal görüldü, eksik değildir
  u = await urun([a, b], '144');
  assert.deepStrictEqual([u.eksik, u.fark], [0, 0]);
});

test('sayımdan sonraki satış farka karışmaz ve açıklamada yazar', async () => {
  const [a, b] = [oturum(), oturum()];
  stok[1]['145'] = 10; const t = Date.now() - 60000;
  say(a, 'sefa', 'KAT-1', [['145', 10]], { an: t }); say(b, 'batuhan', 'KAT-2', [], { an: t });
  hareket(1, '145', -2, 21); await oku();
  const u = await urun([a, b], '145');
  assert.deepStrictEqual([u.vegaStock, u.eksik, u.fark, u.aciklama], [8, 0, 0, ['Sayımdan sonraki −2 hareket farka katılmadı']]);
});

// İsmail 2026-12-31: "ikinci sayımı yapıyoruz, stoğu düzelt toplu yok diğerindeki gibi".
test('tek sayımda toplu düzeltme: tek işlem, onayda ikinci kez yazılmaz, birlikte geri alınır', async () => {
  const [p1, p2, p3] = ['147', '148', '149'];
  stok[1][p1] = 5; stok[1][p2] = 1; stok[1][p3] = 3;
  rafta(p1, 'TOP-1', 5); rafta(p2, 'TOP-1', 1); rafta(p3, 'TOP-1', 3);
  const s = oturum();
  say(s, 'guner', 'TOP-1', [[p1, 2], [p2, 4], [p3, 3]]); await oku();
  const fark = () => Object.fromEntries(depo.sayimOzet(s).urunler.map((u) => [u.productId, u.fark]));
  assert.deepStrictEqual(fark(), { [p1]: -3, [p2]: 3, [p3]: 0 });
  yazimlar = [];
  // Ekrandaki fark eskidiyse ya da listede farksız ürün varsa hiçbir şey yazılmaz.
  await assert.rejects(birlestir.topluDuzelt(s, { urunler: [{ id: p1, fark: -3 }, { id: p2, fark: 2 }] }), /farkı değişti/);
  await assert.rejects(birlestir.topluDuzelt(s, { urunler: [{ id: p1, fark: -3 }, { id: p3, fark: 0 }] }), /fark yok/);
  await assert.rejects(birlestir.topluDuzelt(s, { urunler: [] }), /seçilmedi/);
  await assert.rejects(birlestir.topluDuzelt('YOK', { urunler: [{ id: p1, fark: -3 }] }), (e) => e.status === 404);
  assert.strictEqual(yazimlar.length, 0);

  const r = await birlestir.topluDuzelt(s, { urunler: [{ id: p1, fark: -3 }, { id: p2, fark: 3 }] });
  assert.deepStrictEqual([r.urun, r.docs.length, yazimlar.length], [2, 2, 1]);
  assert.deepStrictEqual([stok[1][p1], stok[1][p2]], [2, 4]);
  await assert.rejects(birlestir.topluDuzelt(s, { urunler: [{ id: p1, fark: -3 }] }), /zaten düzeltildi/);
  await assert.rejects(depo.sayimUrunDuzelt(s, p1), /zaten düzeltildi/);
  await oku();
  await depo.sayimOnayla(s, { vegaYaz: true });
  assert.deepStrictEqual([stok[1][p1], stok[1][p2]], [2, 4]);
  await assert.rejects(birlestir.topluDuzelt(s, { urunler: [{ id: p1, fark: -3 }] }), /onaylanmış/);
  assert.strictEqual(sonuc.hesapla().eksilen.find((k) => k.productId === p1).fark, -3);

  await depo.sayimGeriAl(s);
  const b = birlestir.gecmis().find((x) => x.id === r.id);
  assert.deepStrictEqual([b.sayimlar.map((x) => x.id), b.artan, b.eksilen], [[s], 3, 3]);
  await birlestir.geriAl(r.id);
  assert.deepStrictEqual([stok[1][p1], stok[1][p2]], [5, 1]);
  await oku();
  assert.deepStrictEqual(fark(), { [p1]: -3, [p2]: 3, [p3]: 0 });
});

test('yeniden sayım tek başına toplu düzeltilince asıl sayımın farkı da kapanır; ikinci kez yazılmaz', async () => {
  const p = '150';
  stok[1][p] = 6;
  rafta(p, 'TOP-2', 6);
  const a = oturum();
  say(a, 'ibrahim', 'TOP-2', [[p, 4]]); await oku();
  const y = depo.yenidenSayimAc(a, { urunler: [p] }).id;
  say(y, 'ibrahim', 'TOP-2', [[p, 5]]); await oku();
  await birlestir.topluDuzelt(y, { urunler: [{ id: p, fark: -1 }] });
  assert.strictEqual(stok[1][p], 5);
  await oku();
  assert.strictEqual(depo.sayimOzet(a).urunler[0].fark, 0);
  await depo.sayimOnayla(a, { vegaYaz: true });
  await depo.sayimOnayla(y, { vegaYaz: true });
  assert.strictEqual(stok[1][p], 5);
});

test('ürün bazlı sayımda sayılan raf, o sayımda olmayan ürün için sayılmış sayılmaz (hayalet fazla yok)', async () => {
  // Ortaş yedeği, 2027-01-02: BRM-20117 sayılan 8, Vega 8, fark +8 görünüyordu.
  stok[1]['151'] = 8; stok[1]['152'] = 1;
  rafta('151', 'HYL-1', 8); rafta('151', 'HYL-2', 8); rafta('152', 'HYL-2', 1);
  const a = oturum(); const b = oturum();
  db.run('INSERT INTO count_product(session_id, product_id) VALUES(?,?)', b, '152');
  say(a, 'ali', 'HYL-1', [['151', 8]]);
  say(b, 'veli', 'HYL-2', [['152', 1]]);
  await oku();
  const o = await birlestir.hesapla([a, b]);
  const x = o.urunler.find((y) => y.productId === '151');
  assert.deepStrictEqual([x.sayilan, x.fark, x.kesin, x.sayilmayanRaflar.map((r) => kisa(r.shelf))], [8, 0, false, ['HYL-2']]);
});

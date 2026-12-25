// Raf adresi değişen her işlem Vega kartının raf alanını (Ortaş KOD10) da değiştirir (Said, 2026-12-25). Vega yazımı sahtedir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-adresvega-'));
const config = require('../server/config');
const db = require('../server/db');
const vega = require('../server/vega');
const depo = require('../server/depo');
const iceaktar = require('../server/iceaktar');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 }, rafAdresi: { alan: 'KOD10', depo: 1, yaz: true } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

let uzunluk = 50;
vega.kartAlanUzunluk = async () => uzunluk;
vega.kartAlanYaz = async (cfg, alan, satirlar, bitti) => { bitti(satirlar); return satirlar.length; };

depo._goruntuKur({
  surum: 2,
  at: Date.now(),
  depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
  products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '102', code: 'HF-0310', name: 'Hava filtresi', unit: 'Adet' },
  ],
  stock: { 1: { 101: 40, 102: 10 } },
  moved: [],
  barcodes: {},
  receipts: [],
});
depo.goruntu().rafAlan = 'KOD10';

const RAF = ['KAT-1', 'KAT-2', 'KAT-3', 'KAT-4', 'ZEMIN-1'];
for (const r of RAF) depo.rafEkle(1, r);

let n = 0;
const op = (type, payload, createdAt = Date.now() + ++n * 1000) => ({ id: `av-${++n}`, type, createdAt, payload: { user: 'ali', device: 'TRM-01', depot: 1, ...payload } });
const yap = (...ops) => {
  const r = depo.islemler('TRM-01', 'ali', ops);
  assert.ok(r.every((x) => x.ok), JSON.stringify(r));
};
/** Vega kartındaki raf alanı, yazma bittikten sonra. */
const kart = async (id = '101') => {
  await depo.vegaRafYaz();
  return depo.goruntu().products.find((p) => p.id === id).raf || '';
};
const sifirla = () => {
  for (const t of ['product_home', 'location', 'movement', 'count_line', 'count_shelf', 'count_urun', 'count_session', 'op']) db.run(`DELETE FROM ${t}`);
  uzunluk = 50;
};
const sayimAc = (id) => db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,'Kat sayımı',0,'GENEL','OPEN','ADMIN',?,1)", id, `SAY-${id}`, Date.now());
const say = (sid, shelf, counted) => op('COUNT_SUBMIT', { sessionId: sid, no: `SAY-${sid}`, shelves: [shelf], lines: counted ? [{ shelf, productId: '101', system: 0, counted }] : [] });

test('sayım: listede başka adresi olan ürün sayıldığı rafın adresini de alır; rafta yok sayılınca o adres karttan kalkar', async () => {
  sifirla();
  depo.zimmetEkle(1, '101', 'KAT-1', 'IMPORT');
  assert.strictEqual(await kart(), 'KAT-1');
  sayimAc('S1');
  yap(say('S1', 'KAT-3', 30));
  assert.strictEqual(await kart(), 'KAT-1, KAT-3');
  yap(say('S1', 'ZEMIN-1', 49));
  assert.strictEqual(await kart(), 'KAT-1, KAT-3, ZEMIN-1');
  sayimAc('S2');
  yap(say('S2', 'KAT-3', 0));
  assert.strictEqual(await kart(), 'KAT-1, ZEMIN-1', 'KAT-3 boş sayıldı; KAT-1 hiç sayılmadı, orada mal olabilir, liste adresi kalır');
});

test('boşalan rafın adresi Excel ya da elle verilmiş olsa da kalkar, mal yeniden konunca geri yazılır; öteki depodaki liste kopyası da kalkar', async () => {
  sifirla();
  for (const d of [1, 108]) for (const r of ['KAT-1', 'KAT-4']) depo.zimmetEkle(d, '101', r, 'IMPORT');
  yap(op('PUTAWAY', { productId: '101', shelf: 'KAT-1', qty: 5 }));
  yap(op('TRANSFER', { productId: '101', from: 'KAT-1', to: 'KAT-2', qty: 2 }));
  assert.strictEqual(await kart(), 'KAT-1, KAT-2, KAT-4', 'KAT-1 boşalmadı');
  yap(op('TRANSFER', { productId: '101', from: 'KAT-1', to: 'KAT-2', qty: 3 }));
  assert.strictEqual(await kart(), 'KAT-2, KAT-4', 'KAT-1 boşaldı; hiç dolu görünmeyen KAT-4 kalır');
  assert.strictEqual(depo.zimmetler(108, '101').length, 1);
  yap(op('PICK', { productId: '101', shelf: 'KAT-2', qty: 5 }));
  assert.strictEqual(await kart(), 'KAT-4');
  // Programda stoğu görünmeyen raftan alma: raf boşaldı sayılmaz.
  yap(op('PICK', { productId: '101', shelf: 'KAT-4', qty: 1 }));
  assert.strictEqual(await kart(), 'KAT-4');
  yap(op('PUTAWAY', { productId: '101', shelf: 'KAT-1', qty: 1 }));
  assert.strictEqual(await kart(), 'KAT-1, KAT-4', 'yeniden konunca geri yazılır');
  // Sayımda 0 sayılan raf.
  depo.zimmetEkle(1, '101', 'KAT-3', 'ADMIN');
  depo.miktarAyarla(1, '101', 'KAT-3', 2, { kind: 'ADJUST' });
  sayimAc('S3');
  yap(say('S3', 'KAT-3', 0));
  assert.strictEqual(await kart(), 'KAT-1, KAT-4');
  // Yanlış rafa kaldırma geri alınınca eski liste adresi yerinde kalır.
  yap(op('PUTAWAY', { productId: '101', shelf: 'KAT-4', qty: 1 }));
  depo.rafaKaldirmaGeriAl(db.get("SELECT MAX(id) AS id FROM movement WHERE kind='PUTAWAY' AND shelf='KAT-4'").id);
  assert.strictEqual(await kart(), 'KAT-1, KAT-4');
  // Yönetici taşıması, adres kaynağıyla geçer; öteki depodaki kopya da gider.
  depo.tasi(1, '101', 'KAT-1', 'ZEMIN-1', null, { zimmetTasi: true });
  assert.strictEqual(await kart(), 'KAT-4, ZEMIN-1');
});

test('terminal işlemleri: rafa kaldırma, transfer, raf düzenleme ve raftan alma kartı günceller', async () => {
  sifirla();
  yap(op('PUTAWAY', { productId: '101', shelf: 'KAT-1', qty: 5 }));
  assert.strictEqual(await kart(), 'KAT-1');
  yap(op('TRANSFER', { productId: '101', from: 'KAT-1', to: 'KAT-2', qty: 5 }));
  assert.strictEqual(await kart(), 'KAT-2');
  yap(op('SHELF_ARRANGE', { no: 'RD-1', shelves: ['KAT-4'], keepOthers: true, lines: [{ shelf: 'KAT-4', productId: '101', system: 0, counted: 2 }] }));
  assert.strictEqual(await kart(), 'KAT-2, KAT-4');
  yap(op('PICK', { productId: '101', shelf: 'KAT-2', qty: 5 }));
  assert.strictEqual(await kart(), 'KAT-4');
  yap(op('HOME_REMOVE', { productId: '101', shelf: 'KAT-4' }));
  assert.strictEqual(await kart(), '');
});

test('yönetici ekranı: miktar düzeltme, taşıma ve Excel miktar aktarımı kartı günceller', async () => {
  sifirla();
  depo.miktarDuzelt(1, '101', 'KAT-1', 6);
  assert.strictEqual(await kart(), 'KAT-1');
  depo.tasi(1, '101', 'KAT-1', 'KAT-2', 2);
  assert.strictEqual(await kart(), 'KAT-1, KAT-2', 'kısmi taşımada iki rafta da mal var');
  depo.tasi(1, '101', 'KAT-1', 'KAT-2');
  assert.strictEqual(await kart(), 'KAT-2', 'mal konduğu için verilen adres raf boşalınca kalkar');
  depo.zimmetEkle(1, '101', 'KAT-4', 'ADMIN');
  depo.miktarDuzelt(1, '101', 'KAT-4', 1);
  depo.tasi(1, '101', 'KAT-4', 'KAT-3');
  assert.strictEqual(await kart(), 'KAT-2, KAT-3', 'elle verilen adres de raf boşalınca kalkar');
  depo.miktarDuzelt(1, '101', 'KAT-3', 0);
  assert.strictEqual(await kart(), 'KAT-2');
  iceaktar.uygula({ satirlar: [{ satir: 1, depo: 1, raf: 'ZEMIN-1', bolge: '', not: '', productId: '102', qty: 9 }] });
  assert.strictEqual(await kart('102'), 'ZEMIN-1');
  assert.strictEqual(depo.zimmetler(1, '102')[0].source, 'TERMINAL', 'liste adresi (IMPORT) sayılmaz: öteki depo kopyaları ve paket listesi etkilenmez');
});

test('adresler alana sığmazsa malın durduğu raf önce yazılır; sığıyorsa sıra değişmez', async () => {
  sifirla();
  for (const r of ['KAT-1', 'KAT-2', 'KAT-4']) depo.zimmetEkle(1, '101', r, 'IMPORT');
  yap(op('PUTAWAY', { productId: '101', shelf: 'ZEMIN-1', qty: 3 }));
  assert.strictEqual(await kart(), 'KAT-1, KAT-2, KAT-4, ZEMIN-1');
  uzunluk = 16;
  depo.zimmetEkle(1, '101', 'KAT-3', 'IMPORT');
  assert.strictEqual(await kart(), 'ZEMIN-1, KAT-1');
});

test('açılışta bir kez: eskiden sayılıp adres almamış raflar tamamlanır; silinmiş adres ve boş raf geri gelmez', async () => {
  sifirla();
  for (const p of ['101', '102']) depo.zimmetEkle(1, p, 'KAT-1', 'IMPORT');
  db.tx(() => {
    depo.miktarAyarla(1, '101', 'KAT-3', 30, { kind: 'COUNT', ref: 'SAY-ESKI' });
    depo.miktarAyarla(1, '101', 'KAT-2', 4, { kind: 'COUNT', ref: 'SAY-ESKI' });
    depo.miktarAyarla(1, '101', 'KAT-2', 0, { kind: 'PICK' });
    depo.miktarAyarla(1, '102', 'KAT-3', 7, { kind: 'COUNT', ref: 'SAY-ESKI' });
  });
  db.run("INSERT INTO op(id, type, payload, device, user, created_at, received_at, ok) VALUES('av-sil','HOME_REMOVE',?, 'TRM-01','ali',1,1,1)", JSON.stringify({ productId: '102', shelf: 'KAT-3', depot: 1 }));
  db.run("DELETE FROM meta WHERE key='sayimAdres'");
  assert.strictEqual(depo.sayimAdresleri(), 1);
  assert.strictEqual(await kart(), 'KAT-1, KAT-3');
  assert.strictEqual(await kart('102'), 'KAT-1');
  assert.strictEqual(depo.sayimAdresleri(), 0, 'ikinci açılışta çalışmaz');
});

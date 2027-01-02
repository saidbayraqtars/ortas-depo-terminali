// Ürüne göre sayım: yapıştırılan kodların eksiksiz okunması (Ortaş İsmail, 2027-01-02).
const test = require('node:test');
const assert = require('node:assert');
const { coz } = require('../server/kodcoz');

const kart = (id, code, ek = {}) => ({ id: String(id), code, name: code, unit: 'ADET', ...ek });
const G = {
  products: [
    kart(1, 'İTHAL-90447274'), kart(2, 'KORE-351,27,050'), kart(3, 'WONDER-18  45 066'), kart(4, 'KAP-75311-1A740'),
    kart(5, 'DEPO-214-1559R-UE'), kart(6, 'DEPO-214-1559R-UE', { pasif: true }),
    kart(7, 'IKIZ-1'), kart(8, 'IKIZ-1'),
    kart(9, 'AB-12.34'), kart(10, 'AB-1234'), kart(11, 'BANDO-12,5x750'), kart(12, 'ARCO-PTTO40860HG\u00a0050'),
  ],
  barcodes: { 4: ['8690001'] },
};
const ids = (metin, stoklu) => coz(G, metin, stoklu).idler;

test('her kart kendi koduyla bulunur, küçük harf ve I ile de', () => {
  for (const p of G.products) assert.ok(ids(p.code).length, p.code);
  assert.deepEqual(ids('ITHAL-90447274'), ['1']);
  assert.deepEqual(ids('ithal-90447274'), ['1']);
});

test('virgüllü kod bölünmez, virgülle ayrılmış liste bölünür', () => {
  assert.deepEqual(ids('KORE-351,27,050'), ['2']);
  assert.deepEqual(ids('KAP-75311-1A740, BANDO-12,5x750'), ['4']);
  assert.deepEqual(ids('KAP-75311-1A740;İTHAL-90447274'), ['4', '1']);
  assert.deepEqual(coz(G, 'KAP-75311-1A740,YOK-9').bulunamayan, ['YOK-9']);
});

test('boşluk, tırnak, görünmez karakter, barkod ve Excel sütunları', () => {
  assert.deepEqual(ids('WONDER-18 45 066'), ['3']);
  assert.deepEqual(ids('"KAP-75311-1A740"\r\n\u200bİTHAL-90447274 \r\n'), ['4', '1']);
  assert.deepEqual(ids('ARCO-PTTO40860HG 050'), ['12']);
  assert.deepEqual(ids('8690001'), ['4']);
  assert.deepEqual(ids('KAP-75311-1A740\tİTHAL-90447274'), ['4', '1']);
});

test('aynı kod iki kartta: pasif değil, stoklu olan alınır; ayrılamıyorsa ikisi de girer', () => {
  assert.deepEqual(ids('DEPO-214-1559R-UE'), ['5']);
  assert.deepEqual(ids('IKIZ-1', (id) => id === '7'), ['7']);
  assert.deepEqual(ids('IKIZ-1'), ['7', '8']);
});

test('yazımı farklı kod yalnız tek karta uyuyorsa alınır ve söylenir', () => {
  const c = coz(G, 'KAP 75311 1A740');
  assert.deepEqual(c.idler, ['4']);
  assert.deepEqual(c.yakin, [{ girdi: 'KAP 75311 1A740', kod: 'KAP-75311-1A740' }]);
  // AB-12.34 ile AB-1234 ayrı ürün: tahmin edilmez.
  assert.deepEqual(coz(G, 'AB 12 34').bulunamayan, ['AB 12 34']);
  assert.deepEqual(ids('BANDO-125x750'), []);
});

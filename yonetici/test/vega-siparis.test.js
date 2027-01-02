// Vega sipariş okuma: SQL metni ve gruplama. Kurallar üç gerçek kopyada (Ortaş, Cazgır, Özdemirkaya) doğrulandı, vega.js başı.
const test = require('node:test');
const assert = require('node:assert');
const vega = require('../server/vega');

test('açık sipariş kalan miktardan bulunur; CONVERTED yalnız kısmi dahil değilken süzer', () => {
  const q = vega.siparisSorgusu({ FD: 'F0101D0020', onekAdet: 2, depoIds: [1, 108] });
  assert.match(q, /H\.MIKTAR - ISNULL\(G\.GIDEN,0\) > 0\.0001/);
  assert.match(q, /ISNULL\(B\.CONVERTED,0\) = 0/);
  assert.match(q, /B\.BELGENO LIKE @o0 OR B\.BELGENO LIKE @o1/);
  assert.match(q, /CASE WHEN ISNULL\(H\.DEPO,0\)<>0 THEN H\.DEPO ELSE B\.DEPO END IN \(1,108\)/);
  assert.match(q, /\[F0101D0020TBLALSIPARISLINKS\]/);
  assert.doesNotMatch(q, /SEVKEDILENMIKTAR/);
  const k = vega.siparisSorgusu({ FD: 'F0101D0020', kismiDahil: true });
  assert.doesNotMatch(k, /CONVERTED,0\) = 0/);
  assert.doesNotMatch(k, /LIKE/);
});

test('IND ile sorguda tarih ve önek süzgeci yok; eski Vega sütunu yoksa NULL okunur', () => {
  const q = vega.siparisSorgusu({ FD: 'F0101D0020', indAdet: 3, onekAdet: 1, kolon: new Set() });
  assert.match(q, /B\.IND IN \(@i0,@i1,@i2\)/);
  assert.doesNotMatch(q, /@bas/);
  assert.doesNotMatch(q, /LIKE/);
  assert.match(q, /NULL AS ALTNOT/);
  const t = vega.siparisSorgusu({ FD: 'F0101D0020', kolon: new Set(['ALTNOT', 'TESLIMTARIHI', 'EKACIKLAMA']) });
  assert.match(t, /B\.ALTNOT AS ALTNOT/);
  assert.match(t, /B\.EKACIKLAMA AS EKACIKLAMA/);
  // SQL Server sıralamada aynı sütunu iki kez kabul etmez; 3.9.1'e kadar "H.IND, H.IND" yazılıyordu ve sipariş hiç okunmuyordu.
  for (const s of [q, t]) {
    const sira = s.slice(s.lastIndexOf('ORDER BY') + 8).split(',').map((x) => x.trim());
    assert.strictEqual(new Set(sira).size, sira.length, sira.join(', '));
  }
});

test('sipariş notu: EKACIKLAMA not, ALTNOT sevk adresi; boş "||" gösterilmez', () => {
  const not = (EKACIKLAMA, ALTNOT) => vega.siparisGrupla('F', [{ IND: 1, DEPO: 1, SATIR: 1, STOKNO: 301, MIKTAR: 1, GIDEN: 0, EKACIKLAMA, ALTNOT }])[0].aciklama;
  assert.strictEqual(not(null, '||'), '');
  assert.strictEqual(not(' Acil ', '||'), 'Acil');
  assert.strictEqual(not('', 'M12|Sanayi Sitesi|'), 'Sevk adresi: Sanayi Sitesi');
  assert.strictEqual(not('Acil', '|Sanayi Sitesi'), 'Acil · Sevk adresi: Sanayi Sitesi');
  assert.strictEqual(not(null, 'Kapıda ödeme'), 'Kapıda ödeme');
});

test('önek LIKE kaçışı: % _ [ harf olarak aranır', () => {
  assert.strictEqual(vega.likeOnek('BYS-'), 'BYS-%');
  assert.strictEqual(vega.likeOnek('A_1%'), 'A[_]1[%]%');
});

test('gruplama: bir siparişin satırları başka depolardaysa her depo ayrı sipariş olur, kalan istenen − giden', () => {
  const tarih = new Date('2026-03-01T10:00:00Z');
  const r = (SATIR, STOKNO, MIKTAR, GIDEN, DEPO) => ({ IND: 55, BELGENO: ' BYS-55 ', TARIH: tarih, FIRMANO: 9, FIRMAADI: 'Kuzey Filtre', CONVERTED: 1, ALTNOT: null, TESLIMTARIHI: null, SATIR, STOKNO, MALINCINSI: 'X', STOKKODU: 'K', MIKTAR, BIRIM: 'ADET', DEPO, GIDEN });
  const g = vega.siparisGrupla('F0101D0017', [r(1, 301, 5, 2, 1), r(2, 302, 2.5, 0, 108), r(3, 303, 1, 0, 1)]);
  assert.strictEqual(g.length, 2);
  const [a, b] = g;
  assert.strictEqual(a.ref, 'F0101D0017:55:1');
  assert.strictEqual(a.no, 'BYS-55');
  assert.strictEqual(a.kismi, true);
  assert.strictEqual(a.tarih, tarih.getTime());
  assert.deepStrictEqual(a.satirlar.map((l) => [l.ref, l.stokno, l.kalan]), [['1', '301', 3], ['3', '303', 1]]);
  assert.strictEqual(b.ref, 'F0101D0017:55:108');
  assert.strictEqual(b.satirlar[0].kalan, 2.5, 'kesirli miktar korunur');
});

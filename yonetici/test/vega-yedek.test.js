// Yedeğin Vega bölümü (Said, 2027-01-02): yedek dosyasına Vega'nın stok kayıtları ve fişleri konur, programın yazdıkları karşılaştırılır.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-vega-yedek-'));
const klasor = path.join(dir, 'yedekler');
const config = require('../server/config');
const db = require('../server/db');
const vega = require('../server/vega');
const sunucu = require('../server/index');
const donem = require('../server/donem');

const T = Date.parse('2026-12-20T10:00:00');
let port;
let ind = 1000;
let v;
const sifirla = () => {
  ind = 1000;
  v = { donemler: [{ ind: 20, yil: 2026, rol: 'aktif' }], birlesik: 0, hareket: [], belge: [], satir: [] };
  for (const t of ['count_session', 'count_line', 'count_karar', 'sayim_birlesim', 'transfer', 'transfer_line', 'vega_filigran']) db.run(`DELETE FROM ${t}`);
};
const h = (stokno, miktar, tip, ek = {}) => { const x = { donem: 20, ind: ++ind, stokno, depo: 108, miktar, tip, belge_ind: 1, tarih: '2026-12-20', zaman: '2026-12-20 10:00:00', ...ek }; v.hareket.push(x); return x.ind; };
let bno = 0;
/** Sayım + satır düzeltmesi + Vega'daki fişi. `vegada`: false ise fiş Vega'ya konmaz; `miktar`: fişteki miktar farklıysa. */
const duzelt = (stokno, once, fark, { sayilan = once + fark, status = 'APPROVED', vegada = true, miktar = fark, at = T } = {}) => {
  const n = ++bno;
  const sid = `S${n}`;
  const giris = fark > 0;
  const doc = { tip: giris ? 93 : 94, giris, ind: 500 + n, belgeNo: `T${n}`, firmaDonem: 'F0101D0020' };
  db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,'',1,'RAF',?,'ADMIN',?,108)", sid, `SAY-${n}`, status, at);
  db.run("INSERT INTO count_line(session_id, shelf, product_id, terminal_system, server_before, counted, user, device, submitted_at) VALUES(?,'R1',?,0,0,?,'a','T',?)", sid, String(stokno), sayilan, at);
  db.run("INSERT INTO count_karar(session_id, product_id, karar, sayilan, fark, belge, at) VALUES(?,?,'DUZELTME',?,?,?,?)", sid, String(stokno), sayilan, fark, JSON.stringify({ docs: [doc], lines: [{ stokno, once, hedef: once + fark, fark }] }), at);
  if (vegada) {
    v.belge.push({ donem: 20, tip: doc.tip, ind: doc.ind, belge_no: doc.belgeNo, depo: 108, aciklama: `Sayım SAY-${n} · K` });
    v.satir.push({ donem: 20, tip: doc.tip, belge_ind: doc.ind, stokno, miktar: Math.abs(miktar) });
    h(stokno, miktar, doc.tip, { belge_ind: doc.ind });
  }
  return doc;
};
const yedekle = async () => {
  const ad = sunucu.yedekAl('elle');
  const r = await sunucu.yedegeVegaEkle(ad);
  return { ad, r, satir: (p) => r.satirlar.filter((x) => x.stokno === p).map((x) => x.durum) };
};

test.before(async () => {
  vega.hazirMi = () => true;
  vega.goruntu = async () => { throw new Error('test'); };
  vega.yedekOku = async (cfg, alici) => {
    alici.bilgi('birlesik', v.birlesik);
    for (const x of v.donemler) alici.satir('vy_donem', x);
    for (const x of new Set(v.hareket.map((y) => y.stokno))) alici.satir('vy_kart', { ind: x, kod: `K-${x}` });
    for (const x of v.belge) alici.satir('vy_belge', x);
    for (const x of v.satir) alici.satir('vy_satir', x);
    for (const x of v.hareket) alici.satir('vy_hareket', x);
  };
  port = await sunucu.baslat({ veriKlasoru: dir, port: 0, host: '127.0.0.1', arayuz: dir });
  config.update({ yedek: { klasor, adet: 50 } });
});
test.beforeEach(sifirla);

test('yazılan fiş duruyor, sonraki satışla stok tutuyor: sorun yok, kayıtlar yedekte', async () => {
  h(1, 5, 20); duzelt(1, 5, 2); h(1, -3, 21);
  h(2, 9, 20); duzelt(2, 9, -4);
  const { ad, r } = await yedekle();
  assert.deepStrictEqual([r.hata, r.satir, r.urun, r.sorun, r.bak], [undefined, 2, 2, 0, 0]);
  const d = new DatabaseSync(path.join(klasor, ad), { readOnly: true });
  assert.strictEqual(d.prepare('SELECT COUNT(*) n FROM vy_hareket').get().n, 5);
  assert.strictEqual(d.prepare('SELECT miktar FROM vy_stok WHERE stokno=1 AND depo=108').get().miktar, 4);
  const s = d.prepare('SELECT * FROM vy_denetim WHERE stokno=1').get();
  assert.deepStrictEqual([s.kod, s.hedef, s.sonra, s.beklenen, s.vega, s.durum, s.aciklama], ['K-1', 7, -3, 4, 4, 'TAMAM', 'Satış faturası -3']);
  d.close();
  // Çalışan veritabanına Vega tablosu konmaz.
  assert.strictEqual(db.get("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'vy_%'").n, 0);
});

test('silinen fiş, değişen miktar ve geçmişe dönük kayıt bulunur', async () => {
  h(1, 5, 20); duzelt(1, 5, 2, { vegada: false });
  h(2, 5, 20); duzelt(2, 5, 2, { miktar: 3 });
  // Fiş yazıldıktan sonra önceki bir kayıt Vega'da değiştirilmiş: programın gördüğü 5 artık 4.
  h(3, 4, 20); duzelt(3, 5, 2);
  const { r, satir } = await yedekle();
  assert.deepStrictEqual([satir(1), satir(2), satir(3), r.sorun], [['FIS_YOK'], ['SATIR_FARKLI'], ['STOK_TUTMUYOR'], 3]);
});

test('aynı ürün iki kez yazıldıysa yalnız sonuncusu stokla karşılaştırılır', async () => {
  h(1, 5, 20); duzelt(1, 5, 2); h(1, -1, 21); duzelt(1, 6, 3);
  const { r } = await yedekle();
  assert.deepStrictEqual([r.satir, r.urun, r.sorun, r.bak], [2, 1, 0, 0]);
});

test('sayılandan farklı yazım: aradaki satış açıklıyorsa tamam, açıklamıyorsa bakılacak; iptal sayımın fişi de', async () => {
  h(1, 8, 20); h(2, 1, 20);
  db.run('INSERT INTO vega_filigran(at, ind) VALUES(?,?)', T - 1000, ind);
  h(1, -1, 21); duzelt(1, 7, 2, { sayilan: 10 }); // sayarken 10, sonra 1 satıldı: 9 yazıldı
  duzelt(2, 1, 1, { sayilan: 1 }); // sayılmayan raf var sayılmış: sayılan 1, yazılan 2
  h(3, 1, 20); duzelt(3, 1, 1, { status: 'CANCELLED' });
  const { r, satir } = await yedekle();
  assert.deepStrictEqual([satir(1), satir(2), satir(3), r.sorun, r.bak], [[], ['SAYIM_FARKLI'], ['IPTAL_SAYIM'], 0, 2]);
});

test('yıl devri: devredilen stok tutuyorsa tamam, devirden sonra eski yıla girilen satış söylenir', async () => {
  v.donemler = [{ ind: 21, yil: 2027, rol: 'aktif' }, { ind: 20, yil: 2026, rol: 'onceki' }];
  v.birlesik = 1;
  const y = (stokno, miktar, tip, tarih) => h(stokno, miktar, tip, { donem: 21, tarih });
  h(1, 5, 20); duzelt(1, 5, 2); y(1, 7, 32, '2026-12-31'); y(1, -1, 21, '2027-01-02');
  h(2, 5, 20); duzelt(2, 5, 2); // açılışı henüz yok: eski bakiyesiyle okunur
  h(3, 5, 20); duzelt(3, 5, 2); y(3, 7, 32, '2026-12-31'); h(3, -3, 21);
  const { r, satir } = await yedekle();
  assert.deepStrictEqual([satir(1), satir(2), satir(3), r.sorun], [[], [], ['STOK_TUTMUYOR'], 1]);
  assert.match(r.satirlar[0].aciklama, /2026 bakiyesi 4, devredilen 7/);
});

test('programda kaydı olmayan sayım fişi ve eksik transfer satırı bulunur', async () => {
  v.belge.push({ donem: 20, tip: 93, ind: 900, belge_no: 'T0900', depo: 108, aciklama: 'Sayım BRL-0099 (2 sayım)' }, { donem: 20, tip: 93, ind: 901, belge_no: 'T0901', depo: 1, aciklama: 'Elle sayım' });
  const t = (id, vind, no) => { db.run("INSERT INTO transfer(id, kind, from_depo, to_depo, durum, vega_ind, belge_no, created_at, firma_donem) VALUES(?,'SEND',1,108,'YAZILDI',?,?,?,'F0101D0020')", id, vind, no, T); db.run('INSERT INTO transfer_line(transfer_id, product_id, qty) VALUES(?,?,?)', id, '7', 2); };
  t('a', 700, 'Y1'); t('b', 701, 'Y2'); t('c', 702, 'Y3');
  for (const [i, no, q] of [[700, 'Y1', 2], [701, 'Y2', 1]]) { v.belge.push({ donem: 20, tip: 128, ind: i, belge_no: no }); h(7, -q, 128, { depo: 1, belge_ind: i }); h(7, q, 128, { depo: 111, belge_ind: i }); }
  const { r } = await yedekle();
  assert.deepStrictEqual(r.satirlar.map((x) => [x.belge_no, x.durum]).sort(), [['T0900', 'PROGRAMDA_YOK'], ['Y2', 'TRANSFER_DEGISMIS'], ['Y3', 'FIS_YOK']]);
  assert.strictEqual(r.transfer, 3);
});

test('sayımı programdan silinen fiş sorun sayılmaz', async () => {
  h(1, 5, 20); duzelt(1, 5, 2); duzelt(1, 7, -1);
  const c = await fetch(`http://127.0.0.1:${port}/yonetim/api/sayim-sil`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ depo: 108, beklenen: 2 }) });
  assert.deepStrictEqual([c.status, (await c.json()).fis], [200, 2]);
  const { r } = await yedekle();
  assert.deepStrictEqual([r.satir, r.sorun, r.bak], [0, 0, 0]);
});

test("Vega'ya ulaşılamazsa program yedeği sağlam kalır, neden yazılır", async () => {
  duzelt(1, 5, 2);
  const asil = vega.yedekOku;
  vega.yedekOku = async (cfg, alici) => { alici.satir('vy_donem', { ind: 20, yil: 2026, rol: 'aktif' }); throw new Error('bağlantı koptu'); };
  try {
    const { ad, r } = await yedekle();
    assert.strictEqual(r.hata, 'bağlantı koptu');
    const d = new DatabaseSync(path.join(klasor, ad), { readOnly: true });
    assert.strictEqual(d.prepare('SELECT COUNT(*) n FROM count_karar').get().n, 1);
    assert.deepStrictEqual(d.prepare('SELECT key, value FROM vy_bilgi').all().map((x) => [x.key, x.value]), [['hata', 'bağlantı koptu']]);
    assert.strictEqual(d.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='vy_hareket'").get().n, 0);
    d.close();
  } finally {
    vega.yedekOku = asil;
  }
});

test.after(async () => { await sunucu.durdur(); fs.rmSync(dir, { recursive: true, force: true }); });

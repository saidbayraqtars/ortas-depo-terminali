// Veri kaynağı katmanı (server/kaynak): sözleşme, yönlendirme, yetenek kapısı. Vega'sız; bağdaştırıcılar sahtedir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-kaynak-'));
const config = require('../server/config');
config.init(path.join(dir, 'config.json'));

const sozlesme = require('../server/kaynak/sozlesme');
const veriKaynagi = require('../server/kaynak');
const vegaBag = require('../server/kaynak/vega');
const vega = require('../server/vega');

/** Sözleşmenin bütün işlevlerini sağlayan sahte bağdaştırıcı; çağrıları `kayit`a yazar. */
function sahte(ad, yetenek = {}) {
  const kayit = [];
  const k = { ad, kayit };
  for (const f of sozlesme.TUM_ISLEVLER) k[f] = async (...a) => (kayit.push([f, ...a]), `${ad}:${f}`);
  k.hazirMi = (...a) => (kayit.push(['hazirMi', ...a]), true);
  k.yetenekler = () => ({ rafAlaniYaz: false, sayimFisi: false, transferFisi: false, siparis: false, cikisFisi: false, fatura: false, ...yetenek });
  return k;
}

test('varsayılan kaynak vega; ayar yoksa da vega sayılır', () => {
  assert.strictEqual(veriKaynagi.tur(config.load()), 'vega');
  assert.strictEqual(veriKaynagi.tur({}), 'vega');
  assert.strictEqual(config.load().kaynak.tur, 'vega');
});

test('Vega bağdaştırıcısı sözleşmedeki bütün işlevleri sağlar', () => {
  assert.doesNotThrow(() => sozlesme.dogrula(vegaBag));
  for (const f of sozlesme.TUM_ISLEVLER) assert.strictEqual(typeof vegaBag[f], 'function', f);
});

test('sözleşme: ad yoksa ya da işlev eksikse doğrulama hata verir', () => {
  assert.throws(() => sozlesme.dogrula({}), /ad/);
  const eksik = sahte('x');
  delete eksik.sayimYaz;
  assert.throws(() => sozlesme.dogrula(eksik), /eksik işlev: sayimYaz/);
});

test('sözleşme: yetenek haritası yalnız bilinen işlev ve yetenek adları içerir', () => {
  for (const [f, y] of Object.entries(sozlesme.YETENEK_ISLEVI)) {
    assert.ok(sozlesme.CFGLI.includes(f), `işlev tanımsız: ${f}`);
    assert.ok(sozlesme.YETENEKLER.includes(y), `yetenek tanımsız: ${y}`);
  }
});

test('çekirdek ile Vega arasında yalnız bağdaştırıcı var: depo, transfer ve index vega.js\'i doğrudan çağırmaz', () => {
  for (const f of ['depo.js', 'transfer.js', 'index.js']) {
    const kod = fs.readFileSync(path.join(__dirname, '..', 'server', f), 'utf8');
    assert.ok(!/require\(['"]\.\/vega['"]\)/.test(kod), `${f} vega.js'i doğrudan yüklüyor`);
    assert.ok(!/(?<![\w.])vega\.[a-zA-Z]+\(/.test(kod), `${f} vega.* çağırıyor`);
  }
});

test('yönlendirme: Vega bağdaştırıcısı çağrıyı vega.js\'e iletir; vega.js değiştirilirse görür (test yamaları çalışır)', async () => {
  const eski = vega.sayimYaz;
  let gelen = null;
  vega.sayimYaz = async (...a) => ((gelen = a), 'tamam');
  try {
    const cfg = config.load();
    assert.strictEqual(await veriKaynagi.sayimYaz(cfg, [{ x: 1 }], { depo: 1 }), 'tamam');
    assert.deepStrictEqual(gelen, [cfg, [{ x: 1 }], { depo: 1 }]);
  } finally {
    vega.sayimYaz = eski;
  }
});

test('bağlantı işleri (hazirMi) ilk argüman olarak bağlantı ayarını alır', () => {
  assert.strictEqual(veriKaynagi.hazirMi({ server: 's', user: 'u', firma: 101 }), true);
  assert.strictEqual(veriKaynagi.hazirMi({ server: '', user: 'u', firma: 101 }), false);
});

test('bilinmeyen kaynak türü açık hata verir', () => {
  assert.throws(() => veriKaynagi.al({ kaynak: { tur: 'arcteknik' } }), /"arcteknik" bu sürümde yok/);
  assert.throws(() => veriKaynagi.al({ kaynak: { tur: 'x' } }), (e) => e.status === 400);
});

test('Vega sipariş okumayı bildirir; çıkış fişi ve fatura yazımı henüz kapalı, çağrı destekYok verir', async () => {
  const cfg = config.load();
  const y = veriKaynagi.yetenekler(cfg);
  assert.deepStrictEqual(y, { rafAlaniYaz: true, sayimFisi: true, transferFisi: true, siparis: true, cikisFisi: false, fatura: false });
  for (const is of ['cikisYaz', 'cikisGeriAl']) {
    await assert.rejects(veriKaynagi[is](cfg), (e) => e.kod === 'KAYNAK_DESTEK_YOK' && e.status === 501, is);
  }
});

test('yetenek kapısı: kapalı yeteneğin işlevi bağdaştırıcıya hiç ulaşmaz, açık olan ulaşır', async () => {
  // Kaynak kaydına dışarıdan erişim yok; aynı kapıyı Vega bağdaştırıcısının yeteneklerini yamayarak sınarız.
  const eskiYet = vegaBag.yetenekler;
  const eskiTransfer = vega.transferYaz;
  let cagri = 0;
  vega.transferYaz = async () => (cagri++, 'yazildi');
  vegaBag.yetenekler = () => ({ rafAlaniYaz: true, sayimFisi: true, transferFisi: false, siparis: false, cikisFisi: false, fatura: false });
  try {
    await assert.rejects(veriKaynagi.transferYaz(config.load(), {}), (e) => e.kod === 'KAYNAK_DESTEK_YOK');
    assert.strictEqual(cagri, 0, 'kapalı yetenekte vega.js çağrılmadı');
    vegaBag.yetenekler = () => ({ rafAlaniYaz: true, sayimFisi: true, transferFisi: true, siparis: false, cikisFisi: false, fatura: false });
    assert.strictEqual(await veriKaynagi.transferYaz(config.load(), {}), 'yazildi');
    assert.strictEqual(cagri, 1);
  } finally {
    vegaBag.yetenekler = eskiYet;
    vega.transferYaz = eskiTransfer;
  }
});

test('yetenek kapısı olmayan işler (okuma) her zaman bağdaştırıcıya gider', async () => {
  const eski = vega.goruntu;
  vega.goruntu = async () => ({ ok: 1 });
  try {
    assert.deepStrictEqual(await veriKaynagi.goruntu(config.load(), null, { tam: true }), { ok: 1 });
  } finally {
    vega.goruntu = eski;
  }
});

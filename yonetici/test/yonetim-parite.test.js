// Parite (Aşama 3): 2.5.2'de çalışan ama başka testin kapsamadığı yönetici davranışları: etiket, yönetici parolası,
// cihaz yönetimi ve QR, istemci hata raporu, APK/kur sayfaları. Vega'sız.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-yonetim-parite-'));
const sunucu = require('../server/index');
const config = require('../server/config');
const etiket = require('../server/etiket');

let port;
test.before(async () => {
  // Boş APK klasörü: bu makinede gerçek APK olsa da "kurulumda APK yok" davranışı sınanır.
  port = await sunucu.baslat({ veriKlasoru: dir, apkKlasoru: path.join(dir, 'apk-yok'), port: 0, host: '127.0.0.1', arayuz: dir });
});
test.after(async () => {
  await sunucu.durdur();
});

const U = () => `http://127.0.0.1:${port}`;
const yon = async (yol, { yontem = 'GET', govde, belirtec } = {}) => {
  const baslik = { 'Content-Type': 'application/json' };
  if (belirtec) baslik['X-Yonetici'] = belirtec;
  const r = await fetch(`${U()}/yonetim/api${yol}`, { method: yontem, headers: baslik, body: govde === undefined ? undefined : JSON.stringify(govde) });
  const tur = r.headers.get('content-type') || '';
  return { durum: r.status, govde: tur.includes('json') ? await r.json() : await r.text() };
};

// ---- Etiket ----------------------------------------------------------------------------------

test('etiket: sekiz biçim, A4 ızgarası sayfaya doğru sayıda etiket sığdırır, EAN doğrulaması', () => {
  assert.deepStrictEqual(Object.keys(etiket.BICIM), ['y-100x50', 'y-80x50', 'y-60x40', 'y-58x40', 'y-40x58', 'y-50x30', 'y-40x30', 'a4-3x8', 'a4-2x5', 'a4-1x4']);
  assert.strictEqual(etiket.eanGecerli('4006381333931'), true);
  assert.strictEqual(etiket.eanGecerli('4006381333932'), false);
  assert.strictEqual(etiket.eanGecerli('96385074'), true);
  assert.strictEqual(etiket.eanGecerli('12345'), false);
  const raflar = Array.from({ length: 50 }, (_, i) => ({ code: `A-${i}`, zone: 'A' }));
  const a4 = etiket.sayfa({ tur: 'raf', ogeler: raflar, bicim: 'a4-3x8' });
  assert.strictEqual(a4.etiket, 50);
  assert.strictEqual((a4.html.match(/class="s"/g) || []).length, 3, '24 etiketlik sayfada 50 etiket 3 sayfa');
  assert.deepStrictEqual(a4.sayfa, { w: 210, h: 297 });
  const rulo = etiket.sayfa({ tur: 'raf', ogeler: raflar.slice(0, 3), bicim: 'y-60x40', adet: 2 });
  assert.strictEqual(rulo.etiket, 6);
  assert.strictEqual((rulo.html.match(/class="s"/g) || []).length, 6, 'rulo yazıcıda her etiket ayrı sayfa');
  assert.deepStrictEqual(rulo.sayfa, { w: 60, h: 40 });
});

test('etiket: bilinmeyen biçim 60×40\'a düşer, adet 1-500 arasına sıkışır, HTML kaçırılır', () => {
  const o = [{ name: 'Yağ <b>filtresi</b> & "tam"', code: 'YF-1', barcodes: ['4006381333931'] }];
  const s = etiket.sayfa({ tur: 'urun', ogeler: o, bicim: 'yok', adet: 99999 });
  assert.deepStrictEqual(s.sayfa, { w: 60, h: 40 });
  assert.strictEqual(s.etiket, 500);
  assert.ok(s.html.includes('Yağ &lt;b&gt;filtresi&lt;/b&gt; &amp; &quot;tam&quot;'));
  assert.ok(!s.html.includes('<b>filtresi'));
  assert.strictEqual(etiket.sayfa({ tur: 'urun', ogeler: o, adet: 0 }).etiket, 1);
});

test('etiket: geçerli EAN-13 EAN olarak, diğer kodlar Code 128 basılır; Türkçe harfli kod da basılır, boş kod barkodsuz kalır', () => {
  const ean = etiket.barkod('4006381333931');
  const c128 = etiket.barkod('YF-1');
  assert.ok(ean.startsWith('<svg') && c128.startsWith('<svg'));
  assert.notStrictEqual(ean, c128);
  assert.ok(etiket.barkod('ĞÜŞ').startsWith('<svg'), 'Türkçe harfli raf kodu da barkod olur');
  assert.strictEqual(etiket.barkod(''), '', 'boş kodda barkod yok, etiket yine de üretilir');
  assert.ok(etiket.sayfa({ tur: 'raf', ogeler: [{ code: 'ĞÜŞ' }], bicim: 'y-60x40' }).html.includes('ĞÜŞ'));
  assert.ok(etiket.sayfa({ tur: 'raf', ogeler: [{ code: '' }], bicim: 'y-60x40' }).html.includes('class="e"'));
});

test('etiket önizleme ucu: raf etiketi HTML verir, boş seçim 400, bilinmeyen ürün 404; biçim listesi 10 biçim', async () => {
  let r = await yon('/etiket/onizle', { yontem: 'POST', govde: { tur: 'raf', kodlar: ['A-01-1'], bicim: 'y-100x50' } });
  assert.strictEqual(r.durum, 200);
  assert.ok(r.govde.html.includes('A-01-1'));
  assert.deepStrictEqual(r.govde.sayfa, { w: 100, h: 50 });
  r = await yon('/etiket/onizle', { yontem: 'POST', govde: { tur: 'raf', kodlar: [] } });
  assert.strictEqual(r.durum, 400);
  assert.match(r.govde.error, /raf ya da ürün seçin/);
  r = await yon('/etiket/onizle', { yontem: 'POST', govde: { tur: 'urun', urunler: ['yok'] } });
  assert.strictEqual(r.durum, 404);
  r = await yon('/etiket/bicimler');
  assert.strictEqual(r.govde.bicimler.length, 10);
  assert.strictEqual(r.govde.yazdirabilir, false, 'masaüstü kabuğu yokken yazdırma kapalı');
});

test('etiket yazdırma: masaüstü kabuğu yoksa yönetici ve terminal isteği 503 ile açıkça reddedilir', async () => {
  const r = await yon('/etiket/yazdir', { yontem: 'POST', govde: { tur: 'raf', kodlar: ['A-01-1'] } });
  assert.strictEqual(r.durum, 503);
  assert.match(r.govde.error, /yazıcıya erişim yok/);
});

// ---- Cihazlar --------------------------------------------------------------------------------

test('cihaz: ekle (12 karakter anahtar), ad zorunlu, kapat/aç, ad değiştir, sil; kapalı ve silinen cihaz 401 alır', async () => {
  let r = await yon('/cihazlar', { yontem: 'POST', govde: { name: '  ' } });
  assert.strictEqual(r.durum, 400);
  r = await yon('/cihazlar', { yontem: 'POST', govde: { name: 'TRM-77' } });
  assert.strictEqual(r.durum, 200);
  assert.match(r.govde.key, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const { id, key } = r.govde;
  const ping = async () => (await fetch(`${U()}/api/locks`, { headers: { 'X-Device-Key': key } })).status;
  assert.strictEqual(await ping(), 200);
  await yon(`/cihaz/${id}`, { yontem: 'PUT', govde: { active: false } });
  assert.strictEqual(await ping(), 401, 'kapatılan cihaz içeri giremez');
  await yon(`/cihaz/${id}`, { yontem: 'PUT', govde: { active: true, name: 'TRM-78' } });
  assert.strictEqual(await ping(), 200);
  assert.strictEqual((await yon('/cihazlar')).govde.find((c) => c.id === id).name, 'TRM-78');
  await yon(`/cihaz/${id}`, { yontem: 'DELETE' });
  assert.strictEqual(await ping(), 401, 'silinen cihaz içeri giremez');
  assert.ok(!(await yon('/cihazlar')).govde.some((c) => c.id === id));
});

test('cihaz QR: terminalin okuduğu metin ORTASDEPO|adres|anahtar|ad; geçersiz adres 400, olmayan cihaz 404', async () => {
  const { id, key } = (await yon('/cihazlar', { yontem: 'POST', govde: { name: 'TRM-QR' } })).govde;
  let r = await yon(`/cihaz/${id}/qr?ip=10.0.0.5`);
  assert.strictEqual(r.durum, 200);
  assert.strictEqual(r.govde.metin, `ORTASDEPO|http://10.0.0.5:${config.load().port}|${key}|TRM-QR`);
  assert.ok(r.govde.qr.startsWith('data:image/png') && r.govde.apkQr.startsWith('data:image/png'));
  r = await yon(`/cihaz/${id}/qr?url=${encodeURIComponent('http://kopru.local:5481')}`);
  assert.strictEqual(r.govde.metin, `ORTASDEPO|http://kopru.local:5481|${key}|TRM-QR`);
  assert.strictEqual((await yon(`/cihaz/${id}/qr?url=${encodeURIComponent('javascript:alert(1)')}`)).durum, 400);
  assert.strictEqual((await yon('/cihaz/99999/qr')).durum, 404);
});

// ---- İstemci hata raporu, APK ----------------------------------------------------------------

test('arayüz hata raporu kabul edilir (günlüğe düşer), boş gövde de çökertmez', async () => {
  let r = await yon('/istemci-hata', { yontem: 'POST', govde: { mesaj: 'x', yigin: 'y', yol: '/raflar' } });
  assert.deepStrictEqual(r.govde, { ok: true });
  r = await yon('/istemci-hata', { yontem: 'POST', govde: {} });
  assert.strictEqual(r.durum, 200);
});

test('APK yoksa /apk 404, /kur indirme sayfası yine açılır', async () => {
  const a = await fetch(`${U()}/apk`);
  assert.strictEqual(a.status, 404);
  assert.match((await a.json()).error, /APK bu kurulumda yok/);
  const k = await fetch(`${U()}/kur`);
  assert.strictEqual(k.status, 200);
  assert.match(await k.text(), /Ortaş Depo Terminali/);
});

// ---- Yönetici parolası (en sonda: parola konunca sonraki istekler oturum ister) ---------------

test('yönetici parolası: kısa parola reddedilir; konunca oturumsuz istek 401; yanlış parola 401; doğru parola belirteç verir; çıkış belirteci kapatır; yerelden kaldırılır', async () => {
  let r = await yon('/ayarlar', { yontem: 'PUT', govde: { yoneticiParola: 'abc' } });
  assert.strictEqual(r.durum, 400);
  assert.match(r.govde.error, /en az 4 karakter/);
  assert.deepStrictEqual((await yon('/oturum')).govde, { gerekli: false, girildi: true, parolaVar: false });

  r = await yon('/ayarlar', { yontem: 'PUT', govde: { yoneticiParola: 'sir1234' } });
  assert.strictEqual(r.durum, 200);
  assert.ok(config.load().yoneticiParola.includes(':'), 'parola özet olarak saklanır');
  assert.ok(!JSON.stringify(config.publicView()).includes('sir1234'));

  assert.strictEqual((await yon('/durum')).durum, 401);
  assert.deepStrictEqual((await yon('/oturum')).govde, { gerekli: true, girildi: false, parolaVar: true });
  assert.strictEqual((await yon('/oturum', { yontem: 'POST', govde: { parola: 'yanlis' } })).durum, 401);

  r = await yon('/oturum', { yontem: 'POST', govde: { parola: 'sir1234' } });
  assert.strictEqual(r.durum, 200);
  const belirtec = r.govde.belirtec;
  assert.strictEqual((await yon('/durum', { belirtec })).durum, 200);
  assert.strictEqual((await yon('/oturum', { belirtec })).govde.girildi, true);
  await yon('/oturum', { yontem: 'DELETE', belirtec });
  assert.strictEqual((await yon('/durum', { belirtec })).durum, 401, 'çıkış yapılan belirteç geçersiz');

  const yeni = (await yon('/oturum', { yontem: 'POST', govde: { parola: 'sir1234' } })).govde.belirtec;
  r = await yon('/ayarlar', { yontem: 'PUT', govde: { yoneticiParola: '' }, belirtec: yeni });
  assert.strictEqual(r.durum, 200, 'sunucu bilgisayarından (yerel) parola kaldırılabilir');
  assert.strictEqual(config.load().yoneticiParola, '');
  assert.strictEqual((await yon('/durum')).durum, 200);
});

// Veri kaynağı seçimi (HTTP + saf işlev): ayar ucu kaynak türünü okur ve doğrular; veri varken tür değişmez.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-kaynak-ayar-'));
const sunucu = require('../server/index');
const config = require('../server/config');
const db = require('../server/db');
const veriKaynagi = require('../server/kaynak');

let port;
test.before(async () => {
  port = await sunucu.baslat({ veriKlasoru: dir, port: 0, host: '127.0.0.1', arayuz: dir });
});
test.after(async () => {
  await sunucu.durdur();
});

const url = `/yonetim/api/ayarlar`;
const al = async () => {
  const r = await fetch(`http://127.0.0.1:${port}${url}`);
  return { durum: r.status, govde: await r.json() };
};
const kaydet = async (govde) => {
  const r = await fetch(`http://127.0.0.1:${port}${url}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) });
  return { durum: r.status, govde: await r.json() };
};

test('ayar ucu kaynak türünü ve yeteneklerini verir; tür varsayılan olarak vega', async () => {
  const r = await al();
  assert.strictEqual(r.durum, 200);
  assert.strictEqual(r.govde.kaynak.tur, 'vega');
  assert.deepStrictEqual(r.govde.kaynakBilgi.turler, ['vega']);
  assert.strictEqual(r.govde.kaynakBilgi.tur, 'vega');
  assert.strictEqual(r.govde.kaynakBilgi.yetenekler.transferFisi, true);
  assert.strictEqual(r.govde.kaynakBilgi.yetenekler.siparis, true);
});

test('aynı türü yeniden kaydetmek sorun değil, büyük harf ve boşluk düzeltilir', async () => {
  const r = await kaydet({ kaynak: { tur: ' VEGA ' } });
  assert.strictEqual(r.durum, 200, JSON.stringify(r.govde));
  assert.strictEqual(config.load().kaynak.tur, 'vega');
  assert.strictEqual(r.govde.kaynakBilgi.tur, 'vega');
});

test('bu sürümde olmayan tür (arcteknik) 400 ile reddedilir, ayar değişmez', async () => {
  for (const tur of ['arcteknik', '', 'x']) {
    const r = await kaydet({ kaynak: { tur } });
    assert.strictEqual(r.durum, 400, tur);
    assert.match(r.govde.error, /bu sürümde yok/);
  }
  assert.strictEqual(config.load().kaynak.tur, 'vega');
});

test('kaynak bölümü gelmeden yapılan başka ayar kaydı türü bozmaz', async () => {
  const r = await kaydet({ yenileme: 90 });
  assert.strictEqual(r.durum, 200);
  assert.strictEqual(config.load().kaynak.tur, 'vega');
  assert.strictEqual(config.load().yenileme, 90);
});

test('degisimEngeli: bilinmeyen tür engellenir; veri yokken tür değişir; veri varken değişmez; aynı tür her zaman serbest', () => {
  const turler = ['vega', 'arcteknik'];
  assert.match(veriKaynagi.degisimEngeli('vega', 'baska', false, turler), /bu sürümde yok \(olanlar: vega, arcteknik\)/);
  assert.strictEqual(veriKaynagi.degisimEngeli('vega', 'arcteknik', false, turler), null);
  assert.match(veriKaynagi.degisimEngeli('vega', 'arcteknik', true, turler), /değiştirilemez/);
  assert.strictEqual(veriKaynagi.degisimEngeli('vega', 'vega', true, turler), null);
  // Varsayılan liste gerçek kayıttan gelir.
  assert.match(veriKaynagi.degisimEngeli('vega', 'arcteknik', false), /bu sürümde yok/);
});

test('bilgi(): tanımsız türde yetenekler null döner, çökmez', () => {
  const b = veriKaynagi.bilgi({ kaynak: { tur: 'arcteknik' } });
  assert.strictEqual(b.tur, 'arcteknik');
  assert.strictEqual(b.yetenekler, null);
  assert.deepStrictEqual(b.turler, ['vega']);
});

test('db.kayitVar: temiz kurulumda false; raf, stok, işlem, sayım, transfer ya da sipariş varken true', () => {
  assert.strictEqual(db.kayitVar(), false, 'temiz kurulumda kayıt yok');
  db.run("INSERT INTO shelf(code, depo, created_at) VALUES('K-1', 1, 0)");
  assert.strictEqual(db.kayitVar(), true);
  db.run("DELETE FROM shelf WHERE code='K-1'");
  assert.strictEqual(db.kayitVar(), false);
  db.run("INSERT INTO siparis(kaynak, kaynak_ref, depo, olusma_at, guncelleme_at) VALUES('vega', 'S1', 1, 1, 1)");
  assert.strictEqual(db.kayitVar(), true);
  db.run("DELETE FROM siparis");
  assert.strictEqual(db.kayitVar(), false);
});

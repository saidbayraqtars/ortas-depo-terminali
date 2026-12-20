// v3 sipariş hazırlama: şema göçü (surum 17) ve yetki kataloğu. Vega'sız.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-siparis-sema-'));
const db = require('../server/db');
const yetki = require('../server/yetki');

const yeniDb = (ad) => {
  const f = path.join(dir, ad);
  db.open(f, { varsayilanDepo: 1 });
  return f;
};

const TABLOLAR = ['siparis', 'siparis_satir', 'siparis_toplama', 'siparis_cikti'];
const tabloVar = (t) => Boolean(db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", t));

function siparisEkle(ref = 'S1', depo = 1) {
  db.run(
    "INSERT INTO siparis(kaynak, kaynak_ref, no, cari, depo, olusma_at, guncelleme_at) VALUES('vega', ?, 'BYS-1', 'ACME', ?, 1, 1)",
    ref, depo,
  );
  return db.get("SELECT id FROM siparis WHERE kaynak_ref=?", ref).id;
}

test('yeni veritabanında sipariş tabloları var, sürüm 19', () => {
  yeniDb('yeni.db');
  for (const t of TABLOLAR) assert.ok(tabloVar(t), t);
  assert.strictEqual(db.meta('surum'), '19');
  db.close();
});

test('16 sürümündeki veritabanı yükselir: eski veri aynen kalır, sipariş tabloları eklenir', () => {
  const f = yeniDb('eski16.db');
  db.run("INSERT INTO shelf(code, depo, created_at) VALUES('A-1', 1, 0)");
  db.run("INSERT INTO location(product_id, shelf, depo, qty, updated_at) VALUES('p1', 'A-1', 1, 7, 0)");
  for (const t of [...TABLOLAR].reverse()) db.run(`DROP TABLE ${t}`);
  db.run("UPDATE meta SET value='16' WHERE key='surum'");
  db.close();

  db.open(f, { varsayilanDepo: 1 });
  assert.strictEqual(db.meta('surum'), '19');
  for (const t of TABLOLAR) assert.ok(tabloVar(t), t);
  assert.strictEqual(db.get("SELECT qty FROM location WHERE product_id='p1'").qty, 7);
  assert.strictEqual(db.get("SELECT count(*) AS n FROM shelf WHERE code='A-1'").n, 1);
  db.close();
});

test('göç ikinci açılışta tekrar çalışmaz ve veriyi silmez', () => {
  const f = yeniDb('iki.db');
  const id = siparisEkle();
  db.close();
  db.open(f, { varsayilanDepo: 1 });
  assert.strictEqual(db.get('SELECT id FROM siparis').id, id);
  db.close();
});

test('aynı kaynak belgesi iki kez eklenemez; durum ve eksik kararı yalnız bilinen değerleri alır', () => {
  yeniDb('kural.db');
  siparisEkle('S1');
  assert.throws(() => siparisEkle('S1'), /UNIQUE/);
  assert.throws(() => db.run("UPDATE siparis SET durum='belirsiz' WHERE kaynak_ref='S1'"), /CHECK/);
  for (const d of ['bekliyor', 'hazirlaniyor', 'hazir', 'islendi', 'iptal']) db.run('UPDATE siparis SET durum=? WHERE kaynak_ref=?', d, 'S1');
  const id = db.get("SELECT id FROM siparis WHERE kaynak_ref='S1'").id;
  db.run("INSERT INTO siparis_satir(siparis_id, sira, product_id, istenen, kalan) VALUES(?, 1, 'p1', 5, 5)", id);
  assert.throws(() => db.run("UPDATE siparis_satir SET eksik_karar='yoksay' WHERE siparis_id=?", id), /CHECK/);
  for (const k of ['', 'kapat', 'beklet']) db.run('UPDATE siparis_satir SET eksik_karar=? WHERE siparis_id=?', k, id);
  assert.throws(() => db.run("INSERT INTO siparis_cikti(siparis_id, tur, at) VALUES(?, 'baska', 1)", id), /CHECK/);
  db.close();
});

test('sipariş silinince satırı, toplaması ve çıktısı da gider; olmayan siparişe satır eklenemez', () => {
  yeniDb('zincir.db');
  const id = siparisEkle('S2');
  db.run("INSERT INTO siparis_satir(siparis_id, sira, product_id, istenen, kalan) VALUES(?, 1, 'p1', 5, 5)", id);
  db.run("INSERT INTO siparis_toplama(siparis_id, sira, product_id, shelf, adet, ts) VALUES(?, 1, 'p1', 'A-1', 2, 10)", id);
  db.run("INSERT INTO siparis_cikti(siparis_id, tur, at) VALUES(?, 'hazirlama', 10)", id);
  assert.throws(() => db.run("INSERT INTO siparis_satir(siparis_id, sira, product_id, istenen, kalan) VALUES(999, 1, 'p', 1, 1)"), /FOREIGN/);
  db.run('DELETE FROM siparis WHERE id=?', id);
  for (const t of TABLOLAR.slice(1)) assert.strictEqual(db.get(`SELECT count(*) AS n FROM ${t}`).n, 0, t);
  db.close();
});

test('yetki: sipariş izinleri katalogda, "Sipariş hazırlayan" şablonu var; eski şablonlar değişmedi', () => {
  const kimlik = yetki.IZINLER.map((i) => i.id);
  for (const i of ['order_pick', 'order_post', 'order_manage']) {
    assert.ok(kimlik.includes(i), i);
    assert.strictEqual(yetki.IZINLER.find((x) => x.id === i).grup, 'Sipariş');
  }
  assert.strictEqual(new Set(kimlik).size, kimlik.length, 'izin kimlikleri benzersiz');
  assert.deepStrictEqual(yetki.SABLONLAR.find((s) => s.id === 'siparis').izinler, ['order_pick', 'label']);
  // Mevcut şablonlar yeni izin almaz: eski kullanıcının yetkisi sessizce genişlemez.
  for (const id of ['depocu', 'sube', 'sevkiyat', 'sayim', 'sorgu']) {
    const iz = yetki.SABLONLAR.find((s) => s.id === id).izinler;
    assert.ok(!iz.some((i) => i.startsWith('order_')), id);
  }
  assert.strictEqual(yetki.SABLONLAR.find((s) => s.id === 'tam').izinler, '*');
  // Şablondaki bütün izinler katalogda.
  for (const s of yetki.SABLONLAR) if (s.izinler !== '*') for (const i of s.izinler) assert.ok(kimlik.includes(i), `${s.id}: ${i}`);
});

test('yetki: sipariş izni olmayan kullanıcı reddedilir, "*" olan geçer, doğrulama yeni kimlikleri tanır', () => {
  const hazirlayan = yetki.baglam({ username: 'ali', perms: 'label,order_pick', depots: '*', shelves: '*' });
  assert.ok(hazirlayan.izinVar('order_pick'));
  assert.ok(!hazirlayan.izinVar('order_post'));
  assert.match(hazirlayan.denetle('order_post'), /Siparişi kaynağa işle/);
  const tam = yetki.baglam({ username: 'tam', perms: '*', depots: '*', shelves: '*' });
  for (const i of ['order_pick', 'order_post', 'order_manage']) assert.ok(tam.izinVar(i), i);
  assert.strictEqual(yetki.izinlerDogrula(['order_pick', 'order_manage']), 'order_manage,order_pick');
  assert.throws(() => yetki.izinlerDogrula(['order_yok']), /Bilinmeyen izin/);
});

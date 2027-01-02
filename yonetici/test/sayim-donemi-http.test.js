// Yeni sayım dönemi uçları: önce yedek, sonra bitmemiş sayımlar Vega'ya yazılmadan onay, sonra dönem; tek sayımlı dönemin sonucu.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-donem-http-'));
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ yedek: { klasor: path.join(dir, 'yedek'), adet: 5 } }));
const sunucu = require('../server/index');
const db = require('../server/db');
let port;
test.before(async () => { port = await sunucu.baslat({ veriKlasoru: dir, port: 0, host: '127.0.0.1', arayuz: dir }); });
test.after(() => sunucu.durdur());
const api = async (yol, method = 'GET', body) => {
  const r = await fetch(`http://127.0.0.1:${port}/yonetim/api${yol}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { kod: r.status, veri: await r.json() };
};

test('dönem açma: yedek alınır, görülmeyen sayım sessizce onaylanmaz, hepsi onaylanınca dönem açılır', async () => {
  const d = db.get('SELECT depo FROM count_session LIMIT 1')?.depo ?? 1;
  const ekle = (id, durum) => db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES(?,?,'x',1,'RAF',?,'ADMIN',?,?)", id, `SAY-${id}`, durum, Date.now() - 1000, d);
  ekle('H1', 'OPEN');
  ekle('H2', 'CLOSED');
  assert.strictEqual((await api(`/sayim-donemi-bekleyen?depo=${d}`)).veri.length, 2);
  const eski = await api('/sayim-donemleri', 'POST', { depo: d, ad: 'Ocak', bekleyen: 1 });
  assert.strictEqual(eski.kod, 409);
  assert.strictEqual(db.get("SELECT status FROM count_session WHERE id='H1'").status, 'OPEN');
  assert.ok(!fs.existsSync(path.join(dir, 'yedek')) || !fs.readdirSync(path.join(dir, 'yedek')).length);
  const r = await api('/sayim-donemleri', 'POST', { depo: d, ad: 'Ocak', bekleyen: 2 });
  assert.deepStrictEqual([r.veri.ok, r.veri.onaylanan, r.veri.donem.ad], [true, 2, 'Ocak']);
  assert.ok(fs.existsSync(path.join(dir, 'yedek', r.veri.yedek)));
  assert.deepStrictEqual((await api('/sayim-donemleri')).veri.map((x) => [x.ad, x.sayim]), [['Ocak', 0], ['Önceki sayımlar', 2]]);

  ekle('H3', 'OPEN');
  db.run('UPDATE count_session SET donem=? WHERE id=?', r.veri.donem.id, 'H3');
  const s = await api(`/sayim-birlestir?donem=${r.veri.donem.id}`);
  assert.deepStrictEqual([s.kod, s.veri.sayimlar.map((x) => x.id)], [200, ['H3']]);
  assert.strictEqual((await api('/sayim-birlestir?sayimlar=H3')).kod, 400, 'dönem dışında tek sayım birleştirilmez');
  // Boş dönemin raporu bütün sayımları göstermez.
  db.run("UPDATE count_session SET donem='' WHERE id='H3'");
  assert.strictEqual((await api(`/sayim-sonucu?donem=${r.veri.donem.id}`)).veri.sayimlar.length, 0);
});

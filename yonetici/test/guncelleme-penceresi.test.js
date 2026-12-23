const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const g = require('../electron/guncelleme-penceresi');

test('sürüm karşılaştırma', () => {
  assert.equal(g.yeniMi('3.10.0', '3.9.9'), true);
  assert.equal(g.yeniMi('3.2.1', '3.2.1'), false);
  assert.equal(g.yeniMi('3.2.0', '3.2.1'), false);
});

test('sürüm notları madde listesine döner', () => {
  assert.deepEqual(g.notlar('<h2>Yenilikler</h2><ul><li>Yeni simge</li><li>**Kurulum** ekranı &amp; güncelleme</li></ul>'), ['Yenilikler', 'Yeni simge', 'Kurulum ekranı & güncelleme']);
  assert.deepEqual(g.notlar(null), []);
});

test('güncellendi bildirimi yalnız sürüm yükselince ve bir kez', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-'));
  assert.equal(g.acilisDenetimi(d, '3.2.1'), null); // ilk kurulum
  assert.equal(g.acilisDenetimi(d, '3.2.1'), null);
  assert.deepEqual(g.acilisDenetimi(d, '3.3.0'), { surum: '3.3.0', onceki: '3.2.1', notlar: [] });
  assert.equal(g.acilisDenetimi(d, '3.3.0'), null);
  fs.rmSync(d, { recursive: true, force: true });
});

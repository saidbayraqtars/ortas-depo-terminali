// 3.0.0 Ortaş'a sipariş hazırlama kapalı gider: ayarında `siparis` bölümü olmayan (eski) kurulumda terminale sipariş gitmez,
// yönetici menüsünde Siparişler görünmez. Açmak için Ayarlar › Sipariş hazırlama.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-sip-varsayilan-'));
const config = require('../server/config');
const db = require('../server/db');
const siparis = require('../server/siparis');

config.init(path.join(dir, 'config.json'));
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

test('sipariş hazırlama varsayılan kapalı; açıkça açılınca açılır', () => {
  assert.strictEqual(siparis.ayar().aktif, false);
  assert.strictEqual(siparis.acikMi(), false);
  assert.deepStrictEqual(siparis.terminalGorunumu(), { on: false });
  assert.strictEqual(siparis.ayar({ siparis: { aktif: true } }).aktif, true);
  assert.strictEqual(siparis.ayar({ siparis: { aktif: true } }).secimli, true, 'açılınca siparişler kendiliğinden terminale yığılmaz');
});

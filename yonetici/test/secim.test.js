// Metin seçmek satırı açmaz, düz tıklama açar (client/src/secim.mjs).
const test = require('node:test');
const assert = require('node:assert');

const kur = async () => {
  const { secimTiklamasi } = await import('../client/src/secim.mjs');
  const d = {};
  let metin = '';
  secimTiklamasi({ addEventListener: (ad, f) => { d[ad] = f; }, getSelection: () => metin });
  /** Dönen: tıklama satıra ulaştı mı. */
  return (bas, bit, secili, { satir = true, detail = 1 } = {}) => {
    let durdu = false;
    metin = secili;
    if (bas) d.mousedown({ button: 0, clientX: bas[0], clientY: bas[1], target: { closest: () => null } });
    d.click({ detail, clientX: bit[0], clientY: bit[1], target: { closest: () => (satir ? {} : null) }, preventDefault() {}, stopImmediatePropagation() { durdu = true; } });
    return !durdu;
  };
};

test('satır bağlantısı fare basılıyken bağlantı değildir (metin seçilebilsin), bırakılınca geri gelir', async () => {
  const { secimTiklamasi } = await import('../client/src/secim.mjs');
  const d = {};
  secimTiklamasi({ addEventListener: (ad, f) => { d[ad] = f; }, getSelection: () => '' });
  let href = '#/urun/101';
  const a = { getAttribute: () => href, removeAttribute() { href = null; }, hasAttribute: () => href !== null, setAttribute(_, x) { href = x; } };
  d.mousedown({ button: 0, clientX: 1, clientY: 1, target: { closest: () => a } });
  assert.strictEqual(href, null);
  d.mouseup();
  assert.strictEqual(href, '#/urun/101');
  d.mousedown({ button: 1, clientX: 1, clientY: 1, target: { closest: () => a } });
  assert.strictEqual(href, '#/urun/101', 'orta tuş (yeni sekme) etkilenmez');
});

test('sürükleyerek metin seçilince satır açılmaz; düz tıklama, klavye ve satır dışı etkilenmez', async () => {
  const tikla = await kur();
  assert.strictEqual(tikla([10, 10], [90, 11], '4U-37581KI'), false);
  assert.strictEqual(tikla([10, 10], [10, 10], ''), true);
  assert.strictEqual(tikla([10, 10], [12, 11], '4U-37581KI'), true, 'eldeki küçük titreme tıklamadır');
  assert.strictEqual(tikla([10, 10], [90, 11], '  '), true, 'metin seçilmediyse tıklamadır');
  assert.strictEqual(tikla(null, [0, 0], '4U-37581KI', { detail: 0 }), true);
  assert.strictEqual(tikla([10, 10], [90, 11], 'metin', { satir: false }), true);
});

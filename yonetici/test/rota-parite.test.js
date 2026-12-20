// Rota paritesi: 2.5.2'nin bütün rotaları v3'te durur ve boş veritabanında GET rotaları aynı durum kodunu verir.
// Temel: test/rota-envanteri.json (2.5.2'den çıkarıldı). Yeni rota eklenebilir; var olan rota kaldırılamaz.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const temel = require('./rota-envanteri.json');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-rota-'));
const sunucu = require('../server/index');

const kaynak = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
const tIdx = kaynak.indexOf('function terminalApi()');
const yIdx = kaynak.indexOf('function yoneticiApi()');

/** index.js metninden rota envanteri: [{router, yontem, yol}]. */
function rotalariCikar() {
  const sonuc = [];
  const re = /\b(r|app)\.(get|post|put|delete|patch)\(\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(kaynak))) {
    const router = m[1] === 'app' ? 'app' : m.index > yIdx ? 'yonetici' : m.index > tIdx ? 'terminal' : '?';
    sonuc.push({ router, yontem: m[2].toUpperCase(), yol: m[3] });
  }
  return sonuc;
}
const anahtar = (r) => `${r.router} ${r.yontem} ${r.yol}`;

// Makineye bağlı cevaplar (Windows yazıcı listesi) durum karşılaştırmasına girmez.
const DURUM_DISI = new Set(['/yazicilar']);

/** JSON cevabın şekli (alan adları ve türleri); boş veritabanında değeri olmayan alan 'null' ya da 'bos' sayılır. */
const sekil = (v) => (v === null ? 'null' : Array.isArray(v) ? ['dizi', v.length ? sekil(v[0]) : 'bos'] : typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sekil(v[k])])) : typeof v);

/** Temel şeklin her alanı güncel cevapta aynı türde var mı (yeni alan serbest). Uyumsuzlukları yazar. */
function uyumlu(a, b, yol, out) {
  if (a === 'null' || a === 'bos') return;
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return void out.push(`${yol}: dizi bekleniyordu`);
    return uyumlu(a[1], b[1], `${yol}[]`, out);
  }
  if (a && typeof a === 'object') {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return void out.push(`${yol}: nesne bekleniyordu`);
    for (const k of Object.keys(a)) (k in b ? uyumlu(a[k], b[k], `${yol}.${k}`, out) : out.push(`${yol}.${k}: alan kayıp`));
    return;
  }
  if (a !== b) out.push(`${yol}: ${a} → ${b}`);
}

let port;
test.before(async () => {
  port = await sunucu.baslat({ veriKlasoru: dir, port: 0, host: '127.0.0.1', arayuz: dir });
});
test.after(async () => {
  await sunucu.durdur();
});

test('temel dosya sağlam: 2.5.2, yüzün üzerinde rota, iki router da var', () => {
  assert.strictEqual(temel.kaynakSurum, '2.5.2');
  assert.ok(temel.rotalar.length > 100);
  for (const r of ['terminal', 'yonetici', 'app']) assert.ok(temel.rotalar.some((x) => x.router === r), r);
});

test('2.5.2\'nin her rotası v3\'te de tanımlı (rota kaybolmadı)', () => {
  const simdi = new Set(rotalariCikar().map(anahtar));
  const eksik = temel.rotalar.map(anahtar).filter((k) => !simdi.has(k));
  assert.deepStrictEqual(eksik, [], `v3'te olmayan rotalar: ${eksik.join(' | ')}`);
});

test('yönetici GET rotaları boş veritabanında 2.5.2 ile aynı durum kodunu verir', async () => {
  const doldur = (yol) => yol.replace(/:([a-zA-Z]+)/g, (_, ad) => (ad === 'depo' || ad === 'id' ? '1' : 'x'));
  const farklar = [];
  for (const [yol, beklenen] of Object.entries(temel.durum)) {
    if (DURUM_DISI.has(yol)) continue;
    const c = await fetch(`http://127.0.0.1:${port}/yonetim/api${doldur(yol)}`, { signal: AbortSignal.timeout(20000) });
    await c.arrayBuffer();
    if (c.status !== beklenen) farklar.push(`${yol}: ${beklenen} → ${c.status}`);
  }
  assert.deepStrictEqual(farklar, []);
});

test('yönetici GET cevaplarının JSON şeklinde 2.5.2 alanlarının hiçbiri kaybolmadı (yeni alan serbest)', async () => {
  const doldur = (yol) => yol.replace(/:([a-zA-Z]+)/g, (_, ad) => (ad === 'depo' || ad === 'id' ? '1' : 'x'));
  const farklar = [];
  for (const [yol, beklenen] of Object.entries(temel.sekiller)) {
    const c = await fetch(`http://127.0.0.1:${port}/yonetim/api${doldur(yol)}`, { signal: AbortSignal.timeout(20000) });
    const govde = await c.json();
    uyumlu(beklenen, sekil(govde), yol, farklar);
  }
  assert.deepStrictEqual(farklar, []);
});

test('şekil karşılaştırması kendini sınar: kayıp alan, tür değişimi ve dizi/nesne karışması yakalanır, yeni alan geçer', () => {
  const o = [];
  uyumlu({ a: 'number', b: ['dizi', { x: 'string' }] }, { a: 'number', b: ['dizi', { x: 'string' }], yeni: 'boolean' }, 'k', o);
  assert.deepStrictEqual(o, []);
  uyumlu({ a: 'number', b: ['dizi', { x: 'string' }] }, { a: 'string', b: { x: 'string' } }, 'k', o);
  assert.deepStrictEqual(o, ['k.a: number → string', 'k.b: dizi bekleniyordu']);
  const p = [];
  uyumlu({ a: { c: 'number' } }, { a: {} }, 'k', p);
  assert.deepStrictEqual(p, ['k.a.c: alan kayıp']);
  assert.deepStrictEqual(sekil({ z: 1, a: [], n: null }), { a: ['dizi', 'bos'], n: 'null', z: 'number' });
});

test('terminal API (cihaz anahtarıyla) ping, ana veri ve kilitler 2.5.2 ile aynı durum ve şekli verir', async () => {
  const kayit = await (await fetch(`http://127.0.0.1:${port}/yonetim/api/cihazlar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'PARITE-01' }) })).json();
  const farklar = [];
  for (const [yol, beklenen] of Object.entries(temel.terminalDurum)) {
    const c = await fetch(`http://127.0.0.1:${port}/api${yol}`, { headers: { 'X-Device-Key': kayit.key, 'X-Device-Name': 'PARITE-01' }, signal: AbortSignal.timeout(20000) });
    const govde = await c.json();
    if (c.status !== beklenen) farklar.push(`${yol}: ${beklenen} → ${c.status}`);
    if (temel.terminalSekiller[yol]) uyumlu(temel.terminalSekiller[yol], sekil(govde), `terminal ${yol}`, farklar);
  }
  assert.deepStrictEqual(farklar, []);
});

test('terminal API cihaz anahtarı olmadan 401 verir, yalnız /ping açıktır', async () => {
  for (const yol of ['/master', '/locks']) {
    const c = await fetch(`http://127.0.0.1:${port}/api${yol}`);
    assert.strictEqual(c.status, 401, yol);
    assert.match((await c.json()).error, /Cihaz yetkili değil/);
  }
  // /ping kimlik istemez: köprünün Merkez'e ulaşılıyor mu sınaması (2.5.2 davranışı).
  assert.strictEqual((await fetch(`http://127.0.0.1:${port}/api/ping`)).status, 200);
});

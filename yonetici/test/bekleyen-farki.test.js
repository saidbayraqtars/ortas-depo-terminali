// Sayımda rafa bekleyen kayıt (Ortaş İsmail, 2026-12-24): sayılan 16, Vega 16 iken fark +31 çıkıyordu. Rafa Kaldır'dan geçmeden
// rafa konan ya da satılan malın bekleyen kaydı kapanmaz. 2027-01-02'den beri fark = sayılan − Vega; gerçekten rafa kaldırılacak mal
// (Vega stokunun raftakini aşan kısmı) ayrıca gösterilir ve satır varsayılan yazılmaz.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-bekleyenfark-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const vega = require('../server/vega');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 } });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

const T = Date.now() - 3 * 3600 * 1000;
// [ürün, sayılan (raf), Vega, rafa bekleyen, beklenen fark, rafa kaldırılacak, elle bak]
const DURUM = [
  ['101', 16, 16, 31, 0, 0, false], // İsmail'in ürünü: eski kayıt, fark yok
  ['102', 10, 15, 5, -5, 5, false], // 5'i rafa kaldırılacak: fark Vega'ya göre, nedeni yanında
  ['103', 14, 16, 31, -2, 2, true], // 2 eksik gerçek olabilir: gizlenmez, elle bakılır
  ['104', 10, 20, 3, -10, 3, false], // eksiğin 3'ü rafa kaldırılacak
  ['105', 18, 16, 31, 2, 0, false], // raftaki fazla olduğu gibi, 31 eklenmeden
];
const goruntu = (stok, filigran) =>
  depo._goruntuKur({
    surum: 2,
    at: Date.now(),
    filigran,
    filigranAt: Date.now() + 1,
    depolar: [{ ind: 1, ad: 'MERKEZ' }],
    products: DURUM.map(([id]) => ({ id, code: `K-${id}`, name: `Ürün ${id}`, unit: 'Adet' })),
    stock: { 1: stok },
    moved: [],
    barcodes: {},
    receipts: [{ id: 'F1', no: 'F1', depo: 1, ts: T - 3600000, type: '20', supplier: 'X', lines: DURUM.map(([pid, , , b]) => ({ id: `F1-${pid}`, productId: pid, accepted: b })) }],
  });
goruntu(Object.fromEntries(DURUM.map(([pid, , v]) => [pid, v])), 500);
depo.rafEkle(1, 'A-01');
db.run('INSERT INTO vega_filigran(at, ind) VALUES(?, 500)', T - 60000);
db.run("INSERT INTO count_session(id, no, title, blind, kind, status, source, created_at, depo) VALUES('S1','SAY-0034','TEST',1,'RAF','OPEN','ADMIN',?,1)", T - 600000);
const r = depo.islemler('TRM-01', 'ali', [{ id: 'k1', type: 'COUNT_SUBMIT', createdAt: T + 60000, payload: {
  user: 'ali', device: 'TRM-01', sessionId: 'S1', no: 'SAY-0034', depot: 1, shelves: ['A-01'], shelfTimes: [{ shelf: 'A-01', start: T, end: T + 10000 }],
  lines: DURUM.map(([pid, q]) => ({ shelf: 'A-01', productId: pid, system: 0, counted: q, at: T + 10000 })),
} }], { sentAt: Date.now() });
assert.ok(r[0].ok, r[0].error);

const denetle = (ad) => {
  const o = depo.sayimOzet('S1');
  for (const [pid, sayilan, v, bek, fark, giren, elle] of DURUM) {
    const u = o.urunler.find((x) => x.productId === pid);
    assert.deepStrictEqual(
      { sayilan: u.sayilan, bekleyen: u.bekleyen, giren: u.rafaKaldirilacak, hedef: u.hedef, fark: u.fark, elle: u.bekleyenSupheli },
      { sayilan, bekleyen: bek, giren, hedef: v + fark, fark, elle },
      `${ad}: ${pid}`,
    );
  }
  return o;
};

test('dondurulmadan: fark sayılan − Vega, bekleyen fazla üretmez, rafa kaldırılacak ayrı görünür, kısmen uyan elle bakılır', () => {
  const o = denetle('canlı');
  assert.strictEqual(o.toplam.vegaFarkli, 4);
  assert.strictEqual(o.toplam.kontrol, 1);
});

test('dondurulunca aynı sonuç; sayımdan sonraki satış bekleyenle karıştırılmaz', async () => {
  // Okumadan önce 101 ve 102'den rafta sayıldıktan sonra 2'şer adet satıldı (raftan alma okutulmadan).
  const stok = Object.fromEntries(DURUM.map(([pid, , v]) => [pid, v]));
  goruntu({ ...stok, 101: 14, 102: 13 }, 600);
  const eski = vega.sayimHareketleri;
  vega.sayimHareketleri = async () => [{ stokno: '101', ind: 550, tip: 21, miktar: -2 }, { stokno: '102', ind: 551, tip: 21, miktar: -2 }];
  try {
    assert.strictEqual(await depo.sayimDondur(), DURUM.length);
  } finally {
    vega.sayimHareketleri = eski;
  }
  const o = depo.sayimOzet('S1');
  for (const [pid, , , , fark, , elle] of DURUM) {
    const u = o.urunler.find((x) => x.productId === pid);
    assert.strictEqual(u.donmus, true);
    assert.strictEqual(u.fark, fark, `donmuş fark ${pid}`);
    assert.strictEqual(u.kontrol, elle, `elle bak ${pid}`);
  }
});

test('eski kuralla dondurulmuş açık sayım düzelir ve onayda yanlış fark yazılmaz; onaylanmış sayımın geçmişi değişmez', async () => {
  // 3.2.1'in yazdığı kayıt: bekleyenin tamamı farka eklenmiş, ayrıntıda bekleyenSayilan yok.
  for (const [pid, q, v, b] of DURUM) {
    db.run("UPDATE count_urun SET q=?, duzeltme=0, belirsiz=0, fark=?, detay=? WHERE session_id='S1' AND product_id=?", q + b - v, q + b - v, JSON.stringify({ raf: q, bekleyen: b, vega: v }), pid);
  }
  const farki = (pid) => depo.sayimOzet('S1').urunler.find((x) => x.productId === pid);
  for (const [pid, , , , fark, , elle] of DURUM) {
    assert.strictEqual(farki(pid).fark, fark, pid);
    assert.strictEqual(farki(pid).kontrol, elle, pid);
  }
  await assert.rejects(depo.sayimUrunDuzelt('S1', '101'), /fark yok/);

  const eskiYaz = vega.sayimYaz;
  let kalemler = null;
  vega.sayimYaz = async (cfg, k) => {
    kalemler = k;
    return { docs: [], lines: [] };
  };
  try {
    await depo.sayimOnayla('S1', { vegaYaz: true, stoknolar: ['101', '105'] });
  } finally {
    vega.sayimYaz = eskiYaz;
  }
  assert.deepStrictEqual(kalemler.sort((a, b) => a.stokno - b.stokno), [{ stokno: 101, fark: 0 }, { stokno: 105, fark: 2 }]);
  assert.strictEqual(farki('101').fark, 0, 'onaylandığı andaki fark durur');
  assert.strictEqual(farki('104').fark, -10, 'yazılmayan ürünün farkı onaydan sonra değişmez');
  db.run("UPDATE count_urun SET detay=json_remove(detay, '$.net') WHERE session_id='S1' AND product_id='101'");
  assert.strictEqual(farki('101').fark, 31, 'eski sürümde onaylanmış sayımda kayıtlı fark olduğu gibi durur');
});

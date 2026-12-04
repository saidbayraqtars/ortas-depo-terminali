// Transfer takibi (2026-12-04, İsmail): gönderilip yerine oturmamış mal ürün başına "nerede kaldı" — yolda, eksik geldi, rafa kaldırılmadı.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortas-transfer-takip-'));
const config = require('../server/config');
const db = require('../server/db');
const depo = require('../server/depo');
const transfer = require('../server/transfer');
config.init(path.join(dir, 'config.json'));
config.update({ vega: { depo: 1 }, transfer: { aktif: true, cift: [1, 108] }, belgesizDepolar: [108] });
db.open(path.join(dir, 'depo.db'), { varsayilanDepo: 1 });

depo._goruntuKur({
  surum: 2, at: Date.now(), depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 108, ad: 'TOYBELEN' }],
  products: [
    { id: '101', code: 'YF-1042', name: 'Yağ filtresi', unit: 'Adet' },
    { id: '102', code: 'HF-0310', name: 'Hava filtresi', unit: 'Adet' },
    { id: '103', code: 'AN-0040', name: 'Antifriz 4 L', unit: 'Adet' },
  ],
  stock: { 1: { 101: 10, 102: 5, 103: 4 }, 108: { 101: 4, 102: 3, 103: 2 } }, moved: [], barcodes: {}, receipts: [],
});
const gun = 86400000;
const sevk = (ind, no, oncesi, satirlar) => ({
  ind, no, tarih: new Date(Date.now() - oncesi * gun), kaynak: 1, hedef: 108,
  kalemler: satirlar.map(([pid, q]) => ({ stokno: pid, miktar: q })),
  satirlar: satirlar.map(([productId, q]) => ({ productId, sent: q, open: q })),
});
transfer._gorunum({
  at: Date.now(), yolda: 3, depolar: [{ ind: 1, ad: 'MERKEZ' }, { ind: 3, ad: 'TRANSFER' }, { ind: 108, ad: 'TOYBELEN' }],
  sevkler: [sevk(501, 'Y0000177', 17, [['101', 2]]), sevk(502, 'Y0000340', 1, [['102', 3], ['103', 2]])], ozet: 'x',
});
// Y0000340'ı terminalden Batuhan göndermiş (program Vega'ya 128 olarak yazdı).
db.run("INSERT INTO transfer(id, kind, from_depo, to_depo, user, device, created_at, durum, vega_ind, belge_no) VALUES('snd-1','SEND',1,108,'batuhan','TRM-01',?,'YAZILDI',502,'Y0000340')", Date.now() - gun);
depo.rafEkle(108, 'TK-01');

let n = 0;
const op = (type, payload, user = 'hamza') => ({ id: `tt-${++n}`, type, createdAt: Date.now(), payload: { user, device: 'TRM-02', ...payload } });
const calistir = (...ops) => {
  const r = depo.islemler('TRM-02', 'hamza', ops);
  assert.ok(r.every((x) => x.ok), JSON.stringify(r));
};
const satir = (asama, pid) => transfer.takip().satirlar.filter((x) => x.asama === asama && x.productId === pid);

test('teslim alınmayan gönderim satırları YOLDA: belge no, gün, terminalden gönderen', () => {
  const y = transfer.takip().satirlar.filter((x) => x.asama === 'YOLDA');
  assert.strictEqual(y.length, 3);
  // En uzun bekleyen önce.
  assert.strictEqual(y[0].belge, 'Y0000177');
  assert.strictEqual(y[0].gun, 17);
  assert.strictEqual(y[0].gonderen, null, 'Vega\'da elle girilen gönderimde kişi yok');
  const hf = satir('YOLDA', '102')[0];
  assert.strictEqual(hf.gonderen, 'batuhan');
  assert.strictEqual(hf.fromAd, 'MERKEZ');
  assert.strictEqual(hf.toAd, 'TOYBELEN');
  assert.strictEqual(hf.miktar, 3);
});

test('teslim alındı, rafa kaldırılmadı: RAF satırı kabul edeni gösterir; rafa kaldırıldıkça azalır, bitince düşer', () => {
  calistir(op('TRANSFER_RECEIVE', { sevkId: 'URUN-1-108', lines: [{ productId: '102', qty: 3 }] }));
  assert.strictEqual(satir('YOLDA', '102').length, 0);
  let r = satir('RAF', '102');
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].miktar, 3);
  assert.strictEqual(r[0].kim, 'hamza');
  calistir(op('PUTAWAY', { receiptId: 'BEK-108', productId: '102', shelf: 'TK-01', qty: 2, depot: 108 }));
  r = satir('RAF', '102');
  assert.strictEqual(r[0].miktar, 1);
  assert.strictEqual(r[0].rafa, 2);
  calistir(op('PUTAWAY', { receiptId: 'BEK-108', productId: '102', shelf: 'TK-01', qty: 1, depot: 108 }));
  assert.strictEqual(satir('RAF', '102').length, 0);
});

test('kabulü bitirirken eksik sayılan mal EKSIK satırı olur; çözülünce düşer', () => {
  calistir(op('TRANSFER_RECEIVE', { sevkId: 501, lines: [{ productId: '101', qty: 1 }] }));
  assert.strictEqual(satir('RAF', '101')[0].miktar, 1);
  const e = satir('EKSIK', '101');
  assert.strictEqual(e.length, 1);
  assert.strictEqual(e[0].miktar, 1);
  assert.strictEqual(e[0].belge, 'Y0000177');
  assert.strictEqual(e[0].kim, 'hamza');
  assert.strictEqual(satir('YOLDA', '101').length, 0);
  const f = db.get("SELECT id FROM transfer_fark WHERE durum='ACIK' AND product_id='101'");
  transfer.farkCoz(f.id, 'KAYIP', 'yolda kırıldı', 'yönetici');
  assert.strictEqual(satir('EKSIK', '101').length, 0);
});

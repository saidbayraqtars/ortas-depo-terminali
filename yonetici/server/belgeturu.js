// Depo envanterindeki belge türleri (BELGETIPI; stok hareketlerinde aynı sayı IZAHAT). Bilinmeyenler numarasıyla gösterilir.
const BELGE_TURU = {
  20: 'Alış faturası', 21: 'Satış faturası', 22: 'Satış iade faturası', 23: 'Alış iade faturası', 26: 'Alış irsaliyesi',
  27: 'Satış irsaliyesi', 28: 'İade irsaliyesi', 32: 'Stok giriş fişi', 33: 'Stok çıkış fişi', 37: 'Depolar arası transfer',
  93: 'Sayım giriş fişi', 94: 'Sayım çıkış fişi', 101: 'Perakende satış', 102: 'Perakende satış iadesi', 103: 'Devir girişi',
  104: 'Devir çıkışı', 128: 'Depo gönderimi', 129: 'Gönderim kabulü',
};

module.exports = { BELGE_TURU };

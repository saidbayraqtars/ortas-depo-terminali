// Vega (SQL Server) bağdaştırıcısı. Asıl iş ../vega.js'te; burası onu sözleşmeye bağlar.
//
// Çağrılar `vega[ad](...)` ile her seferinde modül nesnesinden alınır (işlev referansı kopyalanmaz): testler ve geçiş
// dönemi kodu `require('../server/vega').sayimYaz = ...` gibi değiştirmeleri görmeye devam eder.
const vega = require('../vega');
const { destekYok, dogrula } = require('./sozlesme');

const AD = 'vega';
const aktar = (ad) => (...a) => vega[ad](...a);

/** Çıkış belgesi (33 fiş / 21 fatura) yazımı ayrı dilimde; o zamana kadar yetenek kapalı. */
const yok = (is) => async () => {
  throw destekYok(AD, is);
};

module.exports = dogrula({
  ad: AD,
  // bağlantı
  hazirMi: aktar('hazirMi'),
  dene: aktar('dene'),
  firmalar: aktar('firmalar'),
  donemler: aktar('donemler'),
  depolar: aktar('depolar'),
  kapat: aktar('kapat'),
  // okuma
  goruntu: aktar('goruntu'),
  stokTani: aktar('stokTani'),
  anlikStok: aktar('anlikStok'),
  sayimHareketleri: aktar('sayimHareketleri'),
  transferOku: aktar('transferOku'),
  rafIzi: aktar('rafIzi'),
  kartAlanUzunluk: aktar('kartAlanUzunluk'),
  fisVarsayilanlari: aktar('fisVarsayilanlari'),
  yedekOku: aktar('yedekOku'),
  // yazma
  kartAlanYaz: aktar('kartAlanYaz'),
  sayimYaz: aktar('sayimYaz'),
  sayimGeriAl: aktar('sayimGeriAl'),
  transferYaz: aktar('transferYaz'),
  transferGeriAl: aktar('transferGeriAl'),
  // sipariş hazırlama (Aşama 5)
  siparisler: aktar('siparisler'),
  siparisSatirlari: aktar('siparisSatirlari'),
  cikisYaz: yok('cikisYaz'),
  cikisGeriAl: yok('cikisGeriAl'),
  yetenekler: () => ({ rafAlaniYaz: true, sayimFisi: true, transferFisi: true, siparis: true, cikisFisi: false, fatura: false }),
});

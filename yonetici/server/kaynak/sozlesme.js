// Veri kaynağı bağdaştırıcı sözleşmesi (ARC Depo v3).
//
// Çekirdek (depo.js, transfer.js, index.js) Vega tablolarını ya da ArcTeknik uçlarını bilmez; kaynağa bu sözleşmedeki
// işleri söyler, nasıl yapılacağını bağdaştırıcı bilir. Her bağdaştırıcı aşağıdaki işlevlerin hepsini dışa aktarır ve
// `yetenekler(cfg)` ile hangilerinin gerçekten çalıştığını bildirir. Çalışmayan iş `destekYok` hatası fırlatır; çekirdek
// ve arayüz yalnız açık yeteneğin ekranını gösterir.
//
// Argüman kuralı: bağlantı işleri (AYARLI) ilk argüman olarak bağlantı ayarını alır (kurulum sihirbazı henüz kaydedilmemiş
// formu da deneyebilsin); öteki işler (CFGLI) bütün `config` nesnesini alır, bağdaştırıcı kendi bölümünü ondan seçer.

/** İlk argümanı bağlantı ayarı olan işler. */
const AYARLI = ['hazirMi', 'dene', 'firmalar', 'donemler', 'depolar'];

/** İlk argümanı `config` olan işler. Okuma ve yazma birlikte; sipariş işleri Aşama 5'te dolar. */
const CFGLI = [
  // okuma
  'goruntu', 'stokTani', 'anlikStok', 'sayimHareketleri', 'transferOku', 'rafIzi', 'kartAlanUzunluk', 'fisVarsayilanlari', 'yedekOku',
  // yazma
  'kartAlanYaz', 'sayimYaz', 'sayimGeriAl', 'transferYaz', 'transferGeriAl',
  // sipariş hazırlama
  'siparisler', 'siparisSatirlari', 'cikisYaz', 'cikisGeriAl',
];

/** Argümansız işler. */
const DIGER = ['kapat', 'yetenekler'];

/** `yetenekler(cfg)` anahtarları. true = bağdaştırıcı bu işi yapabilir (ayarın açık olması ayrıca aranır). */
const YETENEKLER = ['rafAlaniYaz', 'sayimFisi', 'transferFisi', 'siparis', 'cikisFisi', 'fatura'];

/** Hangi yetenek hangi işlevleri açar (bir işlev çağrılınca yetenek kapalıysa destekYok). */
const YETENEK_ISLEVI = {
  kartAlanYaz: 'rafAlaniYaz',
  sayimYaz: 'sayimFisi',
  sayimGeriAl: 'sayimFisi',
  transferYaz: 'transferFisi',
  transferGeriAl: 'transferFisi',
  siparisler: 'siparis',
  siparisSatirlari: 'siparis',
  cikisYaz: 'cikisFisi',
  cikisGeriAl: 'cikisFisi',
};

const TUM_ISLEVLER = [...AYARLI, ...CFGLI, ...DIGER];

/** Kaynak bu işi yapamıyor (yetenek kapalı ya da henüz yazılmadı). */
function destekYok(kaynak, is) {
  return Object.assign(new Error(`"${kaynak}" veri kaynağı bu işi desteklemiyor: ${is}`), { status: 501, kod: 'KAYNAK_DESTEK_YOK' });
}

/** Bağdaştırıcı sözleşmeye uyuyor mu; eksik işlev varsa hata fırlatır (bağdaştırıcı yüklenirken ve testte çağrılır). */
function dogrula(adaptor) {
  const ad = adaptor && adaptor.ad;
  if (!ad) throw new Error('Bağdaştırıcının `ad` alanı yok');
  const eksik = TUM_ISLEVLER.filter((f) => typeof adaptor[f] !== 'function');
  if (eksik.length) throw new Error(`"${ad}" bağdaştırıcısında eksik işlev: ${eksik.join(', ')}`);
  return adaptor;
}

module.exports = { AYARLI, CFGLI, DIGER, YETENEKLER, YETENEK_ISLEVI, TUM_ISLEVLER, destekYok, dogrula };

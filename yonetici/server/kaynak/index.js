// Veri kaynağı katmanı: çekirdek kaynağa buradan konuşur (`veriKaynagi.goruntu(cfg, ...)` gibi).
// Hangi bağdaştırıcının kullanılacağı `config.kaynak.tur` ile seçilir (varsayılan 'vega'); çağrı o bağdaştırıcıya yönlenir.
// Sözleşme ve işlev listesi: ./sozlesme.js.
const config = require('../config');
const sozlesme = require('./sozlesme');

/** Bağdaştırıcılar tembel yüklenir: kullanılmayan kaynağın bağımlılığı (mssql gibi) hiç açılmaz. */
const yuklenen = new Set();
const KAYITLI = {
  vega: () => require('./vega'),
};

function mevcutAyar() {
  try {
    return config.load();
  } catch {
    return null;
  }
}

/** Ayardaki kaynak türü; yoksa 'vega'. */
function tur(cfg) {
  const c = cfg && typeof cfg === 'object' && 'kaynak' in cfg ? cfg : mevcutAyar();
  return (c && c.kaynak && c.kaynak.tur) || 'vega';
}

function tanimlilar() {
  return Object.keys(KAYITLI);
}

/** İlgili bağdaştırıcı. Tanımsız tür (ör. bu sürümde olmayan 'arcteknik') anlaşılır hata verir. */
function al(cfg) {
  const t = tur(cfg);
  const yukle = KAYITLI[t];
  if (!yukle) throw Object.assign(new Error(`Veri kaynağı "${t}" bu sürümde yok (olanlar: ${tanimlilar().join(', ')})`), { status: 400 });
  const k = sozlesme.dogrula(yukle());
  yuklenen.add(k);
  return k;
}

/** Bağdaştırıcının yetenekleri; kapalı olanı çağıran işlev `destekYok` verir. */
function yetenekler(cfg) {
  const c = cfg || mevcutAyar();
  return { ...al(c).yetenekler(c) };
}

/** Arayüze giden özet: seçilebilir kaynaklar, geçerli tür ve onun yetenekleri (tür bu sürümde yoksa yetenekler null). */
function bilgi(cfg) {
  const c = cfg || mevcutAyar();
  let y = null;
  try {
    y = yetenekler(c);
  } catch {
    /* tanımsız tür: arayüz yeniden seçtirir */
  }
  return { tur: tur(c), turler: tanimlilar(), yetenekler: y };
}

/**
 * Kaynak türü değişimine engel: hata metni ya da null. Ürün ve belge kimlikleri kaynağa özgüdür; raf, stok ya da işlem
 * kaydı varken kaynak değişirse kayıtlar yanlış ürüne bağlanır. `veriVar`: programda kayıt var mı (çağıran bakar).
 */
function degisimEngeli(simdiki, yeni, veriVar, turler = tanimlilar()) {
  if (!turler.includes(yeni)) return `Veri kaynağı "${yeni}" bu sürümde yok (olanlar: ${turler.join(', ')})`;
  if (yeni === simdiki) return null;
  if (veriVar) return 'Programda raf, stok ya da işlem kaydı varken veri kaynağı değiştirilemez (ürün ve belge kimlikleri kaynağa özgüdür); yeni kaynak için temiz kurulum gerekir';
  return null;
}

const disari = { tur, tanimlilar, al, yetenekler, bilgi, degisimEngeli };

// Bağlantı işleri: ilk argüman bağlantı ayarı, tür geçerli config'ten.
for (const ad of sozlesme.AYARLI) {
  disari[ad] = (...a) => al()[ad](...a);
}

// Öteki işler: ilk argüman config; yetenek kapalıysa daha çağrılmadan destekYok.
for (const ad of sozlesme.CFGLI) {
  disari[ad] = (cfg, ...a) => {
    const k = al(cfg);
    const y = sozlesme.YETENEK_ISLEVI[ad];
    if (y && !k.yetenekler(cfg)[y]) return Promise.reject(sozlesme.destekYok(k.ad, ad));
    return k[ad](cfg, ...a);
  };
}

disari.kapat = async () => {
  // Yalnız kullanılmış (yüklenmiş) bağdaştırıcılar kapatılır.
  for (const k of yuklenen) {
    try {
      await k.kapat();
    } catch {
      /* kapanışta hata önemsiz */
    }
  }
};

module.exports = disari;

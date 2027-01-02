// Vega dönemleri (yıl devri). Vega her yılı ayrı tablolarda tutar (F0101D0020…, F0101D0021…); kayıt numaraları (IND) her yıl 100'den
// başlar ve eski yılın stoğu yeni yıla "devir" ile, 31.12 tarihli stok giriş/çıkış fişi (32/33) olarak geçer.
//
// Ortaş'ta devir tek seferde olmuyor (2025 → 2026, gerçek veri): 1 Ocak satışları başladıktan sonra depo depo, günlerce parça parça
// girildi. Yeni yılın tablosu tek başına okunsaydı devri gelmemiş ürünün stoğu 0 görünür, sayımda sahte fazla çıkardı. Bu yüzden:
//   stok = yeni yılın kayıtları + (ürünün açılış fişi henüz yoksa) eski yılın bakiyesi.
// Açılış fişi girilince o ürün kendiliğinden yalnız yeni yıldan okunur; geçiş anı, bekleme ya da kilit yoktur.
//
// Kural 2027'den itibaren geçerlidir: 2026 ve öncesinin kayıt numaraları programda olduğu gibi durur.

const ESKI_YIL = 2026;
const KAT = 1e10;
const EPS = 0.00001;
/** Yılın bu ayına (0 = Ocak) kadar devri gelmemiş ürün eski bakiyesiyle okunur; sonra devir yapılmışsa bitmiş sayılır. */
const DEVIR_AY = 1;

/**
 * Kaydın programdaki numarası: yıllar arasında tek ve sıralı. 2026 ve öncesi IND'in kendisidir; sonrası yıl × 10^10 + IND. Yoksa
 * 2027'nin 105 numaralı belgesi 2026'nın 105'i sanılırdı (rafa kaldırılmış, kabulü bitmiş).
 */
const siraNo = (yil, ind) => (Number(yil) > ESKI_YIL ? Number(yil) * KAT + Number(ind) : Number(ind));

/** siraNo'nun tersi: { yil, ind }. Eski numarada yıl bilinmez (null = 2026 ve öncesi). */
function siraCoz(n) {
  const x = Number(n);
  return x >= KAT ? { yil: Math.floor(x / KAT), ind: x % KAT } : { yil: null, ind: x };
}

/**
 * Hangi dönem kullanılacak. `liste`: [{ ind, yil }], `elle`: ayardaki dönem (yoksa otomatik), `dolu(d)`: dönemde kayıt var mı.
 * Otomatik: bu yılın dönemi (içinde kayıt varsa); açılmış ama boşsa ya da yoksa en yeni eski dönem.
 * Dönen: { aktif, onceki, kilitli, sonraki }. `onceki`: eski bakiyenin okunacağı dönem (yalnız 2027 ve sonrası). `kilitli`: dönem elle
 * eski yılda bırakılmış ve Vega yeni yıla geçmiş (`sonraki`).
 */
async function sec(liste, { yil, elle = null, dolu }) {
  const sirali = [...liste].sort((a, b) => b.yil - a.yil || b.ind - a.ind);
  const bu = sirali.find((x) => x.yil === yil) || null;
  let aktif;
  if (elle) aktif = sirali.find((x) => x.ind === Number(elle)) || { ind: Number(elle), yil: 0 };
  else {
    const eski = sirali.find((x) => x.yil < yil) || null;
    aktif = bu && (!eski || (await dolu(bu))) ? bu : eski || sirali[0] || null;
  }
  if (!aktif) return null;
  const onceki = aktif.yil > ESKI_YIL ? sirali.find((x) => x.yil < aktif.yil) || null : null;
  const sonraki = elle && aktif.yil && bu && aktif.yil < yil && (await dolu(bu)) ? bu : null;
  return { aktif, onceki, kilitli: Boolean(sonraki), sonraki };
}

/** `bas` tarihinden bu yana belgelerin durduğu dönemler, yeniden eskiye (2026'dan geriye gidilmez: eski davranış). */
function okunacak(plan, liste, bas) {
  if (!(plan.aktif.yil > ESKI_YIL)) return [plan.aktif];
  const alt = Math.max(ESKI_YIL, bas.getFullYear());
  return [plan.aktif, ...liste.filter((x) => x.yil < plan.aktif.yil && x.yil >= alt).sort((a, b) => b.yil - a.yil)];
}

/** Devir süresi içinde mi: yılın ilk ayı. */
const devirAyi = (yil, simdi) => simdi < new Date(yil, DEVIR_AY, 1);

/**
 * Eski bakiye ile yeni yılın kayıtlarını ürün + depo bazında birleştirir.
 * `eski`: [{ depo, stokno, kalan }]; `yeni`: [{ depo, stokno, kalan, acilis, ocak1 }]. `acilis`: 31.12 tarihli açılış satırı sayısı;
 * `ocak1`: 1 Ocak tarihli stok giriş/çıkış fişi toplamı (devri 1 Ocak'la giren firma: eski bakiyeye eşitse açılıştır, iki kez sayılmaz).
 * Dönen: { satirlar: [{ depo, stokno, kalan }], depolar: Map(depo → { eski, acilis }) } (`eski`: devredilecek ürün, `acilis`: devredilen).
 */
function birlestir(eski, yeni) {
  const m = new Map();
  for (const y of yeni) m.set(`${y.depo}|${y.stokno}`, { depo: y.depo, stokno: y.stokno, kalan: Number(y.kalan) || 0, acilis: Number(y.acilis) > 0, ocak1: Number(y.ocak1) || 0 });
  const depolar = new Map();
  for (const e of eski) {
    const kalan = Number(e.kalan) || 0;
    if (Math.abs(kalan) <= EPS) continue;
    const k = `${e.depo}|${e.stokno}`;
    const y = m.get(k);
    const acildi = Boolean(y && (y.acilis || (y.ocak1 && Math.abs(y.ocak1 - kalan) <= EPS)));
    const d = depolar.get(e.depo) || { eski: 0, acilis: 0 };
    d.eski++;
    if (acildi) d.acilis++;
    depolar.set(e.depo, d);
    if (acildi) continue;
    if (y) y.kalan += kalan;
    else m.set(k, { depo: e.depo, stokno: e.stokno, kalan });
  }
  return { satirlar: [...m.values()].filter((x) => Math.abs(x.kalan) > EPS).map(({ depo, stokno, kalan }) => ({ depo, stokno, kalan })), depolar };
}

/**
 * Yıl devri mal hareketi değildir; canlı sayımda eski yılın sayımdan sonraki kayıtları yalnız yeni yıla taşınan stok onları içeriyorsa
 * sayılır. Devir fişi eski yılın bakiyesine eşit değilse (kayıt devirden sonra girilmiş ya da devir elle düzeltilmiş) o kayıt bugünkü Vega
 * stokunda yoktur; düşülürse fark yanlış çıkar (Ortaş, 2027-01-02: sayılan 6, Vega 7, fark −4).
 * `satirlar`: bir ürünün depoları [{ eski, acilis, acilisAdet, ocak1 }] (`acilis`: açılış fişlerinin toplamı, `ocak1`: 1 Ocak tarihli stok
 * giriş/çıkış). `birlesik`: açılışı gelmeyen depo eski bakiyesiyle mi okunuyor. Dönen: eski yılın kayıtları sayılır mı.
 */
function eskiHareketSayilir(satirlar, birlesik) {
  let eski = 0;
  let tasinan = 0;
  for (const s of satirlar) {
    eski += s.eski;
    tasinan += s.acilisAdet > 0 ? s.acilis : ocak1Acilis(s) ? s.ocak1 : birlesik ? s.eski : 0;
  }
  return Math.abs(tasinan - eski) <= EPS;
}

/** Devri 1 Ocak tarihiyle girilmiş ürün: 31.12 tarihli açılışı yok, 1 Ocak'taki stok fişi eski bakiyeye eşit (birlestir ile aynı kural). */
const ocak1Acilis = (s) => !(s.acilisAdet > 0) && Math.abs(s.ocak1) > EPS && Math.abs(s.ocak1 - s.eski) <= EPS;

/** İki sıra numarası arasındaki kayıtların hangi dönemde hangi IND aralığına düştüğü: [{ donem, alt, ust }] (alt < IND <= ust; ust null = sonuna kadar). */
function araliklar(plan, liste, altSira, ustSira) {
  const a = siraCoz(altSira);
  const u = siraCoz(ustSira);
  const eskiDonem = plan.aktif.yil > ESKI_YIL ? [...liste].sort((x, y) => y.yil - x.yil).find((x) => x.yil <= ESKI_YIL) : plan.aktif;
  const out = [];
  if (a.yil === null && eskiDonem) out.push({ donem: eskiDonem, alt: a.ind, ust: u.yil === null ? u.ind : null });
  if (u.yil !== null) {
    for (const d of liste.filter((x) => x.yil > ESKI_YIL && x.yil >= (a.yil ?? 0) && x.yil <= u.yil).sort((x, y) => x.yil - y.yil)) {
      out.push({ donem: d, alt: d.yil === a.yil ? a.ind : 0, ust: d.yil === u.yil ? u.ind : null });
    }
  }
  return out;
}

/** Fişin tarihi: bugün; dönem geride kaldıysa (yeni yıl Vega'da açılmadı) dönemin son günü, yoksa 2026 tablosuna 2027 tarihli fiş yazılırdı. */
function fisTarihi(yil, simdi) {
  const bugun = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate());
  return yil && yil < simdi.getFullYear() ? new Date(yil, 11, 31) : bugun;
}

module.exports = { ESKI_YIL, siraNo, siraCoz, sec, okunacak, devirAyi, birlestir, eskiHareketSayilir, ocak1Acilis, araliklar, fisTarihi };

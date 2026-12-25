// Satıra tıklamak ürünü/rafı/sayımı açar. Ad ya da stok kodu kopyalamak için metin sürüklenerek seçilince tarayıcı bırakılan yerde yine
// tıklama üretir ve sayfa değişirdi (Said, 2026-12-25). Fare basıldığı yerden kaymış ve metin seçiliyse o tıklama yutulur: satır açılmaz,
// bağlantıya gidilmez, satırın kutusu işaretlenmez. Düz tıklama eskisi gibi çalışır.
// Chromium bağlantının içinden metin seçimi başlatmaz: satır bağlantılarının `href`i fare basılıyken kaldırılır, bırakılınca (tıklamadan
// önce) geri konur.

const ESIK = 4;
const SATIR = 'tr.click, a, label';
const BAGLANTI = '.tbl a[href], a.liste-oge[href]';

/** Bu tıklama metin seçiminin sonu mu: `bas` farenin basıldığı nokta, `bit` bırakıldığı nokta. */
export function secimMi(bas, bit, metin) {
  if (!bas || !String(metin || '').trim()) return false;
  return Math.abs(bit.x - bas.x) >= ESIK || Math.abs(bit.y - bas.y) >= ESIK;
}

export function secimTiklamasi(pencere) {
  let bas = null;
  let birak = null;
  const geriKoy = () => { birak?.(); birak = null; };
  pencere.addEventListener('mousedown', (e) => {
    geriKoy();
    bas = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    const a = bas && e.target.closest?.(BAGLANTI);
    if (!a) return;
    const href = a.getAttribute('href');
    a.removeAttribute('href');
    // Bu arada ekran yenilenip yeni bir adres yazıldıysa o kalır.
    birak = () => { if (!a.hasAttribute('href')) a.setAttribute('href', href); };
  }, true);
  for (const olay of ['mouseup', 'blur']) pencere.addEventListener(olay, geriKoy, true);
  pencere.addEventListener('click', (e) => {
    const b = bas;
    bas = null;
    // Klavyeyle ya da koddan gelen tıklamanın `detail` değeri 0'dır.
    if (!e.detail || !e.target.closest?.(SATIR)) return;
    if (!secimMi(b, { x: e.clientX, y: e.clientY }, pencere.getSelection())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}

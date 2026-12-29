import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ICONS } from './iconData.js';

// ---- API ---------------------------------------------------------------------------------------

const TOKEN = 'ortas-yonetici-belirtec';

export function belirtec() {
  try {
    return localStorage.getItem(TOKEN) || '';
  } catch {
    return '';
  }
}

export function belirtecYaz(t) {
  try {
    if (t) localStorage.setItem(TOKEN, t);
    else localStorage.removeItem(TOKEN);
  } catch {}
}

let oturumDustu = () => {};
export function oturumDinle(f) {
  oturumDustu = f;
}

function coz(t) {
  try {
    return t ? JSON.parse(t) : null;
  } catch {
    return t;
  }
}

/**
 * Cevabın ham metni. Okuma isteği (GET) 45 sn'de cevap gelmezse bırakılır: sunucu takılırsa ekran sonsuza dek boş beklemesin.
 * Yazma istekleri (Vega'ya fiş, Excel aktarma) uzun sürebilir; onlara süre sınırı konmaz.
 */
export async function apiMetin(yol, { method = 'GET', body, sure = method === 'GET' ? 45000 : 0 } = {}) {
  const dur = sure ? new AbortController() : null;
  const zaman = dur ? setTimeout(() => dur.abort(), sure) : null;
  try {
    const r = await fetch('/yonetim/api' + yol, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Yonetici': belirtec() },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: dur ? dur.signal : undefined,
    });
    const t = await r.text();
    if (r.status === 401 && yol !== '/oturum') oturumDustu();
    if (!r.ok) {
      const d = coz(t);
      throw new Error((d && d.error) || `Hata ${r.status}`);
    }
    return t;
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('Sunucu yanıt vermedi (zaman aşımı)');
    throw e;
  } finally {
    clearTimeout(zaman);
  }
}

export async function api(yol, secenek) {
  return coz(await apiMetin(yol, secenek));
}

/** Arayüzde yakalanan hata sunucu günlüğüne (ve destek raporuna) düşer; gönderilemezse sessiz kalır. */
export function hataBildir(mesaj, yigin = '') {
  try {
    apiMetin('/istemci-hata', { method: 'POST', body: { mesaj: String(mesaj).slice(0, 500), yigin: String(yigin || '').slice(0, 4000), yol: window.location.hash }, sure: 10000 }).catch(() => {});
  } catch {}
}

/** CSV vb. indirme: oturum başlığı gerektiği için fetch ile alınıp kaydedilir. */
export async function indir(yol, ad) {
  const r = await fetch('/yonetim/api' + yol, { headers: { 'X-Yonetici': belirtec() } });
  if (!r.ok) throw new Error(`İndirilemedi (${r.status})`);
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = ad;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---- Biçim -------------------------------------------------------------------------------------

export function miktar(x, imza = false) {
  const n = Number(x) || 0;
  const s = Math.abs(n) % 1 === 0 ? Math.abs(n).toLocaleString('tr-TR') : Math.abs(n).toLocaleString('tr-TR', { maximumFractionDigits: 3 });
  if (n < 0) return '−' + s;
  return (imza && n > 0 ? '+' : '') + s;
}

export function tarihSaat(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleDateString('tr-TR') + ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

/** Terminal sürümü 1.8.0'dan eskiyse belge kilidini bilmez (sürüm bilinmiyorsa uyarı verilmez). */
export function kilitDestegiYok(surum) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(surum || ''));
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a < 1 || (a === 1 && b < 8);
}

/** 2.1.3'ten önceki terminal Gönderim Kabul'ü ürün bazlı listeyle (URUN-) doğru çalışmaz: "Kabulü bitir" listeyi cihazda gizler. */
export function urunKabulDestegiYok(surum) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(surum || ''));
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return a < 2 || (a === 2 && (b < 1 || (b === 1 && c < 3)));
}

export function once(ts) {
  if (!ts) return 'hiç';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'az önce';
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`;
  if (s < 86400) return `${Math.floor(s / 3600)} sa önce`;
  return tarihSaat(ts);
}

export const HAREKET = {
  PUTAWAY: ['Rafa kaldırma', 'b-ok'],
  PUTAWAY_GERI: ['Rafa kaldırma geri alındı', 'b-mute'],
  TRANSFER_IN: ['Transfer giriş', 'b-info'],
  TRANSFER_OUT: ['Transfer çıkış', 'b-info'],
  PICK: ['Raftan alma', 'b-warn'],
  SIPARIS: ['Sipariş toplama', 'b-warn'],
  SIPARIS_GERI: ['Sipariş toplaması geri alındı', 'b-mute'],
  TRANSFER_OUT_DEPO: ['Depoya gönderim', 'b-info'],
  TRANSFER_IN_DEPO: ['Depodan kabul', 'b-ok'],
  DEPO_BIRLESTIR: ['Bekleme deposu geçişi', 'b-mute'],
  COUNT: ['Sayım', 'b-acc'],
  ARRANGE: ['Raf düzenleme', 'b-acc'],
  IMPORT: ['Excel', 'b-mute'],
  ADJUST: ['Düzeltme', 'b-warn'],
};

export const SAYIM_DURUM = {
  OPEN: ['Sayılıyor', 'b-info'],
  CLOSED: ['Onay bekliyor', 'b-warn'],
  APPROVED: ['Onaylandı', 'b-ok'],
  CANCELLED: ['İptal', 'b-mute'],
};

// ---- Yönlendirme (hash) ------------------------------------------------------------------------

export function useHash() {
  const [h, setH] = useState(() => window.location.hash.slice(1) || '/ozet');
  useEffect(() => {
    const f = () => setH(window.location.hash.slice(1) || '/ozet');
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return h;
}

export function git(yol) {
  window.location.hash = yol;
}

// ---- Bağlam: değişiklik sayacı ve bildirimler ------------------------------------------------

export const Ctx = createContext({ surum: 0, toast: () => {}, durum: null, yenile: () => {}, paletAc: () => {}, yardimAc: () => {}, sayfaTus: {} });
export const useApp = () => useContext(Ctx);

/** Depo süzgeci ve depo listesi. `qs`: istek sonuna eklenecek "&depo=.." (bütün depolarda boş). */
export function useDepo() {
  const { depo, setDepo, durum } = useApp();
  const depolar = durum?.depolar || [];
  const ad = (ind) => depolar.find((d) => d.ind === Number(ind))?.ad || String(ind ?? '');
  return { depo, setDepo, depolar, ad, cok: depolar.length > 1, varsayilan: durum?.varsayilanDepo, qs: depo ? `&depo=${depo}` : '' };
}

/** Değer `ms` boyunca değişmeyince döner: yazarken ya da art arda işaretlerken her adımda istek gitmesin. */
export function useGecikmeli(deger, ms = 300) {
  const [d, setD] = useState(deger);
  useEffect(() => {
    const t = setTimeout(() => setD(deger), ms);
    return () => clearTimeout(t);
  }, [deger, ms]);
  return d;
}

/**
 * Sunucu verisi; sunucuda değişiklik olunca (surum) kendiliğinden yeniden yüklenir.
 *
 * Terminaller çalışırken sayaç birkaç saniyede bir artar. Eskiden her artışta açık sayfanın verisi baştan çekiliyor (raf
 * listesi 70 bin satır), tablo silinip yeniden çiziliyordu; hem sunucu hem bu ekran kasılıyordu. Artık:
 *  - sayaç değişince en çok `enAz` ms'de bir yenilenir (ağır listelerde 20 sn),
 *  - bu yenileme sessizdir (tablo yerinde durur, "yükleniyor" çıkmaz),
 *  - cevap bir öncekiyle aynıysa ekran hiç yeniden çizilmez,
 *  - pencere görünmüyorken (simge durumunda, başka sekmede) yenilenmez; görününce bir kez yenilenir.
 */
export function useVeri(yol, bag = [], { enAz = 4000 } = {}) {
  const { surum, yenileSayac } = useApp();
  const ilkSayac = useRef(yenileSayac);
  const [veri, setVeriHam] = useState(null);
  const [hata, setHata] = useState(null);
  const [yukleniyor, setYukleniyor] = useState(true);
  const son = useRef(0);
  const sonMetin = useRef(null);
  const sonYukleme = useRef(0);
  const yuklenenSurum = useRef(surum);
  const guncelSurum = useRef(surum);
  guncelSurum.current = surum;
  const bekleyen = useRef(false);
  const yukle = useCallback(async (secenek) => {
    // Düğmeye doğrudan bağlanabilir (olay nesnesi gelir); yalnız { sessiz: true } sessiz yeniler.
    const sessiz = Boolean(secenek && secenek.sessiz === true);
    if (!yol) return;
    const no = ++son.current;
    if (!sessiz) setYukleniyor(true);
    yuklenenSurum.current = guncelSurum.current;
    try {
      const t = await apiMetin(yol);
      if (no === son.current) {
        if (t !== sonMetin.current) {
          sonMetin.current = t;
          setVeriHam(coz(t));
        }
        setHata(null);
      }
    } catch (e) {
      if (no === son.current) setHata(e.message);
    } finally {
      if (no === son.current) {
        sonYukleme.current = Date.now();
        setYukleniyor(false);
      }
    }
  }, [yol]);
  // Elle değiştirilen veri (iyimser güncelleme) sonraki aynı cevapla ezilebilsin.
  const setVeri = useCallback((v) => {
    sonMetin.current = null;
    setVeriHam(v);
  }, []);
  useEffect(() => {
    yukle();
  }, [yukle, ...bag]);
  // Elle yenileme (R, palet): sayaç artınca beklemeden sessizce yeniden çek.
  useEffect(() => {
    if (yenileSayac === ilkSayac.current) return;
    ilkSayac.current = yenileSayac;
    yukle({ sessiz: true });
  }, [yenileSayac, yukle]);
  useEffect(() => {
    if (surum === yuklenenSurum.current) return undefined;
    const t = setTimeout(() => {
      if (document.hidden) bekleyen.current = true;
      else yukle({ sessiz: true });
    }, Math.max(0, sonYukleme.current + enAz - Date.now()));
    return () => clearTimeout(t);
  }, [surum, yukle, enAz]);
  useEffect(() => {
    const f = () => {
      if (!document.hidden && bekleyen.current) {
        bekleyen.current = false;
        yukle({ sessiz: true });
      }
    };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [yukle]);
  return { veri, hata, yukleniyor, yukle, setVeri };
}

/**
 * Bir sayfa çizilirken hata verirse bütün pencere bomboş kalmasın: hata gösterilir, günlüğe bildirilir, "Yeniden yükle" çıkar.
 * `anahtar` (sayfa yolu) değişince sıfırlanır; başka sayfaya geçince hata ekranı kalkar.
 */
export class HataSiniri extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hata: null, anahtar: props.anahtar };
  }

  static getDerivedStateFromError(hata) {
    return { hata };
  }

  static getDerivedStateFromProps(props, state) {
    return props.anahtar !== state.anahtar ? { hata: null, anahtar: props.anahtar } : null;
  }

  componentDidCatch(hata, bilgi) {
    hataBildir(hata && hata.message, `${(hata && hata.stack) || ''}\n${(bilgi && bilgi.componentStack) || ''}`);
  }

  render() {
    if (!this.state.hata) return this.props.children;
    return (
      <div className="notice err" style={{ margin: 16 }}>
        <Icon name="alert" />
        <div>
          <p><b>Bu ekran gösterilemedi.</b> {String(this.state.hata.message || this.state.hata)}</p>
          <p className="muted small">Hata günlüğe yazıldı. Terminaller ve sunucu çalışmaya devam ediyor.</p>
          <div className="btns" style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={() => window.location.reload()}>Yeniden yükle</button>
          </div>
        </div>
      </div>
    );
  }
}

// ---- Bileşenler --------------------------------------------------------------------------------

export function Icon({ name, size = 18, className = '' }) {
  return <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] || '' }} />;
}

/** Düğme. `kisayol="X"`: tuş düğmenin üstünde yazılır ve sayfada metin kutusu odakta değilken basılınca düğme tıklanır. */
export function Btn({ icon, children, kind = '', size = '', busy = false, kisayol = '', ...rest }) {
  return (
    <button type="button" className={`btn ${kind} ${size}`} disabled={busy || rest.disabled} data-kisayol={kisayol || undefined} {...rest}>
      {busy ? <Icon name="refresh" size={16} className="spin" /> : icon ? <Icon name={icon} size={16} /> : null}
      {children}
      {kisayol && <kbd className="kbd">{kisayol}</kbd>}
    </button>
  );
}

/** Kısayol tuşu rozeti (yalnız görüntü). */
export function Tus({ children }) {
  return <kbd className="kbd">{children}</kbd>;
}

/** Alt çizgili sekmeler; ← → ile değişir (kısayol yöneticisi data-sekme'yi arar). `sayilar`: { anahtar: sayı } küçük rozet. */
export function Sekmeler({ sekmeler, deger, degis, ipucu = true }) {
  return (
    <div className="sekmeler" data-sekme>
      {sekmeler.map(([k, ad]) => (
        <button key={k} type="button" className={deger === k ? 'on' : ''} onClick={() => degis(k)}>
          {ad}
        </button>
      ))}
      {ipucu && <span className="ip">← → ile sekme değiştir</span>}
    </div>
  );
}

/** Sağ üstteki komut kutusu: tıklayınca ya da Ctrl K ile komut paleti açılır. */
export function AraDugmesi() {
  const { paletAc } = useApp();
  return (
    <button type="button" className="ara-dugme no-print" onClick={() => paletAc()}>
      <Icon name="search" size={18} />
      <span>Ara ya da komut yaz</span>
      <kbd className="kbd">Ctrl K</kbd>
    </button>
  );
}

export function Modal({ baslik, kapat, children, alt, genis = false }) {
  useEffect(() => {
    const f = (e) => e.key === 'Escape' && kapat();
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [kapat]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && kapat()}>
      <div className={`modal ${genis ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{baslik}</h2>
          <Btn kind="ghost" size="sm" icon="x" onClick={kapat} aria-label="Kapat">Kapat <kbd className="kbd">Esc</kbd></Btn>
        </div>
        <div className="modal-body">{children}</div>
        {alt && <div className="modal-foot">{alt}</div>}
      </div>
    </div>
  );
}

export function Alan({ etiket, ipucu, children }) {
  return (
    <label className="field">
      <span>{etiket}</span>
      {children}
      {ipucu && <small className="hint">{ipucu}</small>}
    </label>
  );
}

export function Durum({ yukleniyor, hata, bos, children }) {
  if (hata) return <div className="notice err" style={{ margin: 16 }}><Icon name="alert" /><p>{hata}</p></div>;
  if (yukleniyor) return <div className="empty"><Icon name="refresh" className="spin" /></div>;
  if (bos) return <div className="empty">{bos}</div>;
  return children;
}

export function Rozet({ tur, children }) {
  return <span className={`badge ${tur}`}>{children}</span>;
}

export function Ara({ deger, degis, yer = 'Ara…', otomatik = false, buyuk = false }) {
  return (
    <div className={`search ${buyuk ? 'buyuk' : ''}`} style={buyuk ? undefined : { minWidth: 240, flex: '0 1 340px' }}>
      <Icon name="search" size={buyuk ? 20 : 16} />
      <input className="inp" value={deger} onChange={(e) => degis(e.target.value)} placeholder={yer} autoFocus={otomatik} />
      {buyuk && <kbd className="kbd">/</kbd>}
    </div>
  );
}

export function Secim({ secenekler, deger, degis, sekme = false }) {
  return (
    <div className="seg" data-sekme={sekme ? '' : undefined}>
      {secenekler.map(([k, ad]) => (
        <button key={k} className={deger === k ? 'on' : ''} onClick={() => degis(k)} type="button">
          {ad}
        </button>
      ))}
    </div>
  );
}

export function Ilerleme({ oran }) {
  return (
    <div className="progress" title={`%${Math.round(oran * 100)}`}>
      <i style={{ width: `${Math.max(0, Math.min(1, oran)) * 100}%` }} />
    </div>
  );
}

/** Sayfa başka bir sayfanın içinde (sekme, rapor katalogu) gösterilirken kendi başlığını ve arama kutusunu çizmez; yalnız eylem düğmeleri kalır. */
export const GomuluCtx = createContext(false);

export function SayfaBaslik({ baslik, alt, geri, children }) {
  const gomulu = useContext(GomuluCtx);
  // 'panel': liste + ayrıntı düzeninde ayrıntı bölmesi; küçük başlık solda, eylemler sağda.
  if (gomulu === 'panel') {
    return (
      <div className="panel-baslik">
        <div className="metin">
          <h2>{baslik}</h2>
          {alt && <div className="sub">{alt}</div>}
        </div>
        <div className="grow" />
        {children && <div className="eylem">{children}</div>}
      </div>
    );
  }
  if (gomulu) return children ? <div className="page-head"><div className="grow" />{children}</div> : null;
  return (
    <>
      {geri && (
        <a className="back" href={'#' + geri[0]}>
          <Icon name="chevronLeft" size={16} /> {geri[1]}
        </a>
      )}
      <div className="page-head">
        <div className="baslik">
          <h1>{baslik}</h1>
          {alt && <div className="sub">{alt}</div>}
        </div>
        <div className="grow" />
        {children}
        <AraDugmesi />
      </div>
    </>
  );
}

/** Onay soran düğme: tıklanınca pencere açar. */
export function useOnay() {
  const [s, setS] = useState(null);
  const sor = (baslik, metin, { tamam = 'Evet', tehlike = false } = {}) =>
    new Promise((res) => setS({ baslik, metin, tamam, tehlike, res }));
  const pencere = s && (
    <Modal
      baslik={s.baslik}
      kapat={() => { s.res(false); setS(null); }}
      alt={
        <>
          <Btn onClick={() => { s.res(false); setS(null); }}>Vazgeç</Btn>
          <Btn kind={s.tehlike ? 'danger solid' : 'primary'} onClick={() => { s.res(true); setS(null); }}>{s.tamam}</Btn>
        </>
      }
    >
      <p style={{ margin: 0, whiteSpace: 'pre-line' }}>{s.metin}</p>
    </Modal>
  );
  return [sor, pencere];
}

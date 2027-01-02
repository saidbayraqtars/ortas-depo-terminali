import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, belirtecYaz, Btn, Ctx, HataSiniri, Icon, oturumDinle, useHash } from './lib.jsx';
import { KisayolListesi, Palet, useKisayollar } from './kisayol.jsx';
import Ozet from './sayfalar/Ozet.jsx';
import { DevirUyarisi } from './sayfalar/VegaDurum.jsx';
import Kabul, { KabulDetay } from './sayfalar/Kabul.jsx';
import Urunler from './sayfalar/Urunler.jsx';
import Raflar, { RafDetay } from './sayfalar/Raflar.jsx';
import Sayimlar from './sayfalar/Sayimlar.jsx';
import SayimBirlestir from './sayfalar/SayimBirlestir.jsx';
import TekRaf from './sayfalar/TekRaf.jsx';
import Transferler from './sayfalar/Transferler.jsx';
import Siparisler from './sayfalar/Siparisler.jsx';
import KullanicilarCihazlar from './sayfalar/KullanicilarCihazlar.jsx';
import RaporKatalog from './sayfalar/RaporKatalog.jsx';
import Ayarlar from './sayfalar/Ayarlar.jsx';
import Kurulum, { KURULUM_ANAHTAR } from './sayfalar/Kurulum.jsx';

/**
 * Sol menü. Her satır görünür sırasıyla 1-9, 0 tuşuna bağlanır (Siparişler yoksa sonrakiler birer yukarı kayar; numara
 * her zaman satırın yanında yazılıdır). `gorunur`: veri kaynağı o özelliği destekliyorsa görünür.
 */
const MENU = [
  { grup: 'Bugün' },
  { yol: '/ozet', ikon: 'home', ad: 'Özet' },
  { yol: '/kabul', ikon: 'package', ad: 'Mal kabul', sayi: (d) => d?.sayilar.bekleyenUrun },
  { yol: '/siparisler', ikon: 'upload', ad: 'Siparişler', sayi: (d) => (d?.sayilar.siparisBekleyen || 0) + (d?.sayilar.siparisHazirlanan || 0), gorunur: (d) => Boolean(d?.kaynak?.yetenekler?.siparis && d?.siparisAcik) },
  { yol: '/transfer', ikon: 'truck', ad: 'Transferler', sayi: (d) => d?.sayilar.transferDikkat },
  { yol: '/sayimlar', ikon: 'count', ad: 'Sayımlar', sayi: (d) => d?.sayilar.onayBekleyen },
  { grup: 'Stok' },
  { yol: '/urunler', ikon: 'box', ad: 'Ürünler' },
  { yol: '/raflar', ikon: 'layers', ad: 'Raflar' },
  { yol: '/tek-raf', ikon: 'layers', ad: 'Tek rafa düşür', sayi: (d) => d?.sayilar.tekRaf },
  { grup: 'Raporlar' },
  { yol: '/raporlar', ikon: 'folder', ad: 'Raporlar' },
  { grup: 'Yönetim' },
  { yol: '/kullanicilar', ikon: 'users', ad: 'Kullanıcılar ve cihazlar' },
  { yol: '/ayarlar', ikon: 'settings', ad: 'Ayarlar' },
];

/** Menüde satırı olmayan sayfalar hangi satırı seçili gösterir. */
const ESLE = {
  '/urun': '/urunler',
  '/siparis': '/siparisler',
  '/raf': '/raflar',
  '/sayim': '/sayimlar',
  '/sayim-birlestir': '/sayimlar',
  '/sayimlar-birlikte': '/sayimlar',
  '/sayim-donemi': '/sayimlar',
  '/cihazlar': '/kullanicilar',
  '/bekleme': '/ayarlar',
  '/hareketler': '/raporlar',
  '/vega-yazimlari': '/raporlar',
};

/** Ctrl K paletinde aranabilen, menüde satırı olmayan sayfalar. */
const EK_SAYFALAR = [
  { yol: '/bekleme', ikon: 'calendar', ad: 'Bekleme depoları', anahtar: ['ayarlar', 'mahsup'] },
  { yol: '/cihazlar', ikon: 'mobile', ad: 'Cihazlar', anahtar: ['terminal', 'qr'] },
  { yol: '/kurulum', ikon: 'database', ad: 'Kurulum sihirbazı', anahtar: ['ilk açılış', 'vega', 'bağlantı', 'firma'] },
  { yol: '/sayim-birlestir', ikon: 'count', ad: 'Sayımları birleştir', anahtar: ['sayım', 'parça', 'toplam', 'fark'] },
  { yol: '/raporlar/sayim-sonucu', ikon: 'count', ad: 'Sayım sonucu (toplam)', anahtar: ['rapor', 'fark', 'eksik', 'fazla'] },
  { yol: '/raporlar/calisan', ikon: 'folder', ad: 'Çalışan performansı', anahtar: ['rapor', 'prim'] },
  { yol: '/raporlar/hareketler', ikon: 'history', ad: 'Rafa kaldırma günlüğü ve hareketler', anahtar: ['rapor', 'hareket'] },
  { yol: '/raporlar/vega-yazimlari', ikon: 'undo', ad: "Vega'ya yazılanlar", anahtar: ['rapor', 'geri al', 'fiş'] },
];

function Sayfa({ yol }) {
  const [kok, a, b] = yol.split('/').filter(Boolean).concat(['', '']);
  const p = decodeURIComponent(a || '');
  switch (kok) {
    case 'kabul':
      return p ? <KabulDetay id={p} /> : <Kabul />;
    case 'urunler':
    case 'urun':
      return <Urunler secili={kok === 'urun' ? p : ''} />;
    case 'raflar':
      return <Raflar />;
    case 'raf':
      return <RafDetay depo={Number(p)} kod={decodeURIComponent(b || '')} />;
    case 'sayimlar':
    case 'sayim':
      return <Sayimlar secili={kok === 'sayim' ? p : ''} />;
    case 'sayim-donemi':
      return <Sayimlar donem={p || ''} />;
    case 'sayimlar-birlikte':
      return <Sayimlar birlikte={p || ''} />;
    case 'sayim-birlestir':
      return <SayimBirlestir secili={p} />;
    case 'bekleme':
      return <Ayarlar kategori="bekleme" />;
    case 'tek-raf':
      return <TekRaf />;
    case 'transfer':
      return <Transferler />;
    case 'siparisler':
    case 'siparis':
      return <Siparisler secili={kok === 'siparis' ? p : ''} />;
    case 'raporlar':
      return <RaporKatalog anahtar={p} secim={decodeURIComponent(b || '')} />;
    case 'hareketler':
      return <RaporKatalog anahtar="hareketler" />;
    case 'vega-yazimlari':
      return <RaporKatalog anahtar="vega-yazimlari" />;
    case 'kullanicilar':
      return <KullanicilarCihazlar sekme="kullanicilar" />;
    case 'cihazlar':
      return <KullanicilarCihazlar sekme="cihazlar" />;
    case 'ayarlar':
      return <Ayarlar kategori={p} />;
    default:
      return <Ozet />;
  }
}

/** Seçilen logo (B, koli): marka/taslak/isaret-B-koyu.svg. */
/** Logo işareti (marka B, koli). Açık zeminde (kurulum) petrol, koyu menüde açık deniz rengi. */
function Isaret({ renk = '#8fd3dc' }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <path d="M50 14 L81 32 L81 68 L50 86 L19 68 L19 32 Z" fill="none" stroke={renk} strokeWidth="8" strokeLinejoin="round" />
      <path d="M19 32 L50 50 L81 32 M50 50 L50 86" fill="none" stroke={renk} strokeWidth="8" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx="50" cy="14" r="8.5" fill="#e8613f" />
    </svg>
  );
}

function Marka({ alt, acik = false }) {
  return (
    <div className="brand">
      <div className="brand-mark"><Isaret renk={acik ? '#0e5b6e' : undefined} /></div>
      <div><b>ARC <i>Depo</i></b>{alt && <span>{alt}</span>}</div>
    </div>
  );
}

function Giris({ tamam }) {
  const [parola, setParola] = useState('');
  const [hata, setHata] = useState('');
  const [bilgi, setBilgi] = useState(null);
  useEffect(() => {
    api('/oturum').then(setBilgi).catch(() => {});
  }, []);
  const gir = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/oturum', { method: 'POST', body: { parola } });
      belirtecYaz(r.belirtec);
      tamam();
    } catch (er) {
      setHata(er.message);
    }
  };
  return (
    <div className="login">
      <form className="card" onSubmit={gir}>
        <Marka alt="Yönetici" />
        {bilgi && !bilgi.parolaVar ? (
          <div className="notice warn"><Icon name="lock" /><p>Ağdan yönetim için önce sunucu bilgisayarında Ayarlar › Güvenlik'ten yönetici parolası belirleyin.</p></div>
        ) : (
          <>
            <label className="field">
              <span>Yönetici parolası</span>
              <input className="inp" type="password" value={parola} onChange={(e) => setParola(e.target.value)} autoFocus />
            </label>
            {hata && <div className="notice err"><p>{hata}</p></div>}
            <button className="btn primary" type="submit">Giriş</button>
          </>
        )}
      </form>
    </div>
  );
}

const KAYNAK_AD = { vega: 'Vega', arcteknik: 'ArcTeknik' };

export default function App() {
  const yol = useHash();
  const [durum, setDurum] = useState(null);
  const [degisiklik, setDegisiklik] = useState(0);
  const [yenileSayac, setYenileSayac] = useState(0);
  // Yönetim ekranının depo süzgeci: '' = bütün depolar. Bu bilgisayarda hatırlanır.
  const [depo, setDepoState] = useState(() => {
    try {
      return localStorage.getItem('ortas-depo') || '';
    } catch {
      return '';
    }
  });
  const setDepo = (d) => {
    setDepoState(d);
    try {
      localStorage.setItem('ortas-depo', d);
    } catch {}
  };
  const [oturum, setOturum] = useState(null); // null: bilinmiyor
  const [toasts, setToasts] = useState([]);
  const [palet, setPalet] = useState(false);
  const [yardim, setYardim] = useState(false);
  const tid = useRef(0);

  const toast = useCallback((metin, hata = false) => {
    const id = ++tid.current;
    setToasts((t) => [...t, { id, metin, hata }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), hata ? 7000 : 3500);
  }, []);

  const durumAl = useCallback(async () => {
    try {
      const d = await api('/durum');
      setDurum(d);
      setDegisiklik((s) => (s !== d.degisiklik ? d.degisiklik : s));
    } catch {}
  }, []);

  // Elle yenile (R ya da palet): durum yeniden sorulur, açık sayfanın verisi hemen yeniden çekilir.
  const elleYenile = useCallback(() => {
    durumAl();
    setYenileSayac((c) => c + 1);
    toast('Yenilendi');
  }, [durumAl, toast]);

  // Sunucuya ulaşılamazsa (program yeni açıldı, sunucu meşgul) boş ekranda kalınmaz: durum yazılır, kendiliğinden yeniden denenir.
  const [baglanti, setBaglanti] = useState('');
  useEffect(() => {
    oturumDinle(() => setOturum(false));
    let bitti = false;
    let zaman = null;
    const dene = () =>
      api('/oturum', { sure: 15000 })
        .then((o) => !bitti && setOturum(o.girildi))
        .catch((e) => {
          if (bitti) return;
          setBaglanti(e.message || 'Sunucuya ulaşılamadı');
          zaman = setTimeout(dene, 2000);
        });
    dene();
    return () => {
      bitti = true;
      clearTimeout(zaman);
    };
  }, []);

  // Durum 5 sn'de bir sorulur; pencere görünmüyorken (simge durumunda) sorulmaz, görününce hemen sorulur.
  useEffect(() => {
    if (!oturum) return undefined;
    durumAl();
    const t = setInterval(() => !document.hidden && durumAl(), 5000);
    const gorun = () => !document.hidden && durumAl();
    document.addEventListener('visibilitychange', gorun);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', gorun);
    };
  }, [oturum, durumAl]);

  const menu = useMemo(() => {
    let n = 0;
    const gorunen = [];
    const sonuc = [];
    for (const m of MENU) {
      if (m.grup) {
        sonuc.push(m);
        continue;
      }
      if (m.gorunur && !m.gorunur(durum)) continue;
      const tus = n < 10 ? String((n + 1) % 10) : '';
      n += 1;
      gorunen.push({ ...m, tus });
      sonuc.push({ ...m, tus });
    }
    return { sonuc, gorunen };
  }, [durum]);

  const sayfaTus = useMemo(() => Object.fromEntries(menu.gorunen.map((m) => [m.yol, m.tus])), [menu]);
  const sayfaListesi = useMemo(
    () => [
      ...menu.gorunen.map((m) => ({ yol: m.yol, ikon: m.ikon, ad: m.ad, tus: m.tus })),
      ...EK_SAYFALAR,
    ],
    [menu],
  );

  const paletAc = useCallback(() => setPalet(true), []);
  const yardimAc = useCallback(() => setYardim(true), []);
  const detayMi = () => {
    const [k, a] = window.location.hash.slice(1).split('/').filter(Boolean);
    return k === 'raf' || (k === 'kabul' && Boolean(a));
  };
  useKisayollar({
    sayfalar: menu.gorunen.map((m) => m.yol),
    paletAc,
    yardimAc,
    yenile: elleYenile,
    geriAc: detayMi,
  });

  const eylemler = useMemo(
    () => [
      {
        ad: 'Veri kaynağını şimdi yenile',
        ikon: 'refresh',
        calistir: async () => {
          try {
            const r = await api('/vega/yenile', { method: 'POST' });
            if (r.ok) toast('Veri kaynağı yenilendi');
            else toast(r.hata || 'Veri kaynağı okunamadı', true);
            durumAl();
          } catch (e) {
            toast(e.message, true);
          }
        },
      },
      { ad: 'Bu ekranı yenile', ikon: 'refresh', ip: 'R', calistir: elleYenile },
      { ad: 'Kısayolları göster', ikon: 'info', ip: '?', calistir: () => setYardim(true) },
    ],
    [toast, durumAl, elleYenile],
  );

  if (oturum === null) {
    return (
      <div className="login">
        <div className="card" style={{ textAlign: 'center' }}>
          <div className="empty"><Icon name="refresh" className="spin" /></div>
          <p className="muted">{baglanti ? `Sunucu bekleniyor: ${baglanti}. Yeniden deneniyor…` : 'Yükleniyor…'}</p>
        </div>
      </div>
    );
  }
  if (!oturum) return <Giris tamam={() => setOturum(true)} />;

  // İlk açılış: veri kaynağı ayarlanmamışsa ve bu bilgisayarda sihirbaz bitirilmemiş ya da atlanmamışsa sihirbaz açılır.
  // Ctrl K › Kurulum sihirbazı ile (#/kurulum) her zaman açılır.
  const kurulumAcik = yol.startsWith('/kurulum') || (durum && !durum.vega?.hazir && !localStorage.getItem(KURULUM_ANAHTAR));
  if (kurulumAcik) {
    return (
      <Ctx.Provider value={{ surum: degisiklik, yenileSayac, toast, durum, yenile: durumAl, depo, setDepo, paletAc, yardimAc, sayfaTus }}>
        <Kurulum marka={<Marka acik />} bitti={() => { window.location.hash = '/ozet'; durumAl(); }} />
        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.hata ? 'err' : ''}`}><Icon name={t.hata ? 'alert' : 'check'} size={16} /> {t.metin}</div>
          ))}
        </div>
      </Ctx.Provider>
    );
  }

  const aktif = '/' + (yol.split('/')[1] || 'ozet');
  const secili = ESLE[aktif] || aktif;
  const v = durum?.vega;
  const kaynakAd = KAYNAK_AD[durum?.kaynak?.tur] || 'Veri kaynağı';
  const acikTerminal = (durum?.cihazlar || []).filter((c) => c.active && c.last_seen && Date.now() - c.last_seen < 3 * 60 * 1000).length;
  const kaynakDurum = v?.ok ? ['', 'bağlı'] : v?.calisiyor || (v?.hazir && !v?.hata) ? ['bekle', 'okunuyor'] : ['yok', 'yok'];

  return (
    <Ctx.Provider value={{ surum: degisiklik + yenileSayac / 1000, yenileSayac, toast, durum, yenile: durumAl, depo, setDepo, paletAc, yardimAc, sayfaTus }}>
      <div className="shell">
        <nav className="side">
          <Marka />
          {(durum?.depolar?.length || 0) > 1 && (
            <select className="inp depo-sec" value={depo} onChange={(e) => setDepo(e.target.value)} title="Ekranlarda gösterilecek depo">
              <option value="">Bütün depolar</option>
              {durum.depolar.map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
            </select>
          )}
          {menu.sonuc.map((m) => {
            if (m.grup) return <div key={m.grup} className="nav-grup">{m.grup}</div>;
            const n = m.sayi ? m.sayi(durum) : 0;
            return (
              <a key={m.yol} href={'#' + m.yol} className={`nav-item ${secili === m.yol ? 'on' : ''}`} title={m.ad}>
                <Icon name={m.ikon} size={19} />
                <span className="lbl">{m.ad}</span>
                {n > 0 && <span className="badge-n">{n}</span>}
                {m.tus && <kbd className="kbd">{m.tus}</kbd>}
              </a>
            );
          })}
          <div className="side-foot">
            <a className="durum" href="#/ayarlar" title={v?.hata || 'Veri kaynağı bağlantı durumu'}>
              <span className={`nokta ${kaynakDurum[0]}`} />
              {kaynakAd} {kaynakDurum[1]} · {acikTerminal} terminal açık
            </a>
            {(durum?.adresler || []).slice(0, 1).map((a) => (
              <div key={a.ip} className="addr">http://{a.ip}:{durum.port}</div>
            ))}
            <div>Sürüm {durum?.surum} · <a href="#" style={{ color: 'inherit' }} onClick={(e) => { e.preventDefault(); setYardim(true); }}>Kısayollar ?</a></div>
          </div>
        </nav>
        <main className="main">
          <div className="page">
            <DevirUyarisi />
            <HataSiniri anahtar={yol}>
              <Sayfa yol={yol} />
            </HataSiniri>
          </div>
        </main>
      </div>
      {palet && <Palet kapat={() => setPalet(false)} sayfalar={sayfaListesi} eylemler={eylemler} varsayilanDepo={durum?.varsayilanDepo} />}
      {yardim && <KisayolListesi kapat={() => setYardim(false)} />}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.hata ? 'err' : ''}`}>
            <Icon name={t.hata ? 'alert' : 'check'} size={16} /> {t.metin}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export { Btn };

import React, { useEffect, useState } from 'react';
import { Alan, api, Btn, Icon, useApp } from '../lib.jsx';
import { QrPenceresi } from './Cihazlar.jsx';

/** Kurulum bittiğini ya da atlandığını bu bilgisayarda hatırlar; veri kaynağı ayarlandıktan sonra sihirbaz kendiliğinden açılmaz. */
export const KURULUM_ANAHTAR = 'arcdepo.kurulum';

/** SQL Server sürücüsünün İngilizce hatası yerine ne yapılacağını söyleyen metin; asıl hata parantezde kalır (destek için). */
function baglantiHatasi(m = '') {
  if (/login failed/i.test(m)) return `Kullanıcı adı ya da parola kabul edilmedi. Vega'nın SQL kullanıcısını kontrol edin. (${m})`;
  if (/failed to connect|could not connect|ECONNREFUSED|ETIMEOUT|getaddrinfo|ENOTFOUND/i.test(m)) return `Vega sunucusuna ulaşılamadı. Sunucu adı ve port doğru mu, SQL Server hizmeti açık mı, güvenlik duvarı izin veriyor mu? (${m})`;
  if (/cannot open database|database .* does not exist/i.test(m)) return `Veritabanı bulunamadı. Veritabanı adını boş bırakmayı ya da Vega kurulumundaki adı deneyin. (${m})`;
  return m;
}

const ADIMLAR = ['Veri kaynağı', 'Bağlantı', 'Firma ve depolar', 'Terminaller'];

/**
 * İlk açılış sihirbazı (tasarım y12): 1) veri kaynağı, 2) bağlantı denemesi, 3) firma, dönem ve depolar, 4) terminalin
 * bağlanması (QR). Vega adımları Ayarlar › Veri kaynağı'ndaki Vega bölümünün sadeleşmiş hali; aynı uçları kullanır.
 * ArcTeknik bu sürümde yok, kartı "Yakında" olarak görünür ve seçilemez.
 */
export default function Kurulum({ bitti, marka }) {
  const { toast, durum, yenile } = useApp();
  const [adim, setAdim] = useState(0);
  const [v, setV] = useState({ server: '', port: '', database: '', user: '', password: '', firma: null, donem: null, depo: null, depolar: [] });
  const [kayitli, setKayitli] = useState(false);
  const [firmalar, setFirmalar] = useState(null);
  const [donemler, setDonemler] = useState([]);
  const [depolar, setDepolar] = useState([]);
  const [mesgul, setMesgul] = useState('');
  const [cihazAd, setCihazAd] = useState('TRM-01');
  const [qr, setQr] = useState(null);
  const [eklenen, setEklenen] = useState([]);

  // Daha önce yarım bırakılmış ayar varsa alanlar dolu gelir (parola sunucudan gelmez).
  useEffect(() => {
    api('/ayarlar').then((a) => {
      setV((x) => ({ ...x, ...a.vega, password: '', depolar: a.vega.depolar || [] }));
      setKayitli(Boolean(a.vega.hasPassword));
    }).catch(() => {});
  }, []);

  const d = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const govde = () => ({ ...v, ...(v.password ? {} : { password: undefined }) });

  const dene = async () => {
    setMesgul('dene');
    try {
      const r = await api('/vega/dene', { method: 'POST', body: govde() });
      setFirmalar(r.firmalar);
      if (r.firmalar.length === 1) await firmaSec(r.firmalar[0].ind, true);
      setAdim(2);
    } catch (e) {
      toast(baglantiHatasi(e.message), true);
    } finally {
      setMesgul('');
    }
  };

  const firmaSec = async (firma, sessiz) => {
    const f = Number(firma) || null;
    setV((x) => ({ ...x, firma: f, donem: null, depo: null, depolar: [] }));
    setDonemler([]);
    setDepolar([]);
    if (!f) return;
    try {
      const [dn, dp] = await Promise.all([
        api('/vega/donemler', { method: 'POST', body: { ...govde(), firma: f } }),
        api('/vega/depolar', { method: 'POST', body: { ...govde(), firma: f } }),
      ]);
      setDonemler(dn);
      setDepolar(dp);
    } catch (e) {
      if (!sessiz) toast(e.message, true);
    }
  };

  const depoIsaret = (ind) => setV((y) => {
    const var_ = y.depolar.map(Number).includes(ind);
    const yeni = var_ ? y.depolar.filter((x) => Number(x) !== ind) : [...y.depolar, ind];
    return { ...y, depolar: yeni, depo: !yeni.length || yeni.map(Number).includes(Number(y.depo)) ? y.depo : null };
  });
  const kullanilan = v.depolar.length ? depolar.filter((x) => v.depolar.map(Number).includes(x.ind)) : depolar;

  const kaydet = async () => {
    setMesgul('kaydet');
    try {
      await api('/ayarlar', {
        method: 'PUT',
        body: { vega: { ...govde(), firma: Number(v.firma), donem: v.donem ? Number(v.donem) : null, depo: v.depo ? Number(v.depo) : null, depolar: v.depolar.map(Number) } },
      });
      yenile();
      setAdim(3);
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul('');
    }
  };

  const cihazEkle = async () => {
    try {
      const r = await api('/cihazlar', { method: 'POST', body: { name: cihazAd } });
      const c = { id: r.id, key: r.key, name: cihazAd.trim() };
      setEklenen((l) => [...l, c]);
      setQr(c);
      setCihazAd(`TRM-${String(eklenen.length + 2).padStart(2, '0')}`);
    } catch (e) {
      toast(e.message, true);
    }
  };

  const bitir = () => {
    localStorage.setItem(KURULUM_ANAHTAR, 'bitti');
    bitti();
  };

  const ileri = adim === 0 ? () => setAdim(1)
    : adim === 1 ? dene
      : adim === 2 ? kaydet
        : bitir;
  const ileriAd = adim === 1 ? 'Bağlantıyı dene' : adim === 2 ? 'Kaydet ve devam' : adim === 3 ? 'Bitir' : 'Devam';
  const ileriOlur = adim === 1 ? Boolean(v.server && v.user && (v.password || kayitli)) : adim === 2 ? Boolean(v.firma) : true;

  // Enter ileri götürür (metin kutusunda da); pencere (QR) açıkken çalışmaz.
  useEffect(() => {
    const tus = (e) => {
      if (e.key !== 'Enter' || qr || e.target?.tagName === 'SELECT') return;
      if (adim === 3 && e.target?.dataset?.cihaz) return;
      if (!ileriOlur || mesgul) return;
      e.preventDefault();
      ileri();
    };
    window.addEventListener('keydown', tus);
    return () => window.removeEventListener('keydown', tus);
  });

  return (
    <div className="kurulum">
      <div className="kurulum-ic">
        <div className="kurulum-marka">{marka}</div>
        <p className="kurulum-alt">{[
          'Kuruluma hoş geldiniz. Önce verinin nereden geleceğini seçin.',
          'Vega SQL Server bağlantısı. Bilgiler Vega kurulumundaki bağlantı ayarıyla aynıdır.',
          'Hangi firma ve depolarla çalışılacak?',
          'Terminalleri bağlayın. Her terminal için bir cihaz ekleyip QR kodunu okutun; sonra da eklenebilir.',
        ][adim]}</p>
        <div className="kurulum-adim">
          {ADIMLAR.map((a, i) => <i key={a} className={i <= adim ? 'on' : ''} title={a} />)}
        </div>

        {adim === 0 && (
          <div className="grid g2">
            <button type="button" className="kaynak-kart on" onClick={() => setAdim(1)}>
              <Icon name="database" size={30} />
              <b>Vega</b>
              <span>Aynı yerel ağdaki Vega SQL Server veritabanına doğrudan bağlanır. Bugünkü Ortaş kurulumu böyle.</span>
              <em className="badge b-acc">Seçili</em>
            </button>
            <div className="kaynak-kart kapali" aria-disabled="true">
              <Icon name="cloudUpload" size={30} />
              <b>ArcTeknik</b>
              <span>Firma bilgisi ya da API anahtarıyla bağlanır. Bu sürümde yok, sonraki sürümde eklenecek.</span>
              <em className="badge b-mute">Yakında</em>
            </div>
          </div>
        )}

        {adim === 1 && (
          <div className="card card-pad">
            <div className="grid g2">
              <Alan etiket="SQL Server" ipucu="Örnek: SUNUCU\SQLEXPRESS ya da 192.168.1.10"><input className="inp mono" value={v.server || ''} onChange={d('server')} autoFocus /></Alan>
              <Alan etiket="Port" ipucu="Boş: 1433 ya da adlandırılmış örnek"><input className="inp mono" value={v.port || ''} onChange={d('port')} /></Alan>
              <Alan etiket="Veritabanı" ipucu="Boş: Vega'nın ana veritabanı"><input className="inp mono" value={v.database || ''} onChange={d('database')} /></Alan>
              <Alan etiket="Kullanıcı"><input className="inp mono" value={v.user || ''} onChange={d('user')} /></Alan>
              <Alan etiket="Parola" ipucu={kayitli ? 'Kayıtlı; değiştirmek için yazın' : ''}><input className="inp" type="password" value={v.password} onChange={d('password')} placeholder={kayitli ? '••••••' : ''} /></Alan>
            </div>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Program Vega'yı okur; yalnız onaylanan sayım, transfer ve raf adresi gibi işlerde yazar. Parola bu bilgisayarda şifreli saklanır.</p>
          </div>
        )}

        {adim === 2 && (
          <div className="card card-pad">
            <div className="grid g2">
              <Alan etiket="Firma">
                <select className="inp" value={v.firma || ''} onChange={(e) => firmaSec(e.target.value)}>
                  <option value="">Seçin</option>
                  {(firmalar || []).map((f) => <option key={f.ind} value={f.ind}>F{String(f.ind).padStart(4, '0')} · {f.ad}</option>)}
                </select>
              </Alan>
              <Alan etiket="Dönem" ipucu="Otomatik: yıl değişince yeni dönemi kendisi seçer">
                <select className="inp" value={v.donem || ''} onChange={(e) => setV((x) => ({ ...x, donem: e.target.value ? Number(e.target.value) : null }))}>
                  <option value="">Otomatik (bu yıl)</option>
                  {donemler.map((x) => <option key={x.ind} value={x.ind}>D{String(x.ind).padStart(4, '0')} · {x.yil}</option>)}
                </select>
              </Alan>
            </div>
            {depolar.length > 1 && (
              <Alan etiket="Kullanılan depolar" ipucu="Hiçbiri seçilmezse firmanın bütün depoları. Yalnız sayım depoları ve bekleme depoları sonra Ayarlar'dan işaretlenir.">
                <div className="chip-list" style={{ maxHeight: 180, overflow: 'auto', gap: 10 }}>
                  {depolar.map((x) => (
                    <label key={x.ind} className="check" style={{ minWidth: 180 }}>
                      <input type="checkbox" checked={v.depolar.map(Number).includes(x.ind)} onChange={() => depoIsaret(x.ind)} />
                      <span>{x.ad} <span className="muted small">({x.ind})</span></span>
                    </label>
                  ))}
                </div>
              </Alan>
            )}
            {depolar.length > 0 && (
              <Alan etiket="Varsayılan depo" ipucu="Terminal ilk açılışta bu depoda başlar">
                <select className="inp" value={v.depo || ''} onChange={(e) => setV((x) => ({ ...x, depo: Number(e.target.value) || null }))}>
                  <option value="">İlk depo</option>
                  {kullanilan.map((x) => <option key={x.ind} value={x.ind}>{x.ad} ({x.ind})</option>)}
                </select>
              </Alan>
            )}
          </div>
        )}

        {adim === 3 && (
          <div className="card card-pad">
            {durum?.vega?.hata && <div className="notice warn"><Icon name="warning" /><p>Vega okunurken: {durum.vega.hata}</p></div>}
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <Alan etiket="Cihaz adı" ipucu="Terminalin üstüne yazılan ad; raporlarda görünür">
                <input className="inp mono" data-cihaz="1" value={cihazAd} onChange={(e) => setCihazAd(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && cihazEkle()} style={{ width: 200 }} />
              </Alan>
              <Btn icon="qr" onClick={cihazEkle} disabled={!cihazAd.trim()}>Cihaz ekle, QR göster</Btn>
            </div>
            {eklenen.length > 0 && (
              <div className="chip-list" style={{ marginTop: 10 }}>
                {eklenen.map((c) => <button type="button" key={c.id} className="chip" onClick={() => setQr(c)}><Icon name="qr" size={14} /> {c.name}</button>)}
              </div>
            )}
            <p className="small muted" style={{ margin: '10px 0 0' }}>Kullanıcılar (terminal girişi ve yetkiler) Kullanıcılar ve cihazlar sayfasından eklenir.</p>
          </div>
        )}

        <div className="kurulum-alt-cubuk">
          {adim > 0 ? <Btn onClick={() => setAdim(adim - 1)}>Geri</Btn> : <span />}
          <span style={{ flex: 1 }} />
          {adim < 3 && <a href="#/ozet" className="muted small" onClick={(e) => { e.preventDefault(); bitir(); }}>Şimdilik atla</a>}
          <Btn kind="primary" busy={mesgul !== ''} disabled={!ileriOlur} onClick={ileri}>{ileriAd} <kbd className="kbd">Enter</kbd></Btn>
        </div>
        <p className="kurulum-sonraki">{adim === 0 ? 'Sonraki adımlar: bağlantı denemesi · firma, dönem ve depolar · terminallerin bağlanması (QR)' : `Adım ${adim + 1} / ${ADIMLAR.length}: ${ADIMLAR[adim]}`}</p>
      </div>
      {qr && <QrPenceresi cihaz={qr} kapat={() => setQr(null)} />}
    </div>
  );
}

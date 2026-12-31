import React, { useState } from 'react';
import { api, Btn, Icon, miktar, Rozet, tarihSaat, useApp } from '../lib.jsx';

/** Yıl devri uyarısı, her sayfanın üstünde. Devir yolunda ya da bitmişse görünmez. */
export function DevirUyarisi() {
  const { durum } = useApp();
  const x = durum?.vega?.devir;
  if (!x) return null;
  if (x.kilitli) return <div className="notice err" style={{ marginBottom: 14 }}><Icon name="warning" /><p><b>Program {x.yil} dönemine kilitli, Vega {x.sonraki} dönemine geçmiş.</b> Yeni satışlar ve alışlar görünmüyor, Vega'ya fiş yazılmıyor. <a href="#/ayarlar">Ayarlar › Vega › Dönem</a> alanında "Otomatik" seçip kaydedin.</p></div>;
  if (!x.birlesik || !x.eski || x.acilis / x.eski >= 0.95) return null;
  return <div className="notice info" style={{ marginBottom: 14 }}><Icon name="info" /><p><b>{x.yil} yıl devri {x.acilis ? `sürüyor: ${miktar(x.acilis)} / ${miktar(x.eski)} ürün devredildi` : 'henüz girilmemiş'}.</b> Devri girilmeyen ürünün stoğu {x.onceki} bakiyesiyle okunuyor; sayıma ve rafa kaldırmaya devam edebilirsiniz.</p></div>;
}

/** Depo depo devir durumu; açılışı olmayan ürün kaldıysa "Devir tamam" ile eski bakiye bırakılır. */
function DevirSatiri({ x }) {
  const { toast, yenile } = useApp();
  const [mesgul, setMesgul] = useState(false);
  if (!x?.onceki) return null;
  const isle = async (tamam) => {
    if (tamam && !window.confirm(`Devri girilmemiş ${miktar(x.eski - x.acilis)} ürünün stoğu 0 sayılacak. ${x.yil} devri bütün depolarda bitti mi?`)) return;
    setMesgul(true);
    try {
      const r = await api('/vega/devir-tamam', { method: 'POST', body: { tamam } });
      toast(r.ok ? (tamam ? 'Devir tamam: stok yalnız yeni yıldan okunuyor' : 'Devir yeniden açıldı') : r.hata || 'Vega okunamadı', !r.ok);
      yenile();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  const kalan = x.eski - x.acilis;
  return (
    <>
      <dt>Yıl devri</dt>
      <dd>
        {!x.birlesik ? <>Tamam, stok yalnız {x.yil} yılından okunuyor. <Btn size="sm" busy={mesgul} onClick={() => isle(false)}>Yeniden aç</Btn></> : (
          <>
            {miktar(x.acilis)} / {miktar(x.eski)} ürün {x.yil} yılına devredildi
            <div className="muted small">{x.depolar.filter((d) => d.eski).map((d) => `${d.ad} ${miktar(d.acilis)}/${miktar(d.eski)}`).join(' · ')}</div>
            {kalan > 0 && <div className="muted small">Kalan {miktar(kalan)} ürünün stoğu {x.onceki} bakiyesiyle okunuyor. Bilerek devretmediyseniz devir bitince "Devir tamam" deyin; o ürünler Vega'daki gibi 0 olur.</div>}
            {x.acilis > 0 && kalan > 0 && <Btn size="sm" busy={mesgul} onClick={() => isle(true)}>Devir tamam</Btn>}
          </>
        )}
      </dd>
    </>
  );
}

/** Veri kaynağı (Vega) bağlantı durumu: Özet'ten buraya taşındı (Ayarlar › Veri kaynağı ve bağlantı). */
export default function VegaDurum() {
  const { durum: d, toast, yenile } = useApp();
  const [yenileniyor, setYenileniyor] = useState(false);
  if (!d) return null;
  const v = d.vega;
  const vegaYenile = async () => {
    setYenileniyor(true);
    try {
      const r = await api('/vega/yenile', { method: 'POST' });
      if (r.ok) toast('Vega verisi yenilendi');
      else toast(r.hata || 'Vega okunamadı', true);
      yenile();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setYenileniyor(false);
    }
  };
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <Icon name="database" /><h2>Bağlantı durumu</h2><div className="grow" />
        <Btn size="sm" icon="refresh" busy={yenileniyor || v.calisiyor} onClick={vegaYenile} >Şimdi yenile</Btn>
      </div>
      <div className="card-pad">
        {v.hazir ? (
          <dl className="kv">
            <dt>Durum</dt>
            <dd>{v.ok ? <Rozet tur="b-ok">Bağlı</Rozet> : <Rozet tur="b-err">Ulaşılamıyor</Rozet>}</dd>
            <dt>Firma / dönem</dt>
            <dd className="mono">{v.firma ? `F${String(v.firma).padStart(4, '0')} · D${String(v.donem).padStart(4, '0')}${v.devir?.yil ? ` (${v.devir.yil})` : ''}` : '—'}</dd>
            <DevirSatiri x={v.devir} />
            <dt>Depo</dt>
            <dd>{v.depoAd || '—'}</dd>
            <dt>Stok kartı</dt>
            <dd>{miktar(v.urun)}</dd>
            <dt>Son okuma</dt>
            <dd>{v.at ? `${tarihSaat(v.at)}${v.sureMs ? ` (${(v.sureMs / 1000).toFixed(1)} sn)` : ''}` : '—'}{v.at && v.degisiklik === false && <span className="muted small"> · değişiklik yok</span>}</dd>
            <dt>Son deneme</dt>
            <dd>{v.deneme ? `${tarihSaat(v.deneme)}${v.tetik ? ` · ${v.tetik}` : ''}` : '—'}{v.calisiyor && <span className="muted small"> · okunuyor</span>}{v.ardisikHata > 0 && <Rozet tur="b-err">{v.ardisikHata} kez üst üste hata</Rozet>}</dd>
            <dt>Sonraki okuma</dt>
            <dd>{v.sonraki ? new Date(v.sonraki).toLocaleTimeString('tr-TR') : '—'}</dd>
            {v.sureler && v.sureMs > 5000 && (
              <>
                <dt>Sorgu süreleri</dt>
                <dd className="muted small">{Object.entries(v.sureler).map(([k, ms]) => `${k} ${(ms / 1000).toFixed(1)} sn`).join(' · ')}</dd>
              </>
            )}
          </dl>
        ) : (
          <div className="notice warn"><Icon name="warning" /><p>Vega bağlantısı ayarlanmadı. Aşağıdan sunucu, firma ve depoyu seçin.</p></div>
        )}
      </div>
    </div>
  );
}

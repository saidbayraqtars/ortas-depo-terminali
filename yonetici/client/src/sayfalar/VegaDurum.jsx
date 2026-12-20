import React, { useState } from 'react';
import { api, Btn, Icon, miktar, Rozet, tarihSaat, useApp } from '../lib.jsx';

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
            <dd className="mono">{v.firma ? `F${String(v.firma).padStart(4, '0')} · D${String(v.donem).padStart(4, '0')}` : '—'}</dd>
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

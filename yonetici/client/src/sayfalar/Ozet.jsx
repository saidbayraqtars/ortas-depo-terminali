import React, { useEffect, useMemo, useState } from 'react';
import { api, Btn, Durum, Icon, miktar, Modal, once, Rozet, SayfaBaslik, tarihSaat, useApp, useOnay, useVeri } from '../lib.jsx';

function Kurulum({ d }) {
  const adim = [
    [d.vega.ok, 'Vega bağlantısı', 'Ayarlar › Vega: sunucu, firma ve depo seçin.', '/ayarlar'],
    [d.sayilar.raf > 0, 'Raflar', 'Raflar › Toplu raf oluştur, sonra etiketleri yazdırın.', '/raflar'],
    [d.sayilar.kullanici > 0, 'Terminal kullanıcıları', 'Kullanıcılar › Yeni kullanıcı (ad ve 4-8 haneli şifre).', '/kullanicilar'],
    [d.cihazlar.length > 0, 'Cihazlar', 'Cihazlar › Yeni cihaz; terminalde Ayarlar › QR ile kur.', '/cihazlar'],
  ];
  if (adim.every((a) => a[0])) return null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><Icon name="info" /><h2>Kurulum</h2></div>
      <div className="card-pad stack" style={{ gap: 10 }}>
        {adim.map(([tamam, ad, aciklama, yol], i) => (
          <a key={ad} href={'#' + yol} className="row" style={{ textDecoration: 'none', color: 'inherit' }}>
            <span className={`badge ${tamam ? 'b-ok' : 'b-mute'}`} style={{ width: 26, justifyContent: 'center' }}>{tamam ? <Icon name="check" size={14} /> : i + 1}</span>
            <b style={{ minWidth: 190 }}>{ad}</b>
            <span className="muted">{aciklama}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

/**
 * Açık belgeler: mal kabul / rafa kaldırma / gelen transfer belgesini şu an ekranında tutan terminaller (belge kilidi).
 * Kilit arayüz korumasıdır; açmak işlemleri silmez, tutan terminal bekleyen işini kaydedip belgeden çıkar.
 * Eskiden Özet'te sabit bir karttı; artık "Dikkat gerektirenler"deki satırdan pencere olarak açılır.
 */
function AcikBelgelerPenceresi({ kapat, liste, yukle }) {
  const { toast } = useApp();
  const [sor, onay] = useOnay();
  const ac = async (k) => {
    if (!(await sor('Bu kilit açılsın mı?', `${k.belgeNo}: ${k.user || '?'} (${k.device}) bu belgeyi kullanıyor.

Açılırsa terminal bekleyen işini kaydedip belgeden çıkar; kaydedilenler silinmez. Başka bir terminal belgeye girebilir.`, { tamam: 'Kilidi aç', tehlike: true }))) return;
    try {
      await api('/kilitler/ac', { method: 'POST', body: { belgeId: k.id } });
      toast('Kilit açıldı');
    } catch (e) {
      toast(e.message, true);
    }
    yukle();
  };
  const sifirla = async () => {
    if (!(await sor('Tüm kilitler sıfırlansın mı?', `${liste.length} belgedeki kilit kalkar. Belgeyi kullanan çalışanların terminalleri bekleyen işlerini kaydedip belgeden çıkar; yaptıkları işler kaydedilir, kaybolmaz.

Çalışanlar uyarılmadan kilit düşer; gerekirse önce kendilerine haber verin.`, { tamam: 'Tümünü sıfırla', tehlike: true }))) return;
    try {
      const r = await api('/kilitler/sifirla', { method: 'POST' });
      toast(`${r.sifirlanan} kilit sıfırlandı`);
    } catch (e) {
      toast(e.message, true);
    }
    yukle();
  };
  return (
    <Modal baslik="Açık belgeler" kapat={kapat} genis alt={<Btn kind="danger" disabled={!liste.length} onClick={sifirla}>Tüm kilitleri sıfırla</Btn>}>
      <p className="muted" style={{ margin: 0 }}>Terminalde şu an açık duran belgeler. Çıkınca ya da 3 dakika nabız vermezse kilit kendiliğinden kalkar.</p>
      {liste.length === 0 ? (
        <div className="empty">Şu an hiçbir belge bir terminalde açık değil.</div>
      ) : (
        <table className="tbl">
          <thead><tr><th>Belge</th><th>Kim</th><th>Cihaz</th><th>Ne zamandır</th><th>Son nabız</th><th /></tr></thead>
          <tbody>
            {liste.map((k) => (
              <tr key={k.id}>
                <td>
                  <div className="row" style={{ gap: 8 }}><Icon name="lock" size={14} /><b className="mono">{k.belgeNo}</b>{k.tur === 'TRANSFER' && <Rozet tur="b-info">gelen transfer</Rozet>}</div>
                  {(k.firma || k.depoAd) && <div className="muted small">{[k.firma, k.depoAd].filter(Boolean).join(' · ')}</div>}
                </td>
                <td>{k.user || '—'}</td>
                <td className="mono">{k.device}</td>
                <td className="muted">{k.sureDk < 1 ? 'az önce' : `${k.sureDk} dk`} · {tarihSaat(k.since)}</td>
                <td className="muted">{once(k.last)}</td>
                <td><div className="btns" style={{ justifyContent: 'flex-end' }}><Btn size="sm" onClick={() => ac(k)}>Bu kilidi aç</Btn></div></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {onay}
    </Modal>
  );
}

const IKI_SAAT = 2 * 60 * 60 * 1000;

/** Özet: dört sayı, "dikkat gerektirenler" listesi ve sık kullanılan raporlar. Ayrıntı raporlarda. */
export default function Ozet() {
  const { durum: d, sayfaTus } = useApp();
  const kilit = useVeri('/kilitler');
  const [kilitPencere, setKilitPencere] = useState(false);
  useEffect(() => {
    const t = setInterval(() => !document.hidden && kilit.yukle({ sessiz: true }), 10000);
    return () => clearInterval(t);
  }, [kilit.yukle]);

  const acikBelgeler = kilit.veri?.liste || [];

  const dikkat = useMemo(() => {
    if (!d) return [];
    const s = d.sayilar;
    const v = d.vega;
    const l = [];
    if (!v.ok && v.hazir && v.hata) {
      l.push({ ad: 'Veri kaynağına ulaşılamıyor', alt: `${v.hata}${v.at ? ` · terminaller ${tarihSaat(v.at)} tarihli son veriyle çalışıyor` : ''}`, yol: '/ayarlar' });
    }
    for (const k of d.kopruler || []) {
      if (!k.bagli) l.push({ ad: `${k.ad} köprüsü bağlı değil`, alt: `Son görülme ${once(k.son)} · o şubedeki terminaller çevrimdışı çalışır`, yol: '/ayarlar' });
    }
    if (s.onayBekleyen > 0) l.push({ ad: `${s.onayBekleyen} sayım onayınızı bekliyor`, alt: 'Terminalden gönderilmiş, Vega farkı görülebilir', yol: '/sayimlar' });
    if (s.transferDikkat > 0) l.push({ ad: `${s.transferDikkat} transfer takip istiyor`, alt: 'Teslim alınmadı, eksik ya da rafa kaldırılmadı', yol: '/transfer' });
    for (const c of d.cihazlar) {
      if (c.active && c.last_seen && Date.now() - c.last_seen > IKI_SAAT) {
        l.push({ ad: `Terminal "${c.name}" ${once(c.last_seen)} eşitlendi`, alt: c.last_user ? `Son kullanıcı ${c.last_user}` : 'Cihazlar sayfasından kontrol edin', yol: '/cihazlar' });
      }
    }
    const uzun = acikBelgeler.filter((k) => k.sureDk >= 30);
    if (uzun.length) l.push({ ad: `${uzun.length} belge 30 dakikadan uzun süredir terminalde açık`, alt: uzun.slice(0, 2).map((k) => `${k.belgeNo} (${k.user || k.device})`).join(' · '), tikla: () => setKilitPencere(true) });
    if (s.hataliIslem > 0) l.push({ ad: `${s.hataliIslem} işlem reddedildi`, alt: 'Yetki, kilit ya da Vega yazım hatası olabilir', yol: '/raporlar/hareketler' });
    return l;
  }, [d, acikBelgeler]);

  if (!d) return null;
  const s = d.sayilar;
  const siparisVar = Boolean(d.kaynak?.yetenekler?.siparis);

  return (
    <>
      <SayfaBaslik baslik="Özet" alt={`Bugün ${new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}`} />
      <Kurulum d={d} />
      <div className={`grid ${siparisVar ? 'g4' : 'g3'}`}>
        {siparisVar && (
          <div className="card stat">
            <span className="k"><Icon name="upload" size={16} /> Hazırlanmayı bekleyen sipariş</span>
            <span className="v dikkat">{s.siparisBekleyen ?? 0}</span>
            <Btn kind="primary" className="git" onClick={() => (window.location.hash = '/siparisler')}>Siparişlere git <kbd className="kbd">{sayfaTus['/siparisler']}</kbd></Btn>
          </div>
        )}
        <div className="card stat">
          <span className="k"><Icon name="package" size={16} /> Rafa kalkmamış mal (ürün)</span>
          <span className="v">{s.bekleyenUrun}</span>
          <Btn className="git" onClick={() => (window.location.hash = '/kabul')}>Mal kabule git <kbd className="kbd">{sayfaTus['/kabul']}</kbd></Btn>
        </div>
        <div className="card stat">
          <span className="k"><Icon name="truck" size={16} /> Takipte olan transfer</span>
          <span className="v">{s.transferDikkat}</span>
          <Btn className="git" onClick={() => (window.location.hash = '/transfer')}>Transferlere git <kbd className="kbd">{sayfaTus['/transfer']}</kbd></Btn>
        </div>
        <div className="card stat">
          <span className="k"><Icon name="count" size={16} /> Onay bekleyen sayım</span>
          <span className="v">{s.onayBekleyen}</span>
          <Btn className="git" onClick={() => (window.location.hash = '/sayimlar')}>Sayımlara git <kbd className="kbd">{sayfaTus['/sayimlar']}</kbd></Btn>
        </div>
      </div>

      <h2 className="bolum-baslik">Dikkat gerektirenler</h2>
      <div className="card dikkat-liste">
        {dikkat.length === 0 ? (
          <div className="empty">Şu an dikkat gerektiren bir şey yok.</div>
        ) : (
          dikkat.map((x) => (
            <div className="dikkat-satir" key={x.ad}>
              <Icon name="alert" size={20} className="ic" />
              <div className="ad"><b>{x.ad}</b><span>{x.alt}</span></div>
              <Btn onClick={() => (x.tikla ? x.tikla() : (window.location.hash = x.yol))}>Aç</Btn>
            </div>
          ))
        )}
      </div>

      <h2 className="bolum-baslik">Sık kullanılan raporlar</h2>
      <div className="hap-liste">
        <a className="hap" href="#/raporlar/calisan"><Icon name="folder" size={16} /> Çalışan performansı</a>
        <a className="hap" href="#/raporlar/hareketler"><Icon name="folder" size={16} /> Rafa kaldırma günlüğü</a>
        <a className="hap" href="#/raporlar/vega-yazimlari"><Icon name="folder" size={16} /> Vega'ya yazılanlar</a>
        <a className="hap dolu" href="#/raporlar">Tüm raporlar <kbd className="kbd" style={{ background: 'transparent', color: '#fff', borderColor: 'rgba(255,255,255,.5)' }}>{sayfaTus['/raporlar']}</kbd></a>
      </div>
      {kilitPencere && <AcikBelgelerPenceresi kapat={() => setKilitPencere(false)} liste={acikBelgeler} yukle={kilit.yukle} />}
    </>
  );
}

export { AcikBelgelerPenceresi };

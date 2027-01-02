import React, { useState } from 'react';
import { api, Btn, Durum, GomuluCtx, Icon, Ilerleme, miktar, once, Rozet, SayfaBaslik, Secim, tarihSaat, useApp, useDepo, useOnay, useVeri } from '../lib.jsx';

/**
 * Siparişler (v3, tasarım y2-siparisler): solda Vega'dan okunan açık satış siparişleri, sağda seçilenin satırları, rafları ve
 * toplama geçmişi. Toplama terminalde (Sipariş Hazırla); burada eksik kararı (E: eksikle kapat, B: beklet), hazırlama fişi (P),
 * toplamayı geri alma ve "rafta bulunamadı" uyarıları. Vega'ya işleme (V, çıkış fişi/fatura) sonraki dilimde açılır.
 * Seçim adreste durur (#/siparis/<id>).
 */
export const SIPARIS_DURUM = {
  bekliyor: ['Bekliyor', 'b-mute'],
  hazirlaniyor: ['Hazırlanıyor', 'b-warn'],
  hazir: ['Hazır', 'b-ok'],
  islendi: ["Vega'ya işlendi", 'b-acc'],
  iptal: ['İptal', 'b-err'],
};

const kisaTarih = (ts) => (ts ? new Date(ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' }) : '');
const gunFarki = (ts) => (ts ? Math.floor((Date.now() - ts) / 86400000) : null);

function YasRozeti({ ts }) {
  const g = gunFarki(ts);
  if (g === null) return null;
  return <Rozet tur={g >= 2 ? 'b-warn' : 'b-mute'}>{g <= 0 ? 'bugün' : g === 1 ? 'dün' : `${g} gün`}</Rozet>;
}

export default function Siparisler({ secili = '' }) {
  const { toast } = useApp();
  const { veri, hata, yukleniyor, yukle } = useVeri('/siparisler');
  const { depo: dSuz, cok } = useDepo();
  const [filtre, setFiltre] = useState('acik');
  const [yenileniyor, setYenileniyor] = useState(false);
  const [ara, setAra] = useState('');
  const tumu = (veri?.siparisler || []).filter((s) => !dSuz || String(s.depo) === String(dSuz));
  const say = (d) => tumu.filter((s) => s.durum === d).length;
  const secimli = Boolean(veri?.durum?.secimli);
  const aranan = ara.trim().toLocaleUpperCase('tr-TR');
  // "Açık": hazırlanacak ya da hazırlanan; "Hepsi" son 7 günde kapananları da gösterir. En eski sipariş üstte.
  const liste = tumu
    .filter((s) => (filtre === 'acik' ? s.durum === 'bekliyor' || s.durum === 'hazirlaniyor' : filtre === 'terminalde' ? s.terminalde : filtre === 'hepsi' ? true : s.durum === filtre))
    .filter((s) => !aranan || `${s.no} ${s.cari}`.toLocaleUpperCase('tr-TR').includes(aranan))
    // Seçimli çalışmada aranan, B2B'den az önce onaylanan sipariştir: en yeni üstte.
    .sort((a, b) => (filtre === 'hepsi' || (secimli && filtre === 'acik') ? (b.tarih || 0) - (a.tarih || 0) : (a.tarih || 0) - (b.tarih || 0)));
  const aktifId = secili && tumu.some((s) => String(s.id) === String(secili)) ? String(secili) : liste[0] ? String(liste[0].id) : '';
  const durum = veri?.durum;
  const vegadanOku = async () => {
    setYenileniyor(true);
    try {
      await api('/siparisler/yenile', { method: 'POST' });
      await yukle();
      toast("Siparişler Vega'dan yeniden okundu");
    } catch (e) {
      toast(e.message, true);
    } finally {
      setYenileniyor(false);
    }
  };
  return (
    <>
      <SayfaBaslik baslik="Siparişler" alt={durum?.at ? `Vega'dan son okuma ${once(durum.at)}` : "Vega'daki açık satış siparişleri"}>
        <Btn icon="refresh" busy={yenileniyor} onClick={vegadanOku}>Vega'dan oku</Btn>
      </SayfaBaslik>
      {durum && !durum.acik && (
        <div className="notice info"><Icon name="info" /><p>Sipariş hazırlama kapalı. Ayarlar › Sipariş hazırlama'dan açın; siparişler terminale ancak o zaman gider.</p></div>
      )}
      {durum?.ok === false && <div className="notice err"><Icon name="alert" /><p>Siparişler Vega'dan okunamadı: {durum.hata}</p></div>}
      <div className="bolme">
        <div className="card bolme-liste">
          <div className="toolbar">
            <Secim
              deger={filtre}
              degis={setFiltre}
              secenekler={[
                ['acik', `Bekleyen ${say('bekliyor') + say('hazirlaniyor')}`],
                ...(secimli ? [['terminalde', `Terminalde ${tumu.filter((s) => s.terminalde).length}`]] : []),
                ['hazirlaniyor', `Hazırlanan ${say('hazirlaniyor')}`],
                ['hazir', `Hazır ${say('hazir')}`],
                ['hepsi', 'Hepsi'],
              ]}
            />
            <input className="inp" style={{ width: '100%' }} value={ara} onChange={(e) => setAra(e.target.value)} placeholder="Sipariş no ya da cari ara" />
          </div>
          <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={liste.length === 0 && (filtre === 'acik' ? 'Hazırlanacak sipariş yok.' : 'Bu listede sipariş yok.')}>
            <div className="bolme-kaydir">
              {liste.map((s) => (
                <a key={s.id} href={`#/siparis/${s.id}`} className={`liste-oge ${String(s.id) === aktifId ? 'on' : ''}`}>
                  <div className="u"><b className="mono">{s.no}</b>{secimli && s.terminalde && s.durum === 'bekliyor' && <Rozet tur="b-acc">Terminalde</Rozet>}{s.durum === 'bekliyor' ? <YasRozeti ts={s.tarih} /> : <Rozet tur={SIPARIS_DURUM[s.durum]?.[1]}>{SIPARIS_DURUM[s.durum]?.[0]}</Rozet>}</div>
                  <div className="kirp">{s.cari || '—'}</div>
                  <div className="alt">
                    {s.kalem} kalem · {miktar(s.toplanan)} / {miktar(s.istenen)}
                    {s.eksik > 0 ? ` · ${s.eksik} eksik` : ''}
                    {s.hazirlayan ? ` · ${s.hazirlayan}` : ''}
                    {cok ? ` · ${s.depoAd}` : ''}
                  </div>
                  {s.istenen > 0 && s.durum === 'hazirlaniyor' && <div style={{ marginTop: 6 }}><Ilerleme oran={s.toplanan / s.istenen} /></div>}
                </a>
              ))}
            </div>
          </Durum>
        </div>
        <div className="card panel">
          {aktifId ? (
            <GomuluCtx.Provider value="panel">
              <SiparisDetay key={aktifId} id={aktifId} yenileListe={yukle} />
            </GomuluCtx.Provider>
          ) : (
            <div className="bos-panel">Soldan bir sipariş seçin.</div>
          )}
        </div>
      </div>
    </>
  );
}

function SiparisDetay({ id, yenileListe }) {
  const { toast } = useApp();
  const { veri: d, hata, yukleniyor, yukle } = useVeri(`/siparis/${id}`, [id]);
  const [sor, pencere] = useOnay();
  const [mesgul, setMesgul] = useState('');
  if (!d) return <Durum yukleniyor={yukleniyor} hata={hata} />;
  const acikSatir = d.satirlar.filter((l) => l.toplanan < l.kalan - 1e-9 && l.eksikKarar !== 'kapat');
  const eksikAdet = acikSatir.reduce((a, l) => a + (l.kalan - l.toplanan), 0);
  const kapali = d.durum === 'islendi' || d.durum === 'iptal';
  const isle = async (yol, mesaj, soru) => {
    if (soru && !(await sor(...soru))) return;
    setMesgul(yol);
    try {
      await api(`/siparis/${d.id}/${yol}`, { method: 'POST' });
      toast(mesaj);
      await Promise.all([yukle(), yenileListe()]);
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul('');
    }
  };
  const geriAl = async (t, l) => {
    if (!(await sor('Toplama geri alınsın mı?', `${l.ad}: ${miktar(t.adet)} adet ${t.raf} rafına geri eklenir, sipariş satırından düşer.\nMalı rafına geri koyun.`, { tamam: 'Geri al' }))) return;
    try {
      await api(`/siparis/toplama/${t.id}/geri-al`, { method: 'POST' });
      toast('Toplama geri alındı');
      await Promise.all([yukle(), yenileListe()]);
    } catch (e) {
      toast(e.message, true);
    }
  };
  const uyariCoz = async (u) => {
    try {
      await api(`/raf-uyari/${u.id}/coz`, { method: 'POST' });
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  const durumR = SIPARIS_DURUM[d.durum] || [d.durum, 'b-mute'];
  return (
    <>
      <div className="panel-baslik">
        <div className="grow" style={{ minWidth: 280 }}>
          <h2><span className="mono">{d.no}</span> <Rozet tur={durumR[1]}>{durumR[0]}</Rozet></h2>
          <div className="sub">
            {d.cari || '—'} · {kisaTarih(d.tarih)} · {d.depoAd}
            {d.hazirlayan ? ` · hazırlayan ${d.hazirlayan}` : ''}
          </div>
        </div>
        <div className="eylem no-print">
          {d.secimli && d.durum === 'bekliyor' && !d.kaynakKapandi && (d.terminalde
            ? <Btn icon="undo" busy={mesgul === 'terminalden-cek'} onClick={() => isle('terminalden-cek', 'Sipariş terminalden çekildi')}>Terminalden çek</Btn>
            : <Btn kind="primary" icon="mobile" kisayol="T" busy={mesgul === 'terminale'} onClick={() => isle('terminale', 'Sipariş terminale gönderildi')}>Terminale gönder</Btn>)}
          <Btn kind={d.secimli && d.durum === 'bekliyor' ? undefined : 'primary'} icon="upload" kisayol="V" disabled title={d.vegayaIsle?.neden}>Vega'ya işle</Btn>
          <Btn icon="printer" kisayol="P" onClick={() => window.print()}>Hazırlama fişi</Btn>
          <Btn
            kisayol="E" busy={mesgul === 'eksikle-kapat'} disabled={kapali || acikSatir.length === 0}
            onClick={() => isle('eksikle-kapat', 'Eksik satırlar kapatıldı; sipariş hazır', ['Eksikle kapatılsın mı?', `${acikSatir.length} satırda ${miktar(eksikAdet)} adet toplanmadı. Bu satırlar toplanmış kadarıyla kapanır, sipariş terminalden düşer.`, { tamam: 'Eksikle kapat' }])}
          >Eksikle kapat</Btn>
          <Btn kisayol="B" busy={mesgul === 'beklet'} disabled={kapali || acikSatir.length === 0} onClick={() => isle('beklet', 'Sipariş bekletiliyor; terminalde açık kalır')}>Beklet</Btn>
          {(d.durum === 'hazir' || d.satirlar.some((l) => l.eksikKarar)) && !kapali && (
            <Btn icon="undo" busy={mesgul === 'yeniden-ac'} onClick={() => isle('yeniden-ac', 'Sipariş yeniden toplamaya açıldı')}>Yeniden aç</Btn>
          )}
        </div>
      </div>
      {d.kilit && <div className="notice warn"><Icon name="lock" /><p>{d.kilit.user || 'Bir kullanıcı'} ({d.kilit.device}) bu siparişi terminalde topluyor.</p></div>}
      {d.kaynakKapandi && <div className="notice info"><Icon name="info" /><p>Sipariş Vega'da kapandı ya da silindi; terminale gitmez. Toplanan mal varsa aşağıda görünür.</p></div>}
      {d.secimli && d.nottan && d.terminalde && <div className="notice info no-print"><Icon name="mobile" /><p>Sipariş notundaki kelimeyle kendiliğinden terminale gönderildi.</p></div>}
      {d.aciklama && <div className="notice info"><Icon name="info" /><p>{d.aciklama}</p></div>}
      <div className="notice info no-print"><Icon name="info" /><p>{d.vegayaIsle?.neden}</p></div>
      <div className="print-only" style={{ padding: '0 18px' }}>
        <h2 style={{ margin: '0 0 4px' }}>Hazırlama fişi · {d.no}</h2>
        <p style={{ margin: 0 }}>{d.cari} · {kisaTarih(d.tarih)} · {d.depoAd} · satırlar raf sırasıyla · {tarihSaat(Date.now())}</p>
      </div>
      <div className="panel-icerik">
        <table className="tbl">
          <thead>
            <tr><th>Raf</th><th>Ürün</th><th className="num">İstenen</th><th className="num">Toplanan</th><th style={{ width: 140 }} className="no-print" /><th className="print-only">✓</th></tr>
          </thead>
          <tbody>
            {[...d.satirlar].sort((a, b) => (a.raf || '~').localeCompare(b.raf || '~', 'tr') || a.sira - b.sira).map((l) => {
              const tamam = l.toplanan >= l.kalan - 1e-9;
              return (
                <React.Fragment key={l.sira}>
                  <tr>
                    <td className="mono">
                      {l.raf || <span className="muted">rafı yok</span>}
                      {l.raflar.length > 1 && <div className="small muted" title={l.raflar.map((r) => `${r.raf} ${miktar(r.miktar)}`).join(', ')}>+{l.raflar.length - 1} raf</div>}
                    </td>
                    <td>
                      <div className="name">{l.ad}</div><div className="code">{l.kod}{l.birim ? ` · ${l.birim}` : ''}</div>
                      {l.kartYok && <div className="small" style={{ color: 'var(--err)' }} title="Ürünler › Neden terminalde yok? ile bakın">Kart Vega'da silinmiş ya da yok: terminalde okutulamaz</div>}
                      {l.sevkEdilen > 0 && <div className="small muted">Toplananın {miktar(l.sevkEdilen)} {l.birim ? l.birim.toLowerCase() : ''} kadarı Vega'da sevk edildi</div>}
                    </td>
                    <td className="num">{miktar(l.kalan)}{l.istenen > l.kalan + 1e-9 && <div className="small muted" title="Siparişin bir kısmı Vega'da önceden sevk edilmiş">sipariş {miktar(l.istenen)}</div>}</td>
                    <td className="num"><b>{miktar(l.toplanan)}</b></td>
                    <td className="no-print">
                      {tamam ? <Rozet tur="b-ok">Tamam</Rozet>
                        : l.eksikKarar === 'kapat' ? <Rozet tur="b-err">{miktar(l.kalan - l.toplanan)} eksik</Rozet>
                          : l.eksikKarar === 'beklet' ? <Rozet tur="b-warn">Bekletiliyor</Rozet>
                            : <Ilerleme oran={l.kalan ? l.toplanan / l.kalan : 0} />}
                    </td>
                    <td className="print-only" style={{ width: 40 }}>☐</td>
                  </tr>
                  {l.toplama.length > 0 && (
                    <tr className="detay no-print">
                      <td />
                      <td colSpan={4}>
                        {l.toplama.map((t) => (
                          <div key={t.id} className="small muted row" style={{ gap: 8, textDecoration: t.geri ? 'line-through' : 'none' }}>
                            <span>{miktar(t.adet)} · <span className="mono">{t.raf}</span> · {t.user || t.device} · {tarihSaat(t.ts)}</span>
                            {!t.geri && !kapali && <a href="#" onClick={(e) => { e.preventDefault(); geriAl(t, l); }}>geri al</a>}
                            {t.geri && <span>(geri alındı)</span>}
                          </div>
                        ))}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        {d.uyarilar.length > 0 && (
          <div className="no-print" style={{ marginTop: 16 }}>
            <b>Rafta bulunamadı</b>
            <p className="muted small" style={{ margin: '2px 0 8px' }}>Terminalde "Rafta bulamadım" denen raflar. Rafı saydırın; sayım düzeltince çözüldü işaretleyin.</p>
            {d.uyarilar.map((u) => (
              <div key={u.id} className="row" style={{ gap: 10, padding: '4px 0', opacity: u.cozuldu ? 0.55 : 1 }}>
                <span className="mono">{u.raf}</span>
                <span>{d.satirlar.find((l) => l.productId === u.productId)?.ad || u.productId}</span>
                <span className="muted small">{u.user} · {tarihSaat(u.at)}</span>
                <div style={{ flex: 1 }} />
                {u.cozuldu ? <Rozet tur="b-ok">Çözüldü</Rozet> : <Btn size="sm" icon="check" onClick={() => uyariCoz(u)}>Çözüldü</Btn>}
              </div>
            ))}
          </div>
        )}
      </div>
      {pencere}
    </>
  );
}

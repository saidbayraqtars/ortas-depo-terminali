import React, { useEffect, useMemo, useState } from 'react';
import { personelMetni } from '../personel.jsx';
import { Alan, api, Btn, Durum, Icon, miktar, Modal, Rozet, SAYIM_DURUM, SayfaBaslik, Secim, useApp, useDepo, useOnay, useVeri } from '../lib.jsx';
import { Sonuc } from './SayimBirlestir.jsx';

const SAYIM_TUR = { GENEL: ['Genel', 'b-acc'], RAFSIZ: ['Rafsız', 'b-info'], RAF: ['Raflı', 'b-mute'] };
const gunAy = (ts) => new Date(ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
const tamTarih = (ts) => new Date(ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
export const donemAraligi = (d) => `${tamTarih(d.bas)} – ${d.acik ? 'sürüyor' : tamTarih(d.bit)}`;

function SayimSatiri({ s, aktif, cok, kisa = false }) {
  const tur = s.kind === 'RAF' && s.urunSayisi ? `Ürün bazlı · ${s.urunSayisi}` : s.kind === 'RAFSIZ' && s.urunSayisi ? `Rafsız · ${s.urunSayisi} ürün` : SAYIM_TUR[s.kind]?.[0] || 'Raflı';
  return (
    <a href={`#/sayim/${s.id}`} className={`liste-oge ${kisa ? 'ic' : ''} ${aktif ? 'on' : ''}`}>
      <div className="u">{kisa ? <b className="mono">{s.no}</b> : <b>{s.title}</b>}<Rozet tur={kisa ? SAYIM_DURUM[s.status][1] : SAYIM_TUR[s.kind]?.[1] || 'b-mute'}>{kisa ? SAYIM_DURUM[s.status][0] : tur}</Rozet></div>
      <div className="alt">{kisa ? '' : <><span className="mono">{s.no}</span> · </>}{gunAy(s.created_at)}{cok ? ` · ${s.depoAd}` : ''}{s.kaynakNo ? ` · ${s.kaynakNo}'den yeniden sayım` : ''}{kisa ? ` · ${s.kalem ? `${s.raf ? `${s.raf} raf, ` : ''}${s.kalem} satır` : 'henüz sayım gelmedi'}` : ''}{s.personel?.length ? ` · ${personelMetni(s.personel)}` : ''}{s.note ? ` · ${s.note}` : ''}</div>
      {!kisa && <div className="rozet"><Rozet tur={SAYIM_DURUM[s.status][1]}>{SAYIM_DURUM[s.status][0]}</Rozet></div>}
    </a>
  );
}

/**
 * Benzer sayımlar tek kümede: yeniden sayımlar çıktıkları sayımın altında; aynı gün, aynı başlık ve türde açılanlar birlikte
 * (ör. terminalden art arda başlatılan 32 kör sayım). Tek kalan sayım kümesiz durur. Sıra, listedeki ilk sayımın sırasıdır.
 */
export function kumele(sayimlar) {
  const bul = new Map(sayimlar.map((s) => [s.id, s]));
  const kok = (s) => { let x = s; for (let i = 0; i < 50 && x.kaynak && bul.has(x.kaynak); i++) x = bul.get(x.kaynak); return x; };
  const cocuklu = new Set(sayimlar.filter((s) => kok(s) !== s).map((s) => kok(s).id));
  const m = new Map();
  for (const s of sayimlar) {
    const k = kok(s);
    const zincir = cocuklu.has(k.id);
    const anahtar = zincir ? `z|${k.id}` : `b|${s.depo}|${s.kind}|${s.title}|${s.source}|${new Date(s.created_at).toDateString()}`;
    if (!m.has(anahtar)) m.set(anahtar, { anahtar, ad: k.title, zincir, kok: k, sayimlar: [] });
    m.get(anahtar).sayimlar.push(s);
  }
  return [...m.values()];
}

function Baslik({ acik, degis, sinif, children }) {
  return (
    <button type="button" className={`kume-bas ${sinif}`} aria-expanded={acik} onClick={degis}>
      <Icon name={acik ? 'chevronDown' : 'chevronRight'} size={16} />
      <span className="metin">{children}</span>
    </button>
  );
}

const durumMetni = (l) => ['OPEN', 'CLOSED', 'APPROVED', 'CANCELLED'].map((d) => [l.filter((s) => s.status === d).length, SAYIM_DURUM[d][0].toLocaleLowerCase('tr')]).filter(([n]) => n).map(([n, ad]) => `${n} ${ad}`).join(', ');

/** Sayım listesi: dönem dönem, içinde benzer sayımlar kapalı kümelerde. Süren dönem ve seçili sayımın yeri açık gelir. */
export function SayimListesi({ liste, donemler, aktifId, aktifDonem, cok }) {
  const [elle, setElle] = useState({});
  const acikMi = (k, varsayilan) => elle[k] ?? varsayilan;
  const cevir = (k, simdi) => setElle((x) => ({ ...x, [k]: !simdi }));
  // Seçim değişince seçili sayımın kümesi görünür kalsın; elle kapatılan yeniden açılır.
  useEffect(() => setElle((x) => Object.fromEntries(Object.entries(x).filter(([, v]) => v))), [aktifId]);
  const gruplar = useMemo(() => {
    const l = donemler.map((d) => ({ d, sayimlar: liste.filter((s) => s.donem === d.id) })).filter((g) => g.sayimlar.length || g.d.acik);
    const sahipsiz = liste.filter((s) => !donemler.some((d) => d.id === s.donem));
    return sahipsiz.length ? [...l, { d: null, sayimlar: sahipsiz }] : l;
  }, [liste, donemler]);
  const Kumeler = ({ sayimlar }) => kumele(sayimlar).map((k) => {
    if (k.sayimlar.length === 1) return <SayimSatiri key={k.anahtar} s={k.sayimlar[0]} aktif={k.sayimlar[0].id === aktifId} cok={cok} />;
    const acik = acikMi(k.anahtar, k.sayimlar.some((s) => s.id === aktifId));
    return (
      <div key={k.anahtar}>
        <Baslik acik={acik} degis={() => cevir(k.anahtar, acik)} sinif="benzer">
          <span className="u"><b>{k.ad}</b><Rozet tur={SAYIM_TUR[k.kok.kind]?.[1] || 'b-mute'}>{k.sayimlar.length} sayım</Rozet></span>
          <span className="alt">{k.zincir ? `${k.kok.no} ve yeniden sayımları` : gunAy(k.kok.created_at)}{cok ? ` · ${k.kok.depoAd}` : ''} · {durumMetni(k.sayimlar)}</span>
        </Baslik>
        {acik && k.sayimlar.map((s) => <SayimSatiri key={s.id} s={s} kisa aktif={s.id === aktifId} cok={false} />)}
      </div>
    );
  });
  return gruplar.map(({ d, sayimlar }) => {
    if (!d && gruplar.length === 1) return <Kumeler key="tek" sayimlar={sayimlar} />;
    const k = d ? `d|${d.id}` : 'd|-';
    const acik = acikMi(k, d ? d.acik || sayimlar.some((s) => s.id === aktifId) : sayimlar.some((s) => s.id === aktifId || ['OPEN', 'CLOSED'].includes(s.status)));
    return (
      <div key={k} className="donem-grup">
        <div className={`donem-satir ${d && d.id === aktifDonem ? 'on' : ''}`}>
          <Baslik acik={acik} degis={() => cevir(k, acik)} sinif="donem">
            <span className="u"><b>{d ? d.ad : 'Dönem dışı sayımlar'}</b>{d?.acik && <Rozet tur="b-ok">Açık</Rozet>}</span>
            <span className="alt">{d ? donemAraligi(d) : 'Hiçbir sayım döneminde değil'}{cok && d ? ` · ${d.depoAd}` : ''} · {sayimlar.length} sayım</span>
          </Baslik>
          {d && <Btn size="sm" title="Dönemin toplam sonucu: eksikler ve fazlalar tek listede" onClick={() => (window.location.hash = `/sayim-donemi/${d.id}`)}>Sonuç</Btn>}
        </div>
        {acik && (sayimlar.length ? <Kumeler sayimlar={sayimlar} /> : <div className="empty">Bu dönemde henüz sayım yok.</div>)}
      </div>
    );
  });
}

/** Yeni sayım dönemi: bitmemiş sayımlar Vega'ya yazılmadan Onaylandı'ya taşınır, sıfırdan dönem açılır. */
export function YeniDonem({ kapat, tamam }) {
  const { toast } = useApp();
  const { depolar, cok, depo: secili, varsayilan, ad: depoAdi } = useDepo();
  const [depo, setDepo] = useState(String(secili || varsayilan || depolar[0]?.ind || ''));
  const [ad, setAd] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [sonuc, setSonuc] = useState(null);
  const { veri: bekleyen, hata, yukleniyor, yukle } = useVeri(`/sayim-donemi-bekleyen?depo=${encodeURIComponent(depo)}`, [depo]);
  const oneri = `${depoAdi(depo)} sayımı · ${new Date().toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })}`;
  const gondermeyen = (bekleyen || []).flatMap((s) => s.gondermeyen.map((g) => `${g.user || '?'} (${g.device} · ${s.no})`));
  const ac = async () => {
    setMesgul(true);
    try {
      const r = await api('/sayim-donemleri', { method: 'POST', body: { depo, ad: ad.trim() || oneri, bekleyen: bekleyen.length } });
      if (!r.ok) {
        setSonuc(r);
        yukle({ sessiz: true });
        return;
      }
      toast(`${r.donem.ad} açıldı${r.onaylanan ? `; ${r.onaylanan} eski sayım onaylandı, Vega'ya yazılmadı` : ''}`);
      tamam(r.donem.id);
    } catch (e) {
      toast(e.message, true);
      yukle({ sessiz: true });
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Modal baslik="Yeni sayım dönemi" kapat={() => !mesgul && kapat()} alt={<><Btn onClick={kapat} disabled={mesgul}>Vazgeç</Btn><Btn kind="primary" icon="check" busy={mesgul} disabled={!bekleyen || yukleniyor} onClick={ac}>{bekleyen?.length ? `${bekleyen.length} sayımı onayla ve dönemi aç` : 'Dönemi aç'}</Btn></>}>
      <p style={{ margin: 0 }}>Bundan sonra açılan sayımlar bu döneme girer. Önceki sayımlar kendi tarihleriyle ayrı durur ve yeni sonucu etkilemez.</p>
      {cok && (
        <Alan etiket="Depo" ipucu="Her deponun sayım dönemi ayrıdır">
          <select className="inp" value={depo} disabled={mesgul} onChange={(e) => { setDepo(e.target.value); setSonuc(null); }}>
            {depolar.map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
          </select>
        </Alan>
      )}
      <Alan etiket="Dönemin adı"><input className="inp" value={ad} maxLength={80} placeholder={oneri} onChange={(e) => setAd(e.target.value)} autoFocus /></Alan>
      {hata && <div className="notice err"><Icon name="alert" /><p>{hata}</p></div>}
      {mesgul && bekleyen?.length > 0 && <div className="notice info"><Icon name="refresh" className="spin" /><p>Yedek alınıyor ve sayımlar onaylanıyor; bir dakikaya kadar sürebilir. Pencereyi kapatmayın.</p></div>}
      {sonuc && <div className="notice err"><Icon name="warning" /><div><p style={{ margin: 0 }}><b>Dönem açılmadı.</b> {sonuc.onaylanan} sayım onaylandı, şu sayımlar onaylanamadı:</p>{sonuc.hatalar.slice(0, 20).map((h) => <div key={h.no} className="small"><span className="mono">{h.no}</span>: {h.hata}</div>)}</div></div>}
      {bekleyen?.length > 0 && (
        <>
          <div className="notice warn">
            <Icon name="warning" />
            <p><b>Bu depodaki {bekleyen.length} bitmemiş sayım "Onaylandı"ya taşınır</b> ({bekleyen.filter((s) => s.status === 'OPEN').length} süren, {bekleyen.filter((s) => s.status === 'CLOSED').length} onay bekleyen). Vega'ya fiş yazılmaz, stok değişmez. Önce yedek alınır. Gerekirse sayım tek tek açılıp onayı geri alınır.</p>
          </div>
          <div className="birlestir-ozet">
            {bekleyen.map((s) => <div key={s.id}><span className="mono">{s.no}</span> <span className="muted">{gunAy(s.created_at)} · {s.title} · {SAYIM_DURUM[s.status][0].toLocaleLowerCase('tr')}</span></div>)}
          </div>
        </>
      )}
      {gondermeyen.length > 0 && <div className="notice err"><Icon name="warning" /><p>Sayıma başlamış, henüz göndermemiş: <b>{gondermeyen.slice(0, 12).join(', ')}{gondermeyen.length > 12 ? ` ve ${gondermeyen.length - 12} kişi daha` : ''}</b>. Önce göndermelerini isteyin; sonradan gelen sayım kaybolmaz, ayrı bir sayım olarak eski döneme düşer.</p></div>}
    </Modal>
  );
}

/** Dönemin sayfası: tarih, ilerleme ve bütün sayımlarının tek sonucu. */
export function DonemDetay({ id, yenileListe }) {
  const { toast } = useApp();
  const { veri: d, hata, yukleniyor, yukle } = useVeri(`/sayim-donemi/${encodeURIComponent(id)}`, [id], { enAz: 8000 });
  const [sor, pencere] = useOnay();
  const [adPencere, setAdPencere] = useState(null);
  const [rafsizSec, setRafsizSec] = useState(null);
  const [kalanAcik, setKalanAcik] = useState(false);
  const rafsiz = d ? (rafsizSec ?? (!d.rafli && d.rafsiz > 0)) : false;
  const yap = async (yol, ayar, mesaj) => {
    try {
      await api(`/sayim-donemi/${encodeURIComponent(id)}${yol}`, ayar);
      toast(mesaj);
      yenileListe();
      if (ayar.method === 'DELETE') window.location.hash = '/sayimlar';
      else yukle({ sessiz: true });
      return true;
    } catch (e) {
      toast(e.message, true);
      return false;
    }
  };
  const bitir = async () => {
    const acik = d.suren + d.bekleyen;
    if (await sor('Dönem bitirilsin mi?', `${d.ad} bugünün tarihiyle kapanır; sonra açılan sayımlar bu döneme girmez.${acik ? `\n\nBu dönemde onaylanmamış ${acik} sayım var. Dönem bitse de olduğu gibi kalırlar.` : ''}`, { tamam: 'Dönemi bitir' })) yap('/bitir', { method: 'POST', body: {} }, 'Dönem bitirildi');
  };
  const toplamRaf = d ? d.sayilanRaf + d.kalanRaf : 0;
  return (
    <Durum yukleniyor={yukleniyor && !d} hata={!d && hata}>
      {d && (
        <>
          <SayfaBaslik baslik={d.ad} alt={`${d.depoAd} · ${donemAraligi(d)} · ${d.sayim} sayım${d.iptal ? ` (ayrıca ${d.iptal} iptal)` : ''}`}>
            <Btn icon="edit" onClick={() => setAdPencere(d.ad)}>Adını değiştir</Btn>
            {d.sayim + d.iptal === 0 && <Btn icon="trash" onClick={async () => { if (await sor('Dönem silinsin mi?', `${d.ad} içinde hiç sayım yok.`, { tamam: 'Sil', tehlike: true })) yap('', { method: 'DELETE' }, 'Dönem silindi'); }}>Sil</Btn>}
            {d.acik ? <Btn icon="check" onClick={bitir}>Dönemi bitir</Btn> : <Btn icon="undo" onClick={() => yap('/ac', { method: 'POST', body: {} }, 'Dönem yeniden açıldı')}>Yeniden aç</Btn>}
          </SayfaBaslik>
          <div className="grid g3 birlestir-toplam">
            <div className="card stat"><div className="k">Sayılan raf</div><div className="v">{miktar(d.sayilanRaf)}</div><div className="s">{d.acik ? (toplamRaf ? `kayıtlı stoğu olan ${miktar(d.kalanRaf)} raf daha sayılmadı (%${Math.floor((d.sayilanRaf / toplamRaf) * 100)} bitti)` : 'kayıtlı stoğu olan raf yok') : 'dönem kapalı'}</div></div>
            <div className="card stat"><div className="k">Sayılan ürün</div><div className="v">{miktar(d.urun)}</div><div className="s">{d.kisiler.slice(0, 4).map((k) => `${k.user || '?'} ${miktar(k.urun)}`).join(' · ') || 'henüz sayım gelmedi'}{d.kisiler.length > 4 ? ` · +${d.kisiler.length - 4} kişi` : ''}</div></div>
            <div className="card stat"><div className="k">Sayım</div><div className="v">{d.sayim}</div><div className="s">{d.suren} sayılıyor · {d.bekleyen} onay bekliyor · {d.onayli} onaylandı</div></div>
          </div>
          {d.kalanRaf > 0 && (
            <div className="kalan-raf">
              <Baslik acik={kalanAcik} degis={() => setKalanAcik(!kalanAcik)} sinif="benzer"><b>Sayılmayan raflar · {d.kalanRaf}</b></Baslik>
              {kalanAcik && <div className="chip-list">{d.kalan.map((r) => <span key={r.shelf} className="chip" title={`${r.urun} ürün`}>{r.shelf} <span className="muted">{r.urun}</span></span>)}{d.kalanRaf > d.kalan.length && <span className="muted small">+{d.kalanRaf - d.kalan.length}</span>}</div>}
            </div>
          )}
          {d.rafli > 0 && d.rafsiz > 0 && <div className="toolbar"><Secim deger={rafsiz ? 'rafsiz' : 'rafli'} degis={(x) => setRafsizSec(x === 'rafsiz')} secenekler={[['rafli', `Raflı sayımlar · ${d.rafli}`], ['rafsiz', `Rafsız sayımlar · ${d.rafsiz}`]]} /></div>}
          {(rafsiz ? d.rafsiz : d.rafli) > 0
            ? <Sonuc key={`${id}${rafsiz}`} donem={id} rafsiz={rafsiz} ids={[]} yenileListe={() => { yukle({ sessiz: true }); yenileListe(); }} />
            : <div className="bos-panel">Bu dönemde henüz sayım yok. "Yeni sayım" ile açın ya da terminalden raf sayımı başlatın; ikisi de kendiliğinden bu döneme girer.</div>}
          {adPencere !== null && (
            <Modal baslik="Dönemin adı" kapat={() => setAdPencere(null)} alt={<><Btn onClick={() => setAdPencere(null)}>Vazgeç</Btn><Btn kind="primary" disabled={!adPencere.trim()} onClick={async () => { if (await yap('', { method: 'PUT', body: { ad: adPencere } }, 'Ad değişti')) setAdPencere(null); }}>Kaydet</Btn></>}>
              <input className="inp" value={adPencere} maxLength={80} onChange={(e) => setAdPencere(e.target.value)} autoFocus />
            </Modal>
          )}
          {pencere}
        </>
      )}
    </Durum>
  );
}

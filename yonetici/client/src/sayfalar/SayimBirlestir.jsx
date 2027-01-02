import React, { useEffect, useMemo, useState } from 'react';
import { api, Ara, Btn, Durum, GomuluCtx, Icon, indir, miktar, Modal, Rozet, SAYIM_DURUM, SayfaBaslik, Secim, tarihSaat, useApp, useDepo, useGecikmeli, useOnay, useVeri } from '../lib.jsx';
import { YenidenSayPenceresi } from './Sayimlar.jsx';

const EN_COK = 500;
const isaret = (x) => miktar(x, true);
const turu = (s) => (s.kind === 'RAFSIZ' ? 'RAFSIZ' : 'RAF');
/** Uzun listenin ilk birkaçı: yüz sayım seçilince ekran numarayla dolmasın. */
const kisalt = (l, birim, enCok = 6) => (l.length > enCok ? `${l.slice(0, enCok).join(', ')} ve ${l.length - enCok} ${birim} daha` : l.join(', '));

/** Solda birleştirilebilecek sayımlar: depo ve türe göre kümeli. Yalnız aynı kümedekiler birlikte seçilir. */
export function SayimSecici({ liste, secili, degis, tumu = liste }) {
  const { cok } = useDepo();
  const kumeler = useMemo(() => {
    const m = new Map();
    for (const s of liste) {
      const k = `${s.depo}|${turu(s)}`;
      if (!m.has(k)) m.set(k, { k, ad: `${cok ? `${s.depoAd} · ` : ''}${turu(s) === 'RAFSIZ' ? 'Rafsız' : 'Raflı'}`, sayimlar: [] });
      m.get(k).sayimlar.push(s);
    }
    return [...m.values()].sort((a, b) => b.sayimlar.length - a.sayimlar.length);
  }, [liste, cok]);
  // Seçilenler başka sekmede (`tumu` içinde) olabilir; küme onlardan bulunur, sekme değişince seçim kaybolmaz.
  const ilk = tumu.find((s) => secili.includes(s.id));
  const aktif = ilk && `${ilk.depo}|${turu(ilk)}`;
  // Başka kümeden seçilirse önceki seçim bırakılır: farklı depo ya da tür birlikte değerlendirilemez.
  const cevir = (kume, id) => degis(kume.k !== aktif ? [id] : secili.includes(id) ? secili.filter((x) => x !== id) : [...secili, id]);
  return kumeler.map((x) => {
    const hepsi = x.sayimlar.every((s) => secili.includes(s.id));
    return (
      <div key={x.k}>
        <div className="birlestir-kume">
          <b>{x.ad}</b>
          {x.sayimlar.length > 1
            ? <Btn size="sm" onClick={() => degis(hepsi ? secili.filter((id) => !x.sayimlar.some((s) => s.id === id)) : [...new Set([...(x.k === aktif ? secili : []), ...x.sayimlar.map((s) => s.id)])])}>{hepsi ? 'Hiçbiri' : 'Hepsini seç'}</Btn>
            : <span className="muted small">tek sayım</span>}
        </div>
        {x.sayimlar.map((s) => (
          <label key={s.id} className={`liste-oge birlestir-oge ${secili.includes(s.id) ? 'on' : ''}`}>
            <input type="checkbox" checked={secili.includes(s.id)} onChange={() => cevir(x, s.id)} />
            <span>
              <span className="u"><b>{s.title}</b><Rozet tur={SAYIM_DURUM[s.status][1]}>{SAYIM_DURUM[s.status][0]}</Rozet></span>
              <span className="alt"><span className="mono">{s.no}</span> · {tarihSaat(s.created_at)}{s.kalem ? '' : ' · henüz sayım gelmedi'}</span>
            </span>
          </label>
        ))}
      </div>
    );
  });
}

/** Hangi rafta (rafsızda hangi terminalde) kaç adet, kim saydı. Yerine geçilen sayı üstü çizili durur, toplama girmez. */
function Yerler({ x }) {
  if (x.sayilmadi) return <Rozet tur="b-mute">sayılmadı</Rozet>;
  return (
    <>
      {x.yerler.map((y, i) => (
        <div key={i} className={`small birlestir-yer${y.eski ? ' eski' : ''}`} title={`${y.sayimNo}${y.eski ? ' · sonradan yeniden sayıldı, toplama girmez' : ''}`}>
          <span className="mono">{y.yer}:</span> <b>{miktar(y.adet)}</b> <span className="muted">{y.kisi}</span>
        </div>
      ))}
      {x.sayilmayanRaflar.map((r) => <div key={r.shelf}><Rozet tur="b-err">{r.shelf} sayılmadı ({miktar(r.qty)})</Rozet></div>)}
    </>
  );
}

function DurumHucresi({ x }) {
  if (x.duzeltildi) return <span title={`Vega stoku ${isaret(x.duzeltmeFarki)} düzeltildi`}><Rozet tur="b-ok">Vega düzeltildi</Rozet>{x.birlesim && <div className="small muted" style={{ whiteSpace: 'nowrap' }}>{x.birlesim.no}</div>}</span>;
  return (
    <>
      {!x.vegadaVar && <div><Rozet tur="b-err">Vega kartı yok</Rozet></div>}
      {x.aciklama.map((a) => <div key={a} className="small">{a}</div>)}
      {x.nedenler.length > 0 && <div><Rozet tur="b-warn">Elle bak</Rozet><div className="small muted">{x.nedenler.join('. ')}</div></div>}
      {x.bekliyor && <div title="Sayım gönderildikten sonraki ilk Vega okumasında fark sabitlenir."><Rozet tur="b-mute">Vega bekleniyor</Rozet></div>}
      {x.yenidenSayim && <div><a href={`#/sayim/${x.yenidenSayim.id}`} onClick={(e) => e.stopPropagation()}><Rozet tur="b-info">Yeniden sayım · {x.yenidenSayim.no}</Rozet></a></div>}
    </>
  );
}

function DuzeltPenceresi({ o, urunler, dahil, kapat, tamam }) {
  const { toast, durum } = useApp();
  const [mesgul, setMesgul] = useState(false);
  const artan = urunler.filter((x) => x.fark > 0);
  const eksilen = urunler.filter((x) => x.fark < 0);
  const bakilacak = urunler.filter((x) => !x.kesin);
  const rafaKaldirilacak = urunler.filter((x) => x.rafaKaldirilacak > 0 && x.fark < 0);
  const adet = (l) => miktar(l.reduce((t, x) => t + Math.abs(x.fark), 0));
  const vegaOk = Boolean(durum?.vega.ok);
  const yaz = async () => {
    setMesgul(true);
    try {
      const r = await api('/sayim-birlestir/duzelt', { method: 'POST', body: { sayimlar: o.sayimlar.map((s) => s.id), urunler: urunler.map((x) => ({ id: x.productId, fark: x.fark })), dahil, donem: o.sayimlar.length === 1 } });
      toast(r.docs.length ? `${r.no}: ${r.urun} ürün Vega'ya yazıldı (${r.docs.map((d) => d.belgeNo).join(', ')})` : 'Vega ile fark kalmadı; fiş kesilmedi');
      tamam();
    } catch (e) {
      toast(e.message, true);
      kapat(true);
    }
  };
  return (
    <Modal baslik="Stoğu düzelt" kapat={() => !mesgul && kapat()} alt={<><Btn onClick={() => kapat()} disabled={mesgul}>Vazgeç</Btn><Btn kind="primary" icon="check" busy={mesgul} disabled={!vegaOk} onClick={yaz}>Evet, Vega'ya yaz</Btn></>}>
      <p style={{ margin: 0 }}><b>{o.depoAd}</b> deposunda {urunler.length} ürünün Vega stoku birleşik sayıma çekilir.</p>
      <div>
        {artan.length > 0 && <div>Yoktu, var oldu: <b className="pos">{artan.length} ürün, +{adet(artan)}</b> (sayım giriş fişi)</div>}
        {eksilen.length > 0 && <div>Vardı, eksik: <b className="neg">{eksilen.length} ürün, −{adet(eksilen)}</b> (sayım çıkış fişi)</div>}
      </div>
      <div className="birlestir-ozet">
        {urunler.slice(0, 50).map((x) => <div key={x.productId}><span className="mono">{x.code}</span> <span className="muted">{x.name}</span> <b className={x.fark > 0 ? 'pos' : 'neg'}>{isaret(x.fark)}</b></div>)}
        {urunler.length > 50 && <div className="muted">+{urunler.length - 50} ürün daha</div>}
      </div>
      {bakilacak.length > 0 && <div className="notice warn"><Icon name="warning" /><p><b>{bakilacak.length} ürünün farkı kesin değil</b> (sayılmayan raf, rafa kaldırılacak mal, elle bakılacak ya da Vega bekleyen): {bakilacak.slice(0, 6).map((x) => x.code).join(', ')}{bakilacak.length > 6 ? ' …' : ''}</p></div>}
      {rafaKaldirilacak.length > 0 && <div className="notice err"><Icon name="warning" /><p><b>{rafaKaldirilacak.length} üründe rafa kaldırılmayı bekleyen mal var</b>: {rafaKaldirilacak.slice(0, 6).map((x) => `${x.code} (${miktar(x.rafaKaldirilacak)})`).join(', ')}{rafaKaldirilacak.length > 6 ? ' …' : ''}. Mal depodaysa önce rafa kaldırın; şimdi yazarsanız Vega stokundan düşer.</p></div>}
      {!vegaOk && <div className="notice err"><Icon name="wifiOff" /><p>Vega'ya şu an ulaşılamıyor.</p></div>}
      <p className="muted small" style={{ margin: 0 }}>Hepsi birlikte yazılır; aşağıdaki "Yapılan düzeltmeler" listesinden birlikte geri alınır.</p>
    </Modal>
  );
}

/** `donem:<kimlik>`: dönemin bütün sayımları (yüzlerce kimlik adrese sığmaz). */
const sonucYolu = (ids) => `/raporlar/sayim-sonucu/${ids.map(encodeURIComponent).join(',')}`;

function Gecmis({ yenile }) {
  const { toast, durum } = useApp();
  const { depo } = useDepo();
  const { veri, yukle } = useVeri('/sayim-birlestir/gecmis');
  const [sor, pencere] = useOnay();
  const [mesgul, setMesgul] = useState('');
  const liste = (veri || []).filter((b) => !depo || String(b.depo) === String(depo));
  if (!liste.length) return null;
  const geri = async (b) => {
    if (!(await sor(`${b.no} geri alınsın mı?`, b.belgeler.length ? `Vega'daki ${b.belgeler.join(', ')} fişi silinir, ${b.urun} ürün yeniden karar bekler.` : `${b.urun} ürün yeniden karar bekler.`, { tamam: 'Geri al', tehlike: true }))) return;
    setMesgul(b.id);
    try {
      await api(`/sayim-birlestir/${b.id}/geri-al`, { method: 'POST', body: {} });
      toast(`${b.no} geri alındı`);
      yukle();
      yenile();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul('');
    }
  };
  return (
    <div className="card" style={{ marginTop: 18 }}>
      <div className="toolbar"><b>Yapılan düzeltmeler</b></div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>No</th><th>Sayımlar</th><th className="num">Düzeltilen ürün</th><th className="num">Var oldu</th><th className="num">Eksik</th><th>Vega fişi</th><th>Zaman</th><th /></tr></thead>
          <tbody>
            {liste.map((b) => (
              <tr key={b.id}>
                <td className="mono">{b.no}</td>
                <td className="small">{b.sayimlar.slice(0, 6).map((s, i) => <React.Fragment key={s.id}>{i > 0 && ', '}<a href={`#/sayim/${s.id}`}>{s.no}</a></React.Fragment>)}{b.sayimlar.length > 6 && <span title={b.sayimlar.map((s) => s.no).join(', ')}> ve {b.sayimlar.length - 6} sayım daha</span>}<div className="muted">{b.depoAd}</div></td>
                <td className="num">{b.urun}</td>
                <td className="num pos">{b.artan ? isaret(b.artan) : '—'}</td>
                <td className="num neg">{b.eksilen ? isaret(-b.eksilen) : '—'}</td>
                <td className="mono small">{b.belgeler.join(', ') || '—'}</td>
                <td className="muted">{tarihSaat(b.at)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{!b.geriAt && <><Btn size="sm" icon="folder" onClick={() => (window.location.hash = sonucYolu(b.sayimlar.map((s) => s.id)))}>Rapor</Btn>{' '}</>}{b.geriAt ? <span title={tarihSaat(b.geriAt)}><Rozet tur="b-mute">Geri alındı</Rozet></span> : <Btn size="sm" icon="undo" busy={mesgul === b.id} disabled={Boolean(mesgul) || !durum?.vega.ok} onClick={() => geri(b)}>Geri al</Btn>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pencere}
    </div>
  );
}

/** Seçilen sayımların (`ids`) ya da bir sayım döneminin (`donem`) tek sonucu. */
export function Sonuc({ ids, donem = '', rafsiz = false, yenileListe }) {
  const { toast } = useApp();
  const [dahil, setDahil] = useState(false);
  const qs = `${donem ? `donem=${encodeURIComponent(donem)}${rafsiz ? '&rafsiz=1' : ''}` : `sayimlar=${ids.map(encodeURIComponent).join(',')}`}${dahil ? '&dahil=1' : ''}`;
  // Terminaller çalışırken kendiliğinden yenilenir; sayım çoğaldıkça hesap uzar, yenileme de seyrekleşir (100 sayımda 20 sn).
  const [adet, setAdet] = useState(ids.length);
  const { veri: o, hata, yukleniyor, yukle } = useVeri(`/sayim-birlestir?${qs}`, [qs], { enAz: Math.max(4000, adet * 200) });
  useEffect(() => { if (o) setAdet(o.sayimlar.length); }, [o]);
  const [suzgec, setSuzgec] = useState('fark');
  const [q, setQ] = useState('');
  const [hepsi, setHepsi] = useState(false);
  const [sec, setSec] = useState(() => new Set());
  const [pencere, setPencere] = useState(null);
  const [yeniden, setYeniden] = useState(null);
  const gruplar = useMemo(() => {
    const l = o?.urunler || [];
    return {
      fark: l.filter((x) => x.farkli || x.eksik > 0),
      artan: l.filter((x) => x.farkli && x.fark > 0),
      eksilen: l.filter((x) => x.farkli && x.fark < 0),
      bak: l.filter((x) => !x.duzeltildi && !x.kesin),
      hareket: l.filter((x) => !x.duzeltildi && (x.aciklandi || x.aralik)),
      duzeltildi: l.filter((x) => x.duzeltildi),
      hepsi: l,
    };
  }, [o]);
  // Farkı olmayan ürün de yeniden saydırılabilir (sayılmayan rafı kalan, elle bakılacak); stoğu yalnız farklı olanın düzeltilir.
  const secilir = (x) => x.vegadaVar && !x.duzeltildi && !o?.onayli;
  const secili = useMemo(() => gruplar.hepsi.filter((x) => secilir(x) && sec.has(x.productId)), [gruplar, sec]);
  // Toplu düzeltmeye yalnız farkı kesin olan girer; kesin olmayan, satırındaki düğmeden bilerek düzeltilir.
  const duzeltilecek = secili.filter((x) => x.farkli && x.kesin);
  const gorunen = useMemo(() => {
    const a = q.trim().toLocaleLowerCase('tr');
    return a ? gruplar[suzgec].filter((x) => `${x.code} ${x.name}`.toLocaleLowerCase('tr').includes(a)) : gruplar[suzgec];
  }, [gruplar, suzgec, q]);
  const goster = hepsi ? gorunen : gorunen.slice(0, EN_COK);
  const secilebilir = gorunen.filter(secilir);
  const hepsiSecili = secilebilir.length > 0 && secilebilir.every((x) => sec.has(x.productId));
  const cevir = (pid) => setSec((s) => { const n = new Set(s); n.has(pid) ? n.delete(pid) : n.add(pid); return n; });
  const hepsiniCevir = () => setSec((s) => { const n = new Set(s); secilebilir.forEach((x) => (hepsiSecili ? n.delete(x.productId) : n.add(x.productId))); return n; });
  const gondermeyen = (o?.sayimlar || []).flatMap((s) => s.gondermeyen.map((g) => `${g.user || '?'} (${g.device} · ${s.no})`));
  const suren = (o?.sayimlar || []).filter((s) => s.status === 'OPEN');
  const t = o?.toplam;
  return (
    <Durum yukleniyor={yukleniyor && !o} hata={!o && hata}>
      {o && (
        <>
          <SayfaBaslik baslik={donem ? 'Dönemin sonucu' : `${o.sayimlar.length} sayım birlikte`} alt={`${o.depoAd} · ${o.rafsiz ? 'Rafsız' : 'Raflı'} · ${kisalt(o.sayimlar.map((s) => s.no), 'sayım')}`}>
            <Btn icon="folder" title="Bu sayımlarda sayılan her ürün: Vega'da kaçtı, kaç oldu, ne yapıldı" onClick={() => (window.location.hash = sonucYolu(donem ? [`donem:${donem}`] : ids))}>Sonuç raporu</Btn>
            <Btn icon="export" kisayol="X" disabled={!o.urunler.length} onClick={() => indir(`/sayim-birlestir.xlsx?${qs}`, 'birlesik-sayim.xlsx').catch((e) => toast(e.message, true))}>Excel</Btn>
          </SayfaBaslik>
          {hata && <div className="notice err"><Icon name="alert" /><p>{hata}</p></div>}
          {gondermeyen.length > 0 && <div className="notice warn"><Icon name="warning" /><p>Sayıma başlamış, henüz göndermemiş: <b>{kisalt(gondermeyen, 'kişi', 12)}</b>. Gelmeden stoğu düzeltmeyin.</p></div>}
          {o.onayli > 0 && <div className="notice info"><Icon name="info" /><p>Seçilenlerin {o.onayli} tanesi onaylanmış; liste yalnız gösterir. Stoğu buradan düzeltmek için o sayımları seçimden çıkarın ya da onayını geri alın.</p></div>}
          {suren.length > 0 && <div className="notice info"><Icon name="info" /><p>Hâlâ sayılıyor: {kisalt(suren.map((s) => s.no), 'sayım')}. Yeni sayılan geldikçe liste değişir.</p></div>}
          {o.okunamadi && <div className="notice warn"><Icon name="wifiOff" /><p>Sayımların arasındaki Vega hareketleri okunamadı ({o.okunamadi}); ürünler "Elle bak" olarak gösteriliyor.</p></div>}
          <div className="grid g3 birlestir-toplam">
            <div className="card stat"><div className="k">Yoktu, var oldu</div><div className="v">{isaret(t.artanAdet)}</div><div className="s">{t.artanUrun} ürün</div></div>
            <div className="card stat"><div className="k">Vardı, eksik</div><div className="v dikkat">{isaret(-t.eksilenAdet)}</div><div className="s">{t.eksilenUrun} ürün</div></div>
            <div className="card stat"><div className="k">Net fark</div><div className="v">{isaret(t.net)}</div><div className="s">{t.farksiz} üründe fark yok{t.duzeltildi ? ` · ${t.duzeltildi} ürün düzeltildi` : ''}</div></div>
          </div>
          <div className="toolbar">
            <Secim deger={suzgec} degis={setSuzgec} secenekler={[
              ['fark', `Farklı · ${gruplar.fark.length}`],
              ['artan', `Yoktu, var oldu · ${gruplar.artan.length}`],
              ['eksilen', `Vardı, eksik · ${gruplar.eksilen.length}`],
              ...(gruplar.bak.length ? [['bak', `Bakılacak · ${gruplar.bak.length}`]] : []),
              ...(gruplar.hareket.length ? [['hareket', `Sayarken hareket gördü · ${gruplar.hareket.length}`]] : []),
              ...(gruplar.duzeltildi.length ? [['duzeltildi', `Düzeltildi · ${gruplar.duzeltildi.length}`]] : []),
              ['hepsi', `Hepsi · ${o.urunler.length}`],
            ]} />
            <label className="check" title="Hiçbir seçili sayımda okutulmamış ama Vega'da stoğu olan ürünler de listeye girer.">
              <input type="checkbox" checked={dahil} onChange={(e) => setDahil(e.target.checked)} /><span>Sayılmayan stoklu ürünleri ekle{o.rafsiz ? ' (0 sayılır)' : ''}</span>
            </label>
            <div className="grow" />
            <Ara deger={q} degis={setQ} yer="Stok kodu ya da ürün adı" />
          </div>
          {!o.onayli && <div className="toolbar birlestir-eylem">
            {secili.length > 0
              ? <><b className="small">{secili.length} ürün seçili</b><Btn size="sm" onClick={() => setSec(new Set())}>Seçimi kaldır</Btn><Btn size="sm" icon="refresh" onClick={() => setYeniden(secili)}>Seçilenleri yeniden say</Btn><Btn size="sm" kind="primary" icon="database" disabled={!duzeltilecek.length} onClick={() => setPencere(duzeltilecek)}>Seçilenlerin stoğunu düzelt{duzeltilecek.length < secili.length ? ` · ${duzeltilecek.length}` : ''}</Btn>{duzeltilecek.length < secili.length && <span className="muted small">{secili.length - duzeltilecek.length} ürünün farkı yok ya da kesin değil; stoğu toplu düzeltilmez, yeniden saydırılabilir.</span>}</>
              : <span className="muted small">Stoğu düzeltmek ya da yeniden saydırmak için ürünleri işaretleyin. Baştaki kutu listedekilerin hepsini seçer.</span>}
          </div>}
          {gorunen.length === 0 ? <div className="empty">{o.urunler.length ? 'Bu süzgece uyan ürün yok.' : 'Bu sayımlara henüz sayım gelmedi.'}</div> : (
            <div className="tbl-wrap tbl-scroll sayim-tablo birlestir-tablo">
              <table className="tbl">
                <thead><tr><th style={{ width: 34 }}><input type="checkbox" checked={hepsiSecili} disabled={!secilebilir.length} onChange={hepsiniCevir} title="Listedeki ürünlerin hepsini işaretle" /></th><th>Ürün</th><th>Nerede, kim saydı</th><th className="num">Sayılan</th><th className="num" title="Sayım anındaki Vega stoku. Sonra satılan ya da gelen mal geri hesaplanmıştır; şimdiki stok farklıysa altında yazar.">Vega</th><th className="num" title="Sayılan ile sayım anındaki Vega stokunun farkı; stoğu düzeltince Vega'ya bu yazılır">Fark (Vega)</th><th>Açıklama</th></tr></thead>
                <tbody>
                  {goster.map((x) => (
                    <tr key={x.productId} className={`click${x.sayilmayanRaflar.length ? ' eksik' : ''}`} onClick={() => (window.location.hash = `/urun/${x.productId}`)}>
                      <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={secilir(x) && sec.has(x.productId)} disabled={!secilir(x)} onChange={() => cevir(x.productId)} /></td>
                      <td><div className="name">{x.name}</div><div className="code">{x.code}</div></td>
                      <td><Yerler x={x} /></td>
                      <td className="num"><b>{miktar(x.sayilan)}</b></td>
                      <td className="num">{miktar(x.vegaSayimda ?? x.vegaStock)}{x.vegaSayimda !== null && Math.abs(x.vegaSayimda - x.vegaStock) > 1e-6 && <div className="small muted" style={{ whiteSpace: 'nowrap' }}>şimdi {miktar(x.vegaStock)}</div>}</td>
                      <td className={`num ${x.fark > 0 ? 'pos' : x.fark < 0 ? 'neg' : 'muted'}`} title={x.donmus && Math.abs(x.hedef - x.vegaStock - x.fark) > 1e-6 ? 'Sayım anındaki fark; sayımdan sonraki satış karışmaz.' : ''}><b>{isaret(x.fark)}</b>{x.aralik && <div className="small muted" style={{ whiteSpace: 'nowrap' }}>{isaret(x.aralik[0])} … {isaret(x.aralik[1])}</div>}{!x.duzeltildi && (x.sayilmayanRaflar.length > 0 || x.rafaKaldirilacak > 0) && <div><Rozet tur="b-err">Kesin değil</Rozet></div>}</td>
                      <td onClick={(e) => e.stopPropagation()}>{x.farkli && !o.onayli && <Btn size="sm" onClick={() => setPencere([x])}>Stoğu düzelt</Btn>}<DurumHucresi x={x} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {gorunen.length > goster.length && <div style={{ padding: 12 }}><Btn size="sm" onClick={() => setHepsi(true)}>+{gorunen.length - goster.length} ürün daha</Btn></div>}
          <div className="muted small" style={{ padding: '10px 18px 16px' }}>
            {o.rafsiz ? 'Aynı ürünün sayımlardaki adetleri toplanır, Vega bir kez düşülür.' : 'Fark, sayılan ile sayım anındaki Vega stokunun farkıdır; sonradan satılan mal karışmaz. Sayılmayan raftaki ve rafa kaldırılmamış mal var sayılmaz, nedeni Açıklama sütununda yazar. Aynı rafı iki sayım saydıysa son sayılan geçerlidir.'} Burada düzeltilen ürün, sayımlar sonra tek tek onaylanınca Vega'ya ikinci kez yazılmaz.
          </div>
          {yeniden && <YenidenSayPenceresi birlesik={o} urunler={yeniden} kapat={() => setYeniden(null)} tamam={() => { setYeniden(null); setSec(new Set()); yukle({ sessiz: true }); yenileListe(); }} />}
          {pencere && <DuzeltPenceresi o={o} urunler={pencere} dahil={dahil} kapat={(yeniden) => { setPencere(null); if (yeniden) yukle({ sessiz: true }); }} tamam={() => { setPencere(null); setSec(new Set()); yukle({ sessiz: true }); yenileListe(); }} />}
        </>
      )}
    </Durum>
  );
}

/**
 * Birleştir (Ortaş İsmail, 2026-12-25): parça parça yapılan sayımlar Vega'ya yazılmadan önce tek listede değerlendirilir; stok oradan
 * düzeltilir. Seçim adreste durur (#/sayim-birlestir/<kimlik,kimlik>).
 */
export default function SayimBirlestir({ secili = '' }) {
  const { veri, hata, yukleniyor, yukle } = useVeri('/sayimlar');
  const { depo } = useDepo();
  const [sayac, setSayac] = useState(0);
  const liste = (veri || []).filter((s) => ['OPEN', 'CLOSED'].includes(s.status) && (!depo || String(s.depo) === String(depo)));
  const ids = useMemo(() => secili.split(',').filter(Boolean), [secili]);
  const degis = (l) => { window.location.hash = l.length ? `/sayim-birlestir/${l.map(encodeURIComponent).join(',')}` : '/sayim-birlestir'; };
  // Onaylanan, iptal edilen ya da depo süzgecinin dışında kalan sayım seçimden düşer.
  const gecerli = ids.filter((id) => liste.some((s) => s.id === id));
  useEffect(() => { if (veri && gecerli.length !== ids.length) degis(gecerli); }, [veri, gecerli.length, ids.length]);
  // Kutular art arda işaretlenirken her tıklamada hesap başlamaz; seçim durunca bir kez hesaplanır.
  const secim = useGecikmeli(gecerli.join(), 400);
  const hesaplanan = gecerli.length > 1 ? secim.split(',').filter(Boolean) : [];
  return (
    <>
      <SayfaBaslik baslik="Sayımları birleştir" alt="Parça parça yapılan sayımların tek sonucu" geri={['/sayimlar', 'Sayımlar']} />
      <div className="bolme genis">
        <div className="card bolme-liste">
          <Durum yukleniyor={yukleniyor && !veri} hata={!veri && hata} bos={veri && liste.length === 0 && 'Süren ya da onay bekleyen sayım yok.'}>
            <SayimSecici liste={liste} secili={gecerli} degis={degis} />
          </Durum>
        </div>
        <div className="card panel">
          {hesaplanan.length > 1 ? (
            <GomuluCtx.Provider value="panel">
              <Sonuc key={hesaplanan.slice().sort().join() + sayac} ids={hesaplanan} yenileListe={yukle} />
            </GomuluCtx.Provider>
          ) : gecerli.length > 1 ? <Durum yukleniyor /> : <div className="bos-panel">Burada yalnız süren ve onay bekleyen sayımlar durur. Bitmiş sayımların sonucu için: <a href="#/raporlar/sayim-sonucu">Sayım sonucu raporu</a>. Birleştirmek için soldan en az iki sayım seçin. Aynı deponun raflı sayımları kendi arasında, rafsız sayımları kendi arasında birleşir.</div>}
        </div>
      </div>
      <Gecmis yenile={() => setSayac((x) => x + 1)} />
    </>
  );
}

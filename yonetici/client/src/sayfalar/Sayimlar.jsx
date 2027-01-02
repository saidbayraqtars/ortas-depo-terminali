import React, { useEffect, useMemo, useState } from 'react';
import { KodKutusu } from '../kodkutusu.jsx';
import { personelMetni, PersonelSecici } from '../personel.jsx';
import { Alan, api, Btn, Durum, GomuluCtx, Icon, indir, miktar, Modal, Rozet, SAYIM_DURUM, SayfaBaslik, Secim, tarihSaat, useApp, useDepo, useGecikmeli, useOnay, useVeri } from '../lib.jsx';
import { SayimSecici, Sonuc } from './SayimBirlestir.jsx';
import { DonemDetay, SayimListesi, YeniDonem } from './SayimDonemi.jsx';
import { SayimSil } from './SayimSil.jsx';

// Depodaki raflar bölge (KAT, KO, KUTU…) ve grup (KAT-1, KAT-B…) olarak; tıklanan önek kapsama eklenir ya da çıkar.
function RafSecici({ depo, kapsam, degis }) {
  const { veri } = useVeri(`/raf-gruplari?depo=${encodeURIComponent(depo)}`, [depo]);
  const secili = kapsam.split(',').map((x) => x.trim().toLocaleUpperCase('tr-TR')).filter(Boolean);
  const cevir = (onek) => degis((secili.includes(onek) ? secili.filter((x) => x !== onek) : [...secili, onek]).join(', '));
  const Cip = ({ onek, adet, ana }) => (
    <button type="button" className={`chip sec-chip${secili.includes(onek) ? ' on' : ''}${ana ? ' ana' : ''}`} onClick={() => cevir(onek)} title={`${adet} raf`}>
      {onek} <span className="muted">{adet}</span>
    </button>
  );
  if (!veri?.length) return null;
  return (
    <div className="field">
      <span>Bölge / kat seçin</span>
      <div className="raf-gruplari">
        {veri.map((b) => (
          <div key={b.onek} className="chip-list">
            <Cip onek={b.onek} adet={b.adet} ana />
            {b.gruplar.length > 1 && b.gruplar.map((g) => <Cip key={g.onek} {...g} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

// Ürüne göre sayım: stok kodları yapıştırılır ya da aranıp eklenir; hepsi tek sayımdadır (raftaki öteki ürünlere dokunulmaz).
function UrunSecici({ depo, kodlar, degis, onizleme }) {
  return (
    <>
      <div className="notice info">
        <Icon name="info" />
        <p>Yalnız aşağıdaki ürünler sayılır, hepsi tek sayımda. Terminalde raf okutulup ürün okutulur; raftaki başka ürünlere izin verilmez ve dokunulmaz. Rafı olmayan ürün, okutulduğu rafa kaydedilir.</p>
      </div>
      <KodKutusu depo={depo} kodlar={kodlar} degis={degis} etiket="Sayılacak ürünler (stok kodu)" />
      {onizleme && (
        <div className={`notice ${onizleme.bulunamayan.length ? 'warn' : 'info'}`}>
          <Icon name="info" />
          <div>
            <p style={{ margin: 0 }}>
              <b>{onizleme.bulunan.length + onizleme.rafsiz.length} ürün</b> sayılacak.{onizleme.rafsiz.length > 0 && <> {onizleme.rafsiz.length} ürünün bu depoda rafı yok; terminalde listenin sonunda durur, bulunduğu raf okutulunca o rafa kaydedilir.</>}
            </p>
            {onizleme.bulunamayan.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <b>{onizleme.bulunamayan.length} satır bulunamadı, sayıma girmez.</b> <span className="muted small">Kart Vega'da silinmiş ya da Hizmet tipinde olabilir, ya da kod farklı yazılmıştır (Ürünler › Neden terminalde yok?).</span>
                <div className="mono small" style={{ maxHeight: 120, overflowY: 'auto', whiteSpace: 'pre-wrap', userSelect: 'text' }}>{onizleme.bulunamayan.join('\n')}</div>
              </div>
            )}
            {onizleme.yakin.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <b>{onizleme.yakin.length} kodun yazımı farklı, şu ürünler alındı:</b>
                <div className="mono small" style={{ maxHeight: 120, overflowY: 'auto', whiteSpace: 'pre-wrap', userSelect: 'text' }}>{onizleme.yakin.map((y) => `${y.girdi} = ${y.kod}`).join('\n')}</div>
              </div>
            )}
            {onizleme.raflar.length > 0 && <div className="chip-list" style={{ marginTop: 6 }}>{onizleme.raflar.slice(0, 12).map((r) => <span key={r} className="chip">{r}</span>)}{onizleme.raflar.length > 12 && <span className="muted small">+{onizleme.raflar.length - 12}</span>}</div>}
          </div>
        </div>
      )}
    </>
  );
}

function YeniSayim({ kapat, tamam }) {
  const { toast } = useApp();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('RAF');
  const [blind, setBlind] = useState(true);
  const [note, setNote] = useState('');
  const [personel, setPersonel] = useState([]);
  const { depolar, cok, depo: secili, varsayilan } = useDepo();
  const [depo, setDepo] = useState(String(secili || varsayilan || depolar[0]?.ind || ''));
  const [kapsam, setKapsam] = useState('');
  const [onizleme, setOnizleme] = useState(null);
  const [yol, setYol] = useState('raf'); // 'raf': raflara göre, 'urun': ürüne göre
  const [kodlar, setKodlar] = useState('');
  const [urunOn, setUrunOn] = useState(null);
  const urunlu = kind === 'RAF' && yol === 'urun';
  const kapsamli = kind === 'RAF' && !urunlu && kapsam.trim() !== '';
  useEffect(() => {
    if (!urunlu || !kodlar.trim()) return setUrunOn(null);
    let iptal = false;
    const t = setTimeout(() => {
      api('/sayim-urun', { method: 'POST', body: { depo, kodlar } }).then((d) => !iptal && setUrunOn(d)).catch((e) => !iptal && toast(e.message, true));
    }, 300);
    return () => { iptal = true; clearTimeout(t); };
  }, [urunlu, kodlar, depo, toast]);
  useEffect(() => {
    if (!kapsamli) return setOnizleme(null);
    let iptal = false;
    const t = setTimeout(() => {
      api(`/sayim-kapsam?depo=${encodeURIComponent(depo)}&kapsam=${encodeURIComponent(kapsam)}`)
        .then((d) => !iptal && setOnizleme(d))
        .catch((e) => !iptal && setOnizleme({ hata: e.message }));
    }, 250);
    return () => { iptal = true; clearTimeout(t); };
  }, [kapsam, depo, kapsamli]);
  const varsayilanBaslik = kind === 'GENEL' ? 'Genel sayım' : kind === 'RAFSIZ' ? 'Rafsız sayım' : urunlu ? 'Ürün sayımı' : kapsamli ? `${kapsam.split(',').map((x) => x.trim().toLocaleUpperCase('tr-TR')).filter(Boolean).join(', ')} raf sayımı` : 'Raf sayımı';
  const ac = async () => {
    try {
      const r = await api('/sayimlar', { method: 'POST', body: { title: title || varsayilanBaslik, kind, blind, note, depo, scope: kind === 'RAF' && !urunlu ? kapsam : '', urunler: urunlu ? kodlar : undefined, yalnizUrun: urunlu ? true : undefined, personel } });
      toast(`${r.no} açıldı${urunlu ? `: ${r.urun} ürün${r.bulunamayan.length ? `, ${r.bulunamayan.length} satır bulunamadı` : ''}` : ''}; ${personel.length ? 'seçilen kişilerin terminalinde' : 'terminallerde'} bir dakika içinde görünür`);
      tamam(r.id);
    } catch (e) {
      toast(e.message, true);
    }
  };
  return (
    <Modal baslik="Yeni sayım" kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" onClick={ac} disabled={urunlu ? !(urunOn?.bulunan.length || urunOn?.rafsiz.length) : kapsamli && (!onizleme || Boolean(onizleme.hata) || onizleme.adet === 0)}>Sayımı aç</Btn></>}>
      {cok && (
        <Alan etiket="Depo" ipucu="Terminalde yalnız bu depoyu seçen cihazlar sayar">
          <select className="inp" value={depo} onChange={(e) => setDepo(e.target.value)}>
            {depolar.map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
          </select>
        </Alan>
      )}
      <PersonelSecici depo={depo} secili={personel} degis={setPersonel} />
      <Alan etiket="Başlık" ipucu="Terminalde görünür: Koridor A, Yıl sonu sayımı…"><input className="inp" value={title} placeholder={varsayilanBaslik} onChange={(e) => setTitle(e.target.value)} autoFocus /></Alan>
      <Alan etiket="Sayım türü">
        <Secim deger={kind} degis={setKind} secenekler={[['RAF', 'Raf sayımı'], ['GENEL', 'Genel sayım (Vega\'ya yazılır)'], ['RAFSIZ', 'Rafsız (envanter)']]} />
      </Alan>
      <div className={`notice ${kind === 'GENEL' ? 'warn' : 'info'}`}>
        <Icon name="info" />
        <p>
          {kind === 'GENEL'
            ? 'Onaylarken sayılan ürünlerin Vega stoku, raflardaki toplam + rafa kaldırılmayı bekleyen miktara çekilir (sayım giriş/çıkış fişi). Depo baştan sona sayılmalı.'
            : kind === 'RAFSIZ'
              ? 'Raf okutulmaz: terminalde yalnız ürün okutulur. Birden çok terminal sayabilir, aynı ürünün sayıları toplanır. Sayılan toplam Vega stokuyla karşılaştırılır; raf miktarları değişmez. Onaylarken isterseniz Vega stoku sayılana çekilir. Terminal 2.5.0 gerekir.'
              : 'Yalnız raf miktarları düzelir; Vega stoku değişmez. İlk yerleşim ve bölüm sayımları için.'}
        </p>
      </div>
      {kind === 'RAF' && (
        <Alan etiket="Neye göre sayılsın?">
          <Secim deger={yol} degis={setYol} secenekler={[['raf', 'Raflara göre (rafın tamamı)'], ['urun', 'Ürüne göre (yalnız seçilen ürünler)']]} />
        </Alan>
      )}
      {urunlu && <UrunSecici depo={depo} kodlar={kodlar} degis={setKodlar} onizleme={urunOn} />}
      {kind === 'RAF' && !urunlu && <RafSecici depo={depo} kapsam={kapsam} degis={setKapsam} />}
      {kind === 'RAF' && !urunlu && (
        <Alan etiket="Sayılacak raflar" ipucu={'Yukarıdan seçin ya da raf kodunun başını yazın, virgülle birden çok: KAT-1, KO-4, TK2-HY. "KAT-1" KAT-10\'u kapsamaz; kapsasın isterseniz KAT-1* yazın. Boş: bütün raflar.'}>
          <input className="inp mono" value={kapsam} placeholder="Bütün raflar" onChange={(e) => setKapsam(e.target.value)} />
        </Alan>
      )}
      {kapsamli && onizleme && (
        onizleme.hata ? <div className="notice err"><Icon name="alert" /><p>{onizleme.hata}</p></div>
          : onizleme.adet === 0 ? <div className="notice warn"><Icon name="warning" /><p>Bu depoda uyan tanımlı raf yok.{onizleme.oneri && <> <a href="#" onClick={(e) => { e.preventDefault(); setKapsam(onizleme.oneri.kapsam); }}><b>{onizleme.oneri.kapsam}</b></a> yazarsanız {onizleme.oneri.adet} raf.</>}</p></div>
            : (
              <div className="notice info">
                <Icon name="info" />
                <div>
                  <p style={{ margin: '0 0 6px' }}><b>{onizleme.adet} raf</b> sayılacak. Terminal bu sayımda başka rafı kabul etmez.{onizleme.oneri && <span className="muted"> ({onizleme.oneri.kapsam}: {onizleme.oneri.adet} raf)</span>}</p>
                  <div className="chip-list">{onizleme.ornek.map((r) => <span key={r} className="chip">{r}</span>)}{onizleme.adet > onizleme.ornek.length && <span className="muted small">+{onizleme.adet - onizleme.ornek.length}</span>}</div>
                </div>
              </div>
            )
      )}
      <label className="check"><input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} /><span><b>Kör sayım</b><br /><span className="muted small">Sayan kişi sistemdeki miktarı görmez.</span></span></label>
      <Alan etiket="Not"><input className="inp" value={note} onChange={(e) => setNote(e.target.value)} /></Alan>
    </Modal>
  );
}

/** İptal, sayımdan Vega'ya yazılmış fişi silmez (Ortaş'ta 2026-12-22 deneme sayımlarının fişleri böyle Vega'da kaldı). */
const iptalFisMetni = (urunler) => {
  const yazilan = urunler.filter((u) => u.duzeltildi);
  if (!yazilan.length) return '';
  const fisler = [...new Set(yazilan.flatMap((u) => (u.karar?.belgeler || []).map((b) => b.belgeNo)))];
  return `DİKKAT: bu sayımdan ${yazilan.length} ürünün Vega stoku düzeltildi${fisler.length ? ` (${fisler.slice(0, 6).join(', ')}${fisler.length > 6 ? ` ve ${fisler.length - 6} fiş daha` : ''})` : ''}. İptal bu fişleri silmez, Vega'da kalırlar; silinsin istiyorsanız önce düzeltmeleri geri alın. `;
};

const SAYIM_GRUP = (s) => (s.status === 'CLOSED' ? 'onay' : s.status === 'OPEN' ? 'sayiliyor' : 'biten');
const kisaTarih = (ts) => new Date(ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });

/** Terminalden başlatılan kör sayımlar topluca, Vega'ya yazmadan onaylanır. */
const korBekleyen = (s) => s.status === 'CLOSED' && s.source === 'TERMINAL' && Boolean(s.blind);
function TopluOnay({ sayimlar, kapat, tamam }) {
  const { toast } = useApp();
  const [sec, setSec] = useState(() => new Set(sayimlar.map((s) => s.id)));
  const [mesgul, setMesgul] = useState(false);
  const [hatalar, setHatalar] = useState([]);
  const hepsi = sec.size === sayimlar.length;
  const cevir = (id) => setSec((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const onayla = async () => {
    setMesgul(true);
    try {
      const r = await api('/sayimlar/toplu-onayla', { method: 'POST', body: { sayimlar: [...sec] } });
      toast(`${r.onaylanan} sayım onaylandı; Vega'ya yazılmadı`);
      tamam();
      if (r.hatalar.length) setHatalar(r.hatalar);
      else kapat();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  if (hatalar.length) {
    return (
      <Modal baslik="Onaylanamayan sayımlar" kapat={kapat} alt={<Btn kind="primary" onClick={kapat}>Tamam</Btn>}>
        {hatalar.map((h) => <div key={h.no}><span className="mono">{h.no}</span>: {h.hata}</div>)}
      </Modal>
    );
  }
  return (
    <Modal baslik="Kör sayımları topluca onayla" kapat={() => !mesgul && kapat()} alt={<><Btn onClick={kapat} disabled={mesgul}>Vazgeç</Btn><Btn kind="primary" icon="check" busy={mesgul} disabled={!sec.size} onClick={onayla}>Vega'ya yazmadan onayla ({sec.size})</Btn></>}>
      <p style={{ margin: 0 }}>Terminalden başlatılan kör sayımlar "Biten" listesine geçer. <b>Vega'ya fiş yazılmaz, stok değişmez.</b></p>
      <div className="notice info"><Icon name="info" /><p>Onaylanan sayımlara "Birlikte göster" ile toplu bakılır, ama içinden stok düzeltilemez. Gerekirse sayımı açıp "Onayı geri al" deyin.</p></div>
      <label className="check"><input type="checkbox" checked={hepsi} onChange={() => setSec(hepsi ? new Set() : new Set(sayimlar.map((s) => s.id)))} /><span>Hepsi ({sayimlar.length})</span></label>
      <div className="birlestir-ozet">
        {sayimlar.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={sec.has(s.id)} onChange={() => cevir(s.id)} /><span><span className="mono">{s.no}</span> <span className="muted">{kisaTarih(s.created_at)} · {s.depoAd}{s.note ? ` · ${s.note}` : ''}</span></span></label>)}
      </div>
    </Modal>
  );
}

/** Sayımlar: solda sayım listesi, sağda seçilenin ayrıntısı ve onayı. Seçim adreste durur (#/sayim/<no>). */
export default function Sayimlar({ secili = '', birlikte = null, donem = '' }) {
  const { veri: hamVeri, hata, yukleniyor, yukle } = useVeri('/sayimlar');
  const { depo: dSuz, cok } = useDepo();
  const veri = hamVeri && (dSuz ? hamVeri.filter((s) => String(s.depo) === String(dSuz)) : hamVeri);
  const { veri: hamDonem, yukle: yukleDonem } = useVeri('/sayim-donemleri');
  const donemler = (hamDonem || []).filter((d) => !dSuz || String(d.depo) === String(dSuz));
  const [yeniDonem, setYeniDonem] = useState(false);
  const [silme, setSilme] = useState(false);
  const [yeni, setYeni] = useState(false);
  const [topluOnay, setTopluOnay] = useState(null);
  const [surum, setSurum] = useState(0);
  const [filtre, setFiltre] = useState(null);
  // Hepsi: iptal edilenler yalnız "Biten"de (ya da seçiliyse) görünür; benzerler kapalı kümelerde durduğu için liste uzamaz.
  const tumu = veri || [];
  const aktifGrup = filtre || 'hepsi';
  const liste = tumu.filter((s) => (aktifGrup === 'hepsi' ? s.status !== 'CANCELLED' || s.id === secili : SAYIM_GRUP(s) === aktifGrup));
  const korler = tumu.filter(korBekleyen);
  // Birlikte göster: listeden işaretlenen sayımların eksiği ve fazlası sağda tek listede. Seçim adreste durur (#/sayimlar-birlikte/<no,no>).
  const coklu = birlikte !== null;
  const birliktekiler = (birlikte || '').split(',').filter((x) => tumu.some((s) => s.id === x && s.status !== 'CANCELLED'));
  const birlikteSec = (l) => { window.location.hash = `/sayimlar-birlikte${l.length ? `/${l.map(encodeURIComponent).join(',')}` : ''}`; };
  const birlikteSecim = useGecikmeli(birliktekiler.join(), 400);
  const gosterilen = birliktekiler.length > 1 ? birlikteSecim.split(',').filter(Boolean) : [];
  // Hiçbir şey seçilmediyse açık dönemin sonucu, yoksa ilk bekleyen sayım açılır.
  const aktifDonem = donem || (!secili && !coklu ? donemler.find((d) => d.acik)?.id : '') || '';
  const ilk = liste.find((s) => s.status === 'CLOSED') || liste.find((s) => s.status === 'OPEN') || liste[0];
  const aktifId = secili || (!aktifDonem && ilk ? String(ilk.id) : '');
  const yenile = () => { yukle(); yukleDonem(); };
  return (
    <>
      <SayfaBaslik baslik="Sayımlar" alt="Vega ile karşılaştırma">
        {(tumu.length > 0 || donemler.length > 0) && <Btn icon="trash" title="Eski sayım kayıtlarını tamamen sil" onClick={() => setSilme(true)}>Sayımları sil</Btn>}
        <Btn icon="layers" title="Parça parça yapılan sayımları tek listede değerlendir, stoğu oradan düzelt" onClick={() => (window.location.hash = '/sayim-birlestir')}>Birleştir</Btn>
        <Btn icon="folder" onClick={() => (window.location.hash = '/raporlar/sayim-sonucu')}>Toplam sonuç</Btn>
        <Btn icon="calendar" title="Sıfırdan sayıma başla: eski sayımlar Onaylandı'ya taşınır, yeni sayımlar ayrı tarihli dönemde toplanır" onClick={() => setYeniDonem(true)}>Yeni sayım dönemi</Btn>
        <Btn kind="accent" icon="plus" kisayol="N" onClick={() => setYeni(true)}>Yeni sayım</Btn>
      </SayfaBaslik>
      <div className="bolme genis">
        <div className="card bolme-liste">
          <div className="toolbar">
            <Secim deger={aktifGrup} degis={setFiltre} secenekler={[['hepsi', 'Hepsi'], ['onay', 'Onay bekleyen'], ['sayiliyor', 'Sayılıyor'], ['biten', 'Biten']]} />
            {['onay', 'hepsi'].includes(aktifGrup) && korler.length > 1 && <Btn size="sm" icon="check" title="Terminalden başlatılan kör sayımları Vega'ya yazmadan onayla" onClick={() => setTopluOnay(korler)}>Kör sayımları topluca onayla ({korler.length})</Btn>}
            {coklu
              ? <Btn size="sm" icon="x" onClick={() => (window.location.hash = '/sayimlar')}>Seçimi bitir{birliktekiler.length ? ` (${birliktekiler.length})` : ''}</Btn>
              : liste.length > 0 && <Btn size="sm" icon="layers" title="Birden çok sayım işaretle; eksikleri ve fazlaları tek listede gör" onClick={() => birlikteSec([])}>Birlikte göster</Btn>}
          </div>
          <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={liste.length === 0 && !donemler.some((d) => d.acik) && 'Bu listede sayım yok.'}>
            {coklu ? <SayimSecici liste={liste.filter((s) => s.status !== 'CANCELLED')} tumu={tumu} secili={birliktekiler} degis={birlikteSec} /> : <SayimListesi liste={liste} donemler={donemler} aktifId={aktifId} aktifDonem={aktifDonem} cok={cok && !dSuz} />}
          </Durum>
        </div>
        <div className="card panel">
          {coklu ? (gosterilen.length > 1 ? (
            <GomuluCtx.Provider value="panel">
              <Sonuc key={gosterilen.slice().sort().join()} ids={gosterilen} yenileListe={yukle} />
            </GomuluCtx.Provider>
          ) : birliktekiler.length > 1 ? <Durum yukleniyor /> : (
            <div className="bos-panel">Soldan en az iki sayım işaretleyin; eksikler ve fazlalar burada tek listede görünür. Onay bekleyen, sayılan ve biten sayımlar birlikte seçilebilir. Aynı deponun raflı sayımları kendi arasında, rafsız sayımları kendi arasında birleşir.</div>
          )) : aktifDonem ? (
            <GomuluCtx.Provider value="panel">
              <DonemDetay key={`${aktifDonem}:${surum}`} id={aktifDonem} yenileListe={yenile} />
            </GomuluCtx.Provider>
          ) : aktifId ? (
            <GomuluCtx.Provider value="panel">
              <SayimDetay key={`${aktifId}:${surum}`} id={aktifId} yenileListe={yukle} />
            </GomuluCtx.Provider>
          ) : (
            <div className="bos-panel">Soldan bir sayım seçin ya da yeni sayım açın.</div>
          )}
        </div>
      </div>
      {topluOnay && <TopluOnay sayimlar={topluOnay} kapat={() => setTopluOnay(null)} tamam={() => { yukle(); setSurum((x) => x + 1); }} />}
      {silme && <SayimSil kapat={() => setSilme(false)} tamam={() => { setSilme(false); window.location.hash = '/sayimlar'; yenile(); setSurum((x) => x + 1); }} />}
      {yeniDonem && <YeniDonem kapat={() => { setYeniDonem(false); yenile(); }} tamam={(id) => { setYeniDonem(false); yenile(); setSurum((x) => x + 1); window.location.hash = `/sayim-donemi/${id}`; }} />}
      {yeni && <YeniSayim kapat={() => setYeni(false)} tamam={(id) => { setYeni(false); yukle(); window.location.hash = `/sayim/${id}`; }} />}
    </>
  );
}

// Kapsamlı raf sayımında ilerleme: kapsamdaki raflardan kaçı sayıldı, hangileri kaldı.
function KapsamKarti({ k }) {
  const [hepsi, setHepsi] = useState(false);
  const goster = hepsi ? k.kalan : k.kalan.slice(0, 60);
  const yuzde = k.raf ? Math.floor((k.sayilan / k.raf) * 100) : 0;
  return (
    <div className="card" style={{ marginBottom: 14, padding: 16 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <b>Kapsam: <span className="mono">{k.onekler.join(', ')}</span></b>
        <span className="muted">· {k.sayilan} / {k.raf} raf sayıldı (%{yuzde})</span>
      </div>
      <div className="progress" style={{ marginBottom: 10 }}><i style={{ width: `${yuzde}%` }} /></div>
      {k.kalanAdet === 0 ? <p className="muted" style={{ margin: 0 }}>Kapsamdaki bütün raflar sayıldı.</p> : (
        <>
          <p className="muted small" style={{ margin: '0 0 6px' }}>Sayılmayan {k.kalanAdet} raf:</p>
          <div className="chip-list">
            {goster.map((r) => <span key={r} className="chip">{r}</span>)}
            {k.kalan.length > goster.length && <Btn size="sm" onClick={() => setHepsi(true)}>Hepsini göster (+{k.kalan.length - goster.length})</Btn>}
            {k.kalanAdet > k.kalan.length && <span className="muted small">(ilk {k.kalan.length} gösteriliyor)</span>}
          </div>
        </>
      )}
      {k.disinda.length > 0 && <div className="notice warn" style={{ marginTop: 10 }}><Icon name="warning" /><p>Kapsam dışında sayılan raf (eski terminal sürümünden): {k.disinda.join(', ')}</p></div>}
    </div>
  );
}

// Sayılmayan raflar: "TK1-BJ-84 (sistemde 1)". Program fark hesabında bu kaydı olduğu gibi var sayar.
const rafListe = (raflar) => raflar.map((r) => `${r.shelf} (sistemde ${miktar(r.qty)}${r.sayim ? `, ${r.sayim} sayımında sayıldı` : ''})`).join(', ');

// Ürün bazlı sayımda (yeniden sayım dahil) sayılacak ürünler, üç ayrı bölümde: hiç sayılmayan, rafı kalan (eksik), sayılan (soluk).
function UrunDurumKarti({ d, acik, yenidenSay }) {
  const bolumler = [
    ['SAYILMADI', d.filter((x) => !x.sayildi), 'sayilmadi'],
    ['EKSİK · rafı kaldı', d.filter((x) => x.sayildi && x.kalanRaf > 0), 'eksik'],
    ['SAYILDI', d.filter((x) => x.sayildi && !x.kalanRaf), 'tamam'],
  ];
  // Zaten açık bir yeniden sayımda duran ürün bir daha verilmez: aynı ürün iki işte birden görünürdü.
  const kalan = bolumler[0][1].filter((x) => !x.yeniden);
  const verilen = bolumler[0][1].filter((x) => x.yeniden);
  const tamam = bolumler[2][1].length;
  const yuzde = d.length ? Math.floor((tamam / d.length) * 100) : 0;
  return (
    <div className="card" style={{ marginBottom: 14, padding: 16 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <b>Sayılacak ürünler</b>
        {/* Üç sayı birlikte yazılır: yalnız "8 / 130" yazınca sayılmayan 119 ile toplam tutmuyor sanılıyordu (Ortaş, 2027-01-02). */}
        <span className="muted">· {d.length} ürün: <b>{tamam}</b> tamam (%{yuzde}){bolumler[1][1].length > 0 && <> · <b>{bolumler[1][1].length}</b> sayıldı ama rafı kaldı</>} · <b>{bolumler[0][1].length}</b> sayılmadı</span>
        <div className="grow" />
        {/* Sayım açıkken kalan ürünler terminalde zaten duruyor: ikinci sayım açılırsa aynı ürün iki işte birden görünür. */}
        {acik && bolumler[0][1].length > 0 && <span className="muted">Kalanları ayrı sayım yapmak için önce sayımı kapatın</span>}
        {!acik && verilen.length > 0 && <span className="muted">{verilen.length} ürün zaten sayılıyor: {[...new Set(verilen.map((x) => x.yeniden))].join(', ')}</span>}
        {!acik && yenidenSay && kalan.length > 0 && <Btn size="sm" kind="primary" icon="refresh" onClick={() => yenidenSay(kalan)} title="Hiç okutulmayan ürünleri yeni bir sayım olarak terminale ver">Sayılmayanları yeniden say ({kalan.length})</Btn>}
      </div>
      <div className="progress" style={{ marginBottom: 6 }}><i style={{ width: `${yuzde}%` }} /></div>
      {bolumler.map(([ad, liste, tur]) => liste.length > 0 && <UrunBolumu key={tur} ad={ad} liste={liste} tur={tur} />)}
    </div>
  );
}

function UrunBolumu({ ad, liste, tur }) {
  const [hepsi, setHepsi] = useState(false);
  const goster = hepsi ? liste : liste.slice(0, 40);
  return (
    <div className={`bolum bolum-${tur}`}>
      <div className="bolum-ad">{ad} ({liste.length})</div>
      {goster.map((x) => (
        <a key={x.productId} href={`#/urun/${x.productId}`} className="bolum-satir">
          <span className="mono">{tur === 'tamam' ? '✓ ' : ''}{x.code}</span>
          <span className="bolum-urun">{x.name}</span>
          {x.kalanRaf > 0 && <b className="bolum-raf">Sayılmayan raf: {rafListe(x.raflar)}</b>}
        </a>
      ))}
      {liste.length > goster.length && <Btn size="sm" onClick={() => setHepsi(true)}>Hepsini göster (+{liste.length - goster.length})</Btn>}
    </div>
  );
}

// En üstteki önemli uyarı: rafı kalan ürünlerde fark kesin değildir.
function EksikRafUyarisi({ liste, goster }) {
  if (!liste.length) return null;
  return (
    <div className="notice err uyari-buyuk" style={{ marginBottom: 14 }}>
      <Icon name="warning" />
      <div style={{ flex: 1 }}>
        <b>DİKKAT: {liste.length} ürünün sayılmayan rafı var. Fark kesin değil.</b>
        <p>Fark yalnız sayılan ile Vega arasındadır; sayılmayan raftaki mal eksik görünür. Rafı sayın; rafta ürün yoksa rafı boş (0) olarak gönderin.</p>
        {liste.slice(0, 5).map((u) => <div key={u.productId}><span className="mono">{u.code}</span>: {rafListe(u.sayilmayanRaflar)}</div>)}
        {liste.length > 5 && <div>+{liste.length - 5} ürün daha</div>}
        <div style={{ marginTop: 8 }}><Btn size="sm" onClick={goster}>Bu ürünleri göster</Btn></div>
      </div>
    </div>
  );
}

/** Fark hücresi: rafı kalan üründe sayı tek başına yazılmaz, "kesin değil" ile birlikte gösterilir. */
function FarkHucresi({ u }) {
  const eksik = u.sayilmayanRaflar.length > 0;
  const neden = [eksik && `Sayılmayan raf: ${rafListe(u.sayilmayanRaflar)}`, u.rafaKaldirilacak > 0 && `${miktar(u.rafaKaldirilacak)} adet rafa kaldırılmalı`].filter(Boolean).join(' · ');
  return (
    <td className={`num ${u.fark > 0 ? 'pos' : u.fark < 0 ? 'neg' : 'muted'}`} title={u.donmus ? `Sayım anındaki fark. Şu anki Vega stokuyla: ${isaret(u.farkSimdi)}` : ''}>
      {miktar(u.fark, true)}
      {neden && <div title={neden}><Rozet tur="b-err">Kesin değil</Rozet></div>}
    </td>
  );
}

// Canlı sayım (2.2.0): ürünün Vega farkı sayım anında dondurulur. Notu: elle bakılacak / Vega bekleniyor / sonradan düşülen hareket.
const isaret = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + miktar(Math.abs(x));
const BEKLEYEN_UYARI = 'Rafa bekleyen kaydın yalnız bir kısmı Vega stokuna uyuyor; gerçek bir eksik ya da fazla gizlenmiş olabilir. Mal depodaysa rafa kaldırın, değilse Mal kabul\'de belgesini kapatın; sonra ürünü yeniden saydırın.';
function CanliNot({ u, rafsiz = false }) {
  if (u.bekleyenSupheli) return <span title={BEKLEYEN_UYARI}><Rozet tur="b-warn">Elle bak</Rozet><span className="small muted"> rafa bekleyen kayıt uyuşmuyor</span></span>;
  if (u.kontrol) {
    const neden = u.belirsiz === null
      ? (u.donmaDetay?.neden || 'Sayım saatine ait Vega okuması yok')
      : rafsiz
        ? `Ürün terminallerde farklı saatlerde sayıldı; arada Vega'da ${isaret(u.belirsiz)} hareket (satış vb.) var, sayılmadan önce mi sonra mı çıktığı bilinmiyor. Ürünü yeniden saydırın ya da farkı bilerek yazın.`
        : `Ürünün rafları farklı saatlerde sayıldı; arada Vega'da raf kaydına işlemeyen ${isaret(u.belirsiz)} hareket (satış vb.) var, hangi raftan olduğu bilinmiyor. Ürünü yeniden saydırın ya da farkı bilerek yazın.`;
    return <span title={neden}><Rozet tur="b-warn">Elle bak</Rozet>{u.belirsiz !== null && <span className="small muted"> arada {isaret(u.belirsiz)}{u.aralik ? `, gerçek fark ${isaret(u.aralik[0])} … ${isaret(u.aralik[1])}` : ''}</span>}</span>;
  }
  if (u.dondurma === 'BEKLIYOR') return <span title="Sayım gönderildikten sonraki ilk Vega okumasında sayım anındaki fark sabitlenir. O zamana kadar fark şu anki Vega stokuna göre gösterilir."><Rozet tur="b-mute">Vega bekleniyor</Rozet></span>;
  const notlar = [];
  if (u.donmus && Math.abs(u.duzeltme) > 1e-9) {
    const neden = (u.duzeltmeNedeni || []).map((x) => `${x.ad} ${isaret(x.miktar)}`).join(', ');
    notlar.push(`sayımdan sonra ${isaret(u.duzeltme)} Vega hareketi düşüldü${neden ? ` (${neden})` : ''}`);
  }
  if (u.aciklandi) notlar.push('sayım sırasında ya da hemen sonrasında hareket var, o hareketle Vega ile uyuşuyor');
  if (u.sevkBekleyen > 0) notlar.push(`${miktar(u.sevkBekleyen)} adet siparişe toplandı, sevk bekliyor`);
  for (const r of u.sonraSayilan || []) notlar.push(`${r.shelf} rafı sonra ${r.no} sayımında ${miktar(r.adet)} sayıldı, fark ona göre`);
  if (Math.abs(u.hareketSonra || 0) > 1e-9) notlar.push(`sayıldıktan sonra rafta ${isaret(u.hareketSonra)} (sayılana eklendi)`);
  if (u.zamansiz) notlar.push('eski terminal: sayım saati yok');
  return notlar.length ? <span className="small muted" title={u.donmus ? `Onay anındaki Vega stokuyla fark ${isaret(u.farkSimdi)} olurdu` : ''}>{notlar.join(' · ')}</span> : null;
}

/** Onayda varsayılan seçim: rafı sayılmayanlar, rafa kaldırılacak malı olanlar, elle bakılacaklar, Vega'sı beklenenler ve yeniden sayıma verilenler dışındaki farklı ürünler. */
const temiz = (u) => !u.sayilmayanRaflar.length && !u.rafaKaldirilacak && !u.kontrol && u.dondurma !== 'BEKLIYOR' && !u.yenidenSayim;

/** Ürün yeniden sayıma verilmişse: hangi sayımda ve ne durumda olduğu, oraya bağlantı. */
function YenidenRozet({ u }) {
  const y = u.yenidenSayim;
  if (!y) return null;
  const durum = { OPEN: 'sayılıyor', CLOSED: 'onay bekliyor', APPROVED: 'onaylandı' }[y.status] || '';
  return (
    <a href={`#/sayim/${y.id}`} onClick={(e) => e.stopPropagation()} title={`Bu ürün ${y.no} sayımında yeniden sayılıyor${durum ? ` (${durum})` : ''}. Asıl sayımın farkı yerine onu onaylayın.`}>
      <Rozet tur="b-info">Yeniden sayım · {y.no}{durum ? ` · ${durum}` : ''}</Rozet>
    </a>
  );
}

/**
 * Yeniden say: sayımdan işaretlenen ürünler yeni bir ürün bazlı sayım olarak terminale verilir ("iş emri"). Komple sayım geri
 * çevrilmez; bu sayım olduğu gibi kalır, yalnız bu ürünlerin farkı onayda varsayılan seçilmez.
 * `birlesik` (Birleştir ekranı): { sayimlar, depo, depoAd, rafsiz }; ürünler birden çok sayımdan gelir, tek yeni sayım açılır.
 */
export function YenidenSayPenceresi({ ozet, birlesik, urunler, kapat, tamam }) {
  const { toast } = useApp();
  const s = birlesik ? { depo: birlesik.depo, depoAd: birlesik.depoAd, kind: birlesik.rafsiz ? 'RAFSIZ' : 'RAF', no: birlesik.sayimlar.map((x) => x.no).join(', ') } : ozet.oturum;
  const rafsiz = s.kind === 'RAFSIZ';
  const [title, setTitle] = useState('');
  const [blind, setBlind] = useState(true);
  const [note, setNote] = useState('');
  const [personel, setPersonel] = useState([]);
  const [mesgul, setMesgul] = useState(false);
  const ac = async () => {
    setMesgul(true);
    try {
      const r = await api(birlesik ? '/sayim-birlestir/yeniden-say' : `/sayim/${s.id}/yeniden-say`, { method: 'POST', body: { sayimlar: birlesik?.sayimlar.map((x) => x.id), urunler: urunler.map((u) => u.productId), title: title.trim() || undefined, blind, note, personel } });
      toast(`${r.no} açıldı (${s.depoAd}): ${r.urun} ürün${r.raf ? `, ${r.raf} raf` : ''}; terminallerde bir dakika içinde görünür.`);
      tamam(r.id);
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Modal baslik="Yeniden say" kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" icon="refresh" busy={mesgul} onClick={ac}>Terminale ver</Btn></>}>
      <div className="notice info">
        <Icon name="info" />
        <p>
          {urunler.length} ürün{birlesik ? ' tek' : <>, <b>{s.no}</b> sayımından ayrılıp</>} yeni bir sayım olarak terminallere verilir.{' '}
          {rafsiz
            ? 'Terminalde raf okutulmadan yalnız bu ürünler okutulur; başka ürün sayıma girmez. Terminal 3.1.0 gerekir.'
            : 'Terminal, ürünlerin sayıldığı rafları sayar; yalnız bu ürünleri okutmaya izin verir, raftaki başka ürünlere dokunulmaz. Rafı olmayan ürün de aynı sayımdadır, okutulduğu rafa kaydedilir.'}{' '}
          {birlesik
            ? 'Seçili sayımlar olduğu gibi kalır. Yeni sayım gelince soldan onu da işaretleyin: bu ürünlerde yeni sayılan geçerli olur.'
            : `${s.no} olduğu gibi kalır; bu ürünlerin farkı onayında varsayılan seçilmez.`} Yeni sayım <b>{s.depoAd}</b> deposunda açılır, başka depoya düşmez.
        </p>
      </div>
      <div className="chip-list" style={{ maxHeight: 120, overflow: 'auto' }}>
        {urunler.slice(0, 40).map((u) => <span key={u.productId} className="chip" title={u.name}>{u.code}</span>)}
        {urunler.length > 40 && <span className="muted small">+{urunler.length - 40}</span>}
      </div>
      <Alan etiket="Başlık" ipucu="Terminalde görünür"><input className="inp" value={title} placeholder={birlesik ? 'Birleşik yeniden sayım' : `${s.no} yeniden sayım`} onChange={(e) => setTitle(e.target.value)} autoFocus /></Alan>
      <PersonelSecici depo={s.depo} secili={personel} degis={setPersonel} />
      <label className="check"><input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} /><span><b>Kör sayım</b><br /><span className="muted small">Sayan kişi sistemdeki miktarı görmez. Yeniden sayımda önerilir.</span></span></label>
      <Alan etiket="Not" ipucu="Terminalde görünmez; sayım listesinde kalır"><input className="inp" value={note} onChange={(e) => setNote(e.target.value)} /></Alan>
    </Modal>
  );
}

/** Satır kararı rozeti: sayım kabul edildi / Vega stoku düzeltildi / karar sonradan eskidi. */
function KararRozet({ u }) {
  const k = u.karar;
  if (!k) return null;
  if (!k.gecerli) {
    return <span title="Karar verildikten sonra ürün yeniden sayıldı, toplam değişti. Yeniden karar verin."><Rozet tur="b-warn">Karar eski</Rozet></span>;
  }
  if (k.tur === 'DUZELTME') {
    const belge = k.belgeler.map((d) => d.belgeNo).join(', ');
    return <span title={`Vega stoku sayılana çekildi (${isaret(k.fark)})${belge ? ` · ${belge}` : ''} · ${tarihSaat(k.zaman)}`}><Rozet tur="b-ok">Vega düzeltildi</Rozet></span>;
  }
  return <span title={`${k.kullanici} · ${tarihSaat(k.zaman)}`}><Rozet tur="b-ok">Sayıldı · kabul edildi</Rozet></span>;
}

/** Karar bekleyen: Vega ile farkı ya da sayılmayan rafı var, ne kabul edilmiş, ne düzeltilmiş, ne de yeniden sayıma verilmiş. */
const kararBekliyor = (u) => u.vegadaVar && (Math.abs(u.fark) > 1e-9 || u.sayilmayanRaflar.length > 0) && !u.kabul && !u.duzeltildi && !u.yenidenSayim;

/** Stoğu toplu düzeltmeye giren: Vega kartı olan, farkı duran, henüz düzeltilmemiş ürün. */
const topluDuzeltilir = (u) => u.vegadaVar && !u.duzeltildi && Math.abs(u.fark) > 1e-9;

function KararKart({ no, baslik, aciklama, children }) {
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '12px 14px', display: 'grid', gap: 8 }}>
      <b>{no} · {baslik}</b>
      <div className="small muted">{aciklama}</div>
      {children}
    </div>
  );
}

/**
 * Ürün satırının sağındaki "İşlem" düğmesi (Ortaş İsmail, 2026-12-21). Üç yol:
 *  1. Sayımı kabul et: sayılan doğru kabul edilir, ürüne "sayıldı" notu düşer (Vega'ya yazılmaz).
 *  2. Stoğu düzelt: sayılan doğru sayılır, sayımın deposunda Vega stoku şimdi düzeltilir.
 *  3. Sayıma gönder: ürün yeni sayım olarak aynı depoda terminale verilir (YenidenSayPenceresi).
 */
function UrunKararPenceresi({ ozet, u, dahil, kapat, tamam, yenidenAc }) {
  const { toast, durum } = useApp();
  const s = ozet.oturum;
  const rafsiz = s.kind === 'RAFSIZ';
  const [mesgul, setMesgul] = useState('');
  const [adim, setAdim] = useState('');
  const yol = `/sayim/${s.id}/urun/${encodeURIComponent(u.productId)}`;
  const yap = async (ad, son, body, mesaj) => {
    setMesgul(ad);
    try {
      const r = await api(`${yol}/${son}`, { method: 'POST', body: { dahil, ...body } });
      toast(mesaj(r));
      tamam();
    } catch (e) {
      toast(e.message, true);
      setMesgul('');
      setAdim('');
    }
  };
  const vegaMesaj = (r) => (r.docs?.length ? `Vega'ya yazıldı: ${r.docs.map((d) => d.belgeNo).join(', ')}` : 'Vega ile fark kalmadı; fiş kesilmedi');
  const k = u.karar;
  const vegaOk = Boolean(durum?.vega.ok);
  const yeniStok = u.vegaStock + u.fark;
  const yeniden = u.yenidenSayim;
  // Bu satırdan Vega'ya daha önce yazılmış düzeltme (ürün sonradan yeniden sayıldıysa karar eskimiş olabilir; fişler yine de Vega'da).
  const duzeltmeVar = k?.tur === 'DUZELTME';
  const eskiBelge = duzeltmeVar ? k.belgeler.map((d) => d.belgeNo).join(', ') : '';
  return (
    <Modal baslik="Ürün işlemi" kapat={kapat} alt={<Btn onClick={kapat}>Vazgeç</Btn>}>
      <div>
        <div className="name">{u.name}</div>
        <div className="code">{u.code}</div>
        <div className="small muted" style={{ marginTop: 4 }}>{s.no} · {s.depoAd}</div>
      </div>
      <div className="row" style={{ gap: 24, flexWrap: 'wrap' }}>
        <span><span className="muted small">Sayılan</span><br /><b>{u.sayilmadi ? '—' : miktar(u.sayilan)}</b></span>
        <span><span className="muted small">Vega</span><br /><b>{miktar(u.vegaStock)}</b></span>
        <span><span className="muted small">Fark</span><br /><b className={u.fark > 0 ? 'pos' : u.fark < 0 ? 'neg' : 'muted'}>{miktar(u.fark, true)}</b></span>
        <span><KararRozet u={u} /><YenidenRozet u={u} /></span>
      </div>
      {u.sayilmayanRaflar.length > 0 && <div className="notice err"><Icon name="warning" /><p><b>Sayılmayan raf var: {rafListe(u.sayilmayanRaflar)}.</b> {u.sayilmayanRaflar.some((r) => r.sayimOnayli) ? 'O rafın sayımı onaylı; buradan düzeltilirse oradaki mal Vega\'dan silinir. Ürünü yeniden saydırın, iki raf birlikte gelir.' : u.sayilmayanRaflar.some((r) => r.sayim) ? 'Öteki sayımda sayılan mal bu farkta yok; stoğu Sayımlar › Birleştir ekranında iki sayımı seçerek düzeltin.' : 'Fark kesin değil. Karar vermeden önce bu rafı saydırın.'}</p></div>}
      {u.rafaKaldirilacak > 0 && <div className="notice err"><Icon name="warning" /><p><b>{miktar(u.rafaKaldirilacak)} adet rafa kaldırılmayı bekliyor; sayılana girmedi.</b> Mal depodaysa önce rafa kaldırın. Şimdi düzeltirseniz bu mal da Vega'dan düşer.</p></div>}
      {u.bekleyenSupheli && <div className="notice warn"><Icon name="warning" /><p>{BEKLEYEN_UYARI}</p></div>}
      {u.kontrol && !u.bekleyenSupheli && <div className="notice warn"><Icon name="warning" /><p>Sayım sırasında Vega'da bu ürüne ait, ne zaman olduğu belirsiz hareket var; fark kesin değil. Önce sayıma göndermeniz önerilir.</p></div>}
      {u.dondurma === 'BEKLIYOR' && <div className="notice info"><Icon name="info" /><p>Vega farkı henüz sabitlenmedi; fark şu anki Vega stokuna göre gösteriliyor.</p></div>}

      <KararKart no="1" baslik="Sayımı kabul et" aciklama={'Sayılan doğru kabul edilir, ürüne "sayıldı" notu düşer ve satır karar verilmiş olur. Vega\'ya yazılmaz; fark istenirse sayım onayında yazılır.'}>
        <div className="row">
          {u.kabul
            ? <Btn busy={mesgul === 'kabul'} disabled={Boolean(mesgul)} onClick={() => yap('kabul', 'kabul', { kaldir: true }, () => 'Kabul kaldırıldı')}>Kabulü kaldır</Btn>
            : <Btn kind="primary" icon="check" busy={mesgul === 'kabul'} disabled={Boolean(mesgul) || u.sayilmadi || duzeltmeVar} onClick={() => yap('kabul', 'kabul', {}, () => 'Sayım kabul edildi')}>Sayımı kabul et</Btn>}
          {u.sayilmadi && <span className="small muted">Hiç okutulmamış ürün kabul edilemez.</span>}
          {duzeltmeVar && <span className="small muted">Vega stoku düzeltilmiş; önce düzeltmeyi geri alın.</span>}
        </div>
      </KararKart>

      <KararKart
        no="2"
        baslik="Stoğu düzelt"
        aciklama={u.duzeltildi
          ? `Vega stoku sayılana çekildi (${isaret(k.fark)}${k.belgeler.length ? ` · ${k.belgeler.map((d) => d.belgeNo).join(', ')}` : ''}). ${k.birlesim ? `Başka sayımlarla birlikte ${k.birlesim.no} ile yapıldı; geri almak için Birleştir ekranını açın.` : "Yanlışlıkla yapıldıysa geri alınır: fiş Vega'dan silinir."}`
          : `Sayılan doğru sayılır; ${s.depoAd} deposunda Vega stoku ${miktar(u.vegaStock)} → ${miktar(yeniStok)} yapılır (${u.fark > 0 ? 'sayım giriş' : 'sayım çıkış'} fişi, ${miktar(Math.abs(u.fark))} adet).${u.sayilmadi ? ' Ürün hiç okutulmadı: stok 0\'a çekilir.' : ''}`}
      >
        {duzeltmeVar && !u.duzeltildi && !k.birlesim && (
          <div className="notice info">
            <Icon name="info" />
            <p>Bu ürünün Vega stoku daha önce bu satırdan düzeltilmişti{eskiBelge ? ` (${eskiBelge})` : ''}; sonra yeniden sayıldı. Yukarıdaki fark o düzeltmeden sonrasıdır.{' '}
              {adim === 'geri'
                ? <><Btn size="sm" kind="danger solid" busy={mesgul === 'geri'} disabled={Boolean(mesgul)} onClick={() => yap('geri', 'duzeltme-geri-al', {}, () => 'Düzeltme geri alındı')}>Evet, eski düzeltmeyi geri al</Btn> <Btn size="sm" onClick={() => setAdim('')} disabled={Boolean(mesgul)}>Vazgeç</Btn></>
                : <Btn size="sm" icon="undo" disabled={Boolean(mesgul) || !vegaOk} onClick={() => setAdim('geri')}>Eski düzeltmeyi geri al</Btn>}
            </p>
          </div>
        )}
        {!u.duzeltildi && !rafsiz && <div className="notice warn"><Icon name="warning" /><p>Bu bir raf sayımı. Ürünün sayılmayan yerlerde (rafsız, başka bölümde) malı varsa Vega stoku eksik düşer.</p></div>}
        {!vegaOk && !u.duzeltildi && <div className="notice err"><Icon name="wifiOff" /><p>Vega'ya şu an ulaşılamıyor.</p></div>}
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {u.duzeltildi && k.birlesim ? <Btn icon="layers" onClick={() => (window.location.hash = '/sayim-birlestir')}>Birleştir ekranı</Btn> : u.duzeltildi ? (
            adim === 'geri'
              ? <><Btn kind="danger solid" icon="undo" busy={mesgul === 'geri'} disabled={Boolean(mesgul)} onClick={() => yap('geri', 'duzeltme-geri-al', {}, () => 'Düzeltme geri alındı')}>Evet, geri al</Btn><Btn onClick={() => setAdim('')} disabled={Boolean(mesgul)}>Vazgeç</Btn></>
              : <Btn icon="undo" disabled={Boolean(mesgul) || !vegaOk} onClick={() => setAdim('geri')}>Düzeltmeyi geri al</Btn>
          ) : adim === 'duzelt' ? (
            <>
              <Btn kind="primary" icon="check" busy={mesgul === 'duzelt'} disabled={Boolean(mesgul) || !vegaOk} onClick={() => yap('duzelt', 'duzelt', {}, vegaMesaj)}>Evet, Vega'ya yaz</Btn>
              <Btn onClick={() => setAdim('')} disabled={Boolean(mesgul)}>Vazgeç</Btn>
              <span className="small">{s.depoAd}: {u.fark > 0 ? '+' : '−'}{miktar(Math.abs(u.fark))} · {u.code}</span>
            </>
          ) : (
            <Btn icon="database" disabled={Boolean(mesgul) || !vegaOk || Math.abs(u.fark) < 1e-9} onClick={() => setAdim('duzelt')}>Stoğu düzelt</Btn>
          )}
          {Math.abs(u.fark) < 1e-9 && !u.duzeltildi && <span className="small muted">Vega ile fark yok.</span>}
        </div>
      </KararKart>

      <KararKart no="3" baslik="Sayıma gönder" aciklama={`Ürün yeni bir sayım olarak ${s.depoAd} deposunda terminale verilir; başka depoya (ör. Merkez) düşmez. Bu sayım olduğu gibi kalır.${rafsiz ? ' Terminal 3.1.0 gerekir.' : ''}`}>
        {yeniden && <div className="notice info"><Icon name="info" /><p>Bu ürün zaten <a href={`#/sayim/${yeniden.id}`}>{yeniden.no}</a> sayımında ({{ OPEN: 'sayılıyor', CLOSED: 'onay bekliyor', APPROVED: 'onaylandı' }[yeniden.status] || yeniden.status}).</p></div>}
        <div className="row">
          <Btn icon="refresh" disabled={Boolean(mesgul)} onClick={yenidenAc}>{yeniden ? 'Yine de sayıma gönder' : 'Sayıma gönder'}</Btn>
        </div>
      </KararKart>
    </Modal>
  );
}

/** "Sefa (TRM-02), Batuhan (TRM-03)": sayıma başlamış, henüz göndermemiş terminaller (çevrimdışı kalmış olabilir). */
const gondermeyenMetni = (l) => l.map((x) => `${x.user || '?'} (${x.device}${x.raflar.length ? ` · ${x.raflar.slice(0, 5).join(', ')}${x.raflar.length > 5 ? ' …' : ''}` : ''})`).join(', ');

function OnayPenceresi({ ozet, dahil, kapat, tamam }) {
  const { toast, durum } = useApp();
  const genel = ozet.oturum.kind === 'GENEL';
  const rafsiz = ozet.oturum.kind === 'RAFSIZ';
  const [vegaYaz, setVegaYaz] = useState(genel);
  const farkli = ozet.urunler.filter((u) => u.vegadaVar && Math.abs(u.fark) > 1e-9);
  const [secili, setSecili] = useState(() => new Set(farkli.filter(temiz).map((u) => u.productId)));
  const yenidenSay = farkli.filter((u) => u.yenidenSayim).length;
  const disarida = farkli.filter((u) => !temiz(u) && !u.yenidenSayim && !u.sayilmayanRaflar.length && !u.rafaKaldirilacak).length;
  const kaldirilacak = farkli.filter((u) => u.rafaKaldirilacak > 0).length;
  const eksik = ozet.urunler.filter((u) => u.sayilmayanRaflar.length);
  const supheli = ozet.urunler.filter((u) => u.bekleyenSupheli).length;
  const donmus = ozet.urunler.some((u) => u.donmus);
  const [mesgul, setMesgul] = useState(false);
  const giris = farkli.filter((u) => secili.has(u.productId) && u.fark > 0).length;
  const cikis = farkli.filter((u) => secili.has(u.productId) && u.fark < 0).length;
  const onayla = async () => {
    setMesgul(true);
    try {
      const r = await api(`/sayim/${ozet.oturum.id}/onayla`, { method: 'POST', body: { vegaYaz, stoknolar: [...secili], dahilSayilmayan: dahil } });
      const docs = r.sonuc?.docs || [];
      toast(vegaYaz ? (docs.length ? `Vega'ya yazıldı: ${docs.map((d) => d.belgeNo).join(', ')}` : 'Vega ile fark kalmadı; fiş kesilmedi') : 'Sayım onaylandı');
      tamam();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Modal genis baslik={`${ozet.oturum.no} onayla`} kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" icon="check" busy={mesgul} onClick={onayla} disabled={vegaYaz && !durum?.vega.ok}>{vegaYaz ? 'Onayla ve Vega\'ya yaz' : 'Onayla'}</Btn></>}>
      {ozet.gondermeyen?.length > 0 && <div className="notice err"><Icon name="warning" /><p><b>Sayımını henüz göndermeyen var:</b> {gondermeyenMetni(ozet.gondermeyen)}. {rafsiz ? 'Şimdi onaylarsanız onların saydığı farka girmez ve gönderimleri, onay geri alınana kadar kabul edilmez.' : 'Şimdi onaylarsanız onların saydığı farka girmez; sonradan gelirse "geç gelen" adıyla ayrı sayım olur.'}</p></div>}
      <p style={{ margin: 0 }}>{rafsiz ? 'Rafsız sayım raf miktarlarını değiştirmez.' : 'Raf miktarları sayım gönderilirken zaten güncellendi.'} Onay sayımı kapatır{vegaYaz ? ' ve Vega stokunu düzeltir' : ''}.</p>
      <label className="check">
        <input type="checkbox" checked={vegaYaz} onChange={(e) => setVegaYaz(e.target.checked)} />
        <span><b>Vega'ya sayım fişi yaz</b><br /><span className="muted small">{donmus
          ? 'Fark, sayımın yapıldığı andaki Vega stokuna göredir: sayımdan sonra kesilen satış ya da giriş fişe karışmaz. Farkı dondurulamayan ürünlerde fiş kesilirken Vega\'daki o anki stok kullanılır.'
          : 'Fark, fiş kesilirken Vega\'daki o anki stoka göre yeniden hesaplanır.'} Artı fark sayım giriş (93), eksi fark sayım çıkış (94) fişine gider.</span></span>
      </label>
      {eksik.length > 0 && <div className="notice err"><Icon name="warning" /><p><b>{eksik.length} ürünün sayılmayan rafı var; farkları kesin değil.</b> Bu ürünler varsayılan olarak seçilmedi: {eksik.slice(0, 8).map((u) => u.code).join(', ')}{eksik.length > 8 ? ' …' : ''}</p></div>}
      {kaldirilacak > 0 && <div className="notice err"><Icon name="warning" /><p><b>{kaldirilacak} ürünün rafa kaldırılacak malı var.</b> Varsayılan olarak seçilmedi: yazılırsa o mal da Vega'dan düşer.</p></div>}
      {supheli > 0 && <div className="notice warn"><Icon name="warning" /><p>{supheli} üründe rafa bekleyen kayıt Vega ile uyuşmuyor; eksik ya da fazla gizlenmiş olabilir. Onaylamadan önce "Elle bakılacaklar" süzgecinden bakın.</p></div>}
      {vegaYaz && !durum?.vega.ok && <div className="notice err"><Icon name="wifiOff" /><p>Vega'ya şu an ulaşılamıyor.</p></div>}
      {vegaYaz && rafsiz && <div className="notice warn"><Icon name="warning" /><p>Seçili ürünlerin Vega stoku terminallerin saydığı toplama çekilir. {dahil ? 'Hiç okutulmayan stoklu ürünler listede; seçilirse 0\'a çekilir.' : 'Hiç okutulmayan ürünler fişe girmez (sayım ekranında "Sayılmayan stoklu ürünleri ekle" işaretlenirse listeye gelir ve 0 sayılır).'}</p></div>}
      {vegaYaz && !genel && !rafsiz && <div className="notice warn"><Icon name="warning" /><p>Bu bir raf sayımı. Ürünün sayılmayan yerlerde (rafsız, başka bölümde) malı varsa Vega stoku eksik düşer. Emin değilseniz yalnız gerçekten tamamı sayılan ürünleri seçin.</p></div>}
      {vegaYaz && (
        <>
          <div className="row">
            <b>{secili.size} ürün seçili</b>
            <span className="muted">· {giris} giriş · {cikis} çıkış</span>
            <div style={{ flex: 1 }} />
            {disarida + yenidenSay + kaldirilacak + eksik.length > 0 && <Btn size="sm" onClick={() => setSecili(new Set(farkli.filter(temiz).map((u) => u.productId)))} title="Elle bakılacak, Vega'sı beklenen ve yeniden sayıma verilen ürünler hariç">Temizler</Btn>}
            <Btn size="sm" onClick={() => setSecili(new Set(farkli.map((u) => u.productId)))}>Hepsi</Btn>
            <Btn size="sm" onClick={() => setSecili(new Set())}>Hiçbiri</Btn>
          </div>
          {disarida > 0 && <div className="notice warn"><Icon name="warning" /><p>{disarida} ürün varsayılan olarak seçilmedi: sayım sırasında Vega'da {rafsiz ? 'ne zaman olduğu belirsiz' : 'raf kaydına işlemeyen'} hareket var ya da sayım anındaki Vega farkı henüz sabitlenmedi. Satırdaki nota bakın; gerekirse ürünü yeniden saydırın.</p></div>}
          {yenidenSay > 0 && <div className="notice info"><Icon name="info" /><p>{yenidenSay} ürün yeniden sayıma verildi, varsayılan seçilmedi. Bu ürünlerin farkı için yeniden sayımı onaylayın; yine de buradan seçebilirsiniz.</p></div>}
          <div className="tbl-scroll" style={{ maxHeight: 320, border: '1px solid var(--line)', borderRadius: 8 }}>
            <table className="tbl">
              <thead><tr><th /><th>Ürün</th><th className="num">Sayılan</th><th className="num">Vega</th><th className="num">Fark</th><th>Not</th></tr></thead>
              <tbody>
                {farkli.map((u) => (
                  <tr key={u.productId}>
                    <td style={{ width: 34 }}><input type="checkbox" checked={secili.has(u.productId)} onChange={() => setSecili((s) => { const n = new Set(s); n.has(u.productId) ? n.delete(u.productId) : n.add(u.productId); return n; })} /></td>
                    <td><div className="name">{u.name}</div><div className="code">{u.code}</div></td>
                    <td className="num">{u.sayilmadi ? '—' : miktar(u.sayilan)}</td>
                    <td className="num">{miktar(u.vegaStock)}</td>
                    <td className={`num ${u.fark > 0 ? 'pos' : 'neg'}`}>{miktar(u.fark, true)}</td>
                    <td>{u.sayilmayanRaflar.length > 0 && <Rozet tur="b-err">Sayılmayan raf</Rozet>}{u.rafaKaldirilacak > 0 && <Rozet tur="b-err">{miktar(u.rafaKaldirilacak)} rafa kaldırılacak</Rozet>}<YenidenRozet u={u} /><CanliNot u={u} rafsiz={rafsiz} /></td>
                  </tr>
                ))}
                {farkli.length === 0 && <tr><td colSpan={6} className="empty">Vega ile fark yok.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Sayım sonucu Excel: stok kodu, sayılan adet ve seçilen depoların Vega stoku. Depo seçimi bu bilgisayarda hatırlanır. */
function ExcelPenceresi({ ozet, dahil, kapat }) {
  const { toast } = useApp();
  const { depolar } = useDepo();
  const [secili, setSecili] = useState(() => {
    try {
      const k = JSON.parse(localStorage.getItem('sayimExcelDepolar') || 'null');
      if (Array.isArray(k) && k.some((d) => depolar.some((x) => x.ind === d))) return new Set(k.filter((d) => depolar.some((x) => x.ind === d)));
    } catch {}
    return new Set(depolar.map((d) => d.ind));
  });
  const [mesgul, setMesgul] = useState(false);
  const indirExcel = async () => {
    setMesgul(true);
    try {
      try { localStorage.setItem('sayimExcelDepolar', JSON.stringify([...secili])); } catch {}
      await indir(`/sayim/${ozet.oturum.id}/xlsx?depolar=${[...secili].join(',')}${dahil ? '&dahil=1' : ''}`, `${ozet.oturum.no}.xlsx`);
      kapat();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Modal baslik="Excel'e aktar" kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" icon="export" busy={mesgul} disabled={!secili.size} onClick={indirExcel}>İndir</Btn></>}>
      <p style={{ margin: 0 }}>Her ürün için stok kodu, sayılan adet ve seçtiğiniz depolardaki Vega stoku; sonda sayımın deposundaki fark.{dahil ? ' Sayılmayan stoklu ürünler de dahil.' : ''}</p>
      <Alan etiket="Sütun olacak depolar" ipucu={'Listede olmayan depo (ör. ARIZALI) için: Ayarlar › Vega › Kullanılan depolar\'da işaretleyin; mal kabul işi doğmasın isterseniz "Yalnız sayım yapılan depolar"da da işaretleyin.'}>
        <div className="chip-list" style={{ gap: 10 }}>
          {depolar.map((d) => (
            <label key={d.ind} className="check" style={{ minWidth: 160 }}>
              <input type="checkbox" checked={secili.has(d.ind)} onChange={() => setSecili((s) => { const n = new Set(s); n.has(d.ind) ? n.delete(d.ind) : n.add(d.ind); return n; })} />
              <span>{d.ad}</span>
            </label>
          ))}
        </div>
      </Alan>
    </Modal>
  );
}

/**
 * Toplu "Stoğu düzelt" (İsmail, 2026-12-31): işaretlenen ürünlerden farkı olanlar tek fişle Vega'ya yazılır. Farkı kesin olmayan (sayılmayan
 * raf, elle bakılacak, Vega bekleyen, yeniden sayıma verilmiş) kendiliğinden girmez; isteyen kutuyu işaretler.
 */
function TopluDuzeltPenceresi({ ozet, urunler, dahil, kapat, tamam }) {
  const { toast, durum } = useApp();
  const s = ozet.oturum;
  const [hepsi, setHepsi] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const farkli = urunler.filter(topluDuzeltilir);
  const kesinDegil = farkli.filter((u) => !temiz(u));
  const disi = new Set(hepsi ? [] : kesinDegil.map((u) => u.productId));
  const yazilacak = farkli.filter((u) => !disi.has(u.productId));
  const artan = yazilacak.filter((u) => u.fark > 0);
  const eksilen = yazilacak.filter((u) => u.fark < 0);
  const adet = (l) => miktar(l.reduce((t, u) => t + Math.abs(u.fark), 0));
  const vegaOk = Boolean(durum?.vega.ok);
  const yaz = async () => {
    setMesgul(true);
    try {
      const r = await api(`/sayim/${s.id}/toplu-duzelt`, { method: 'POST', body: { dahil, urunler: yazilacak.map((u) => ({ id: u.productId, fark: u.fark })) } });
      toast(r.docs.length ? `${r.no}: ${r.urun} ürün Vega'ya yazıldı (${r.docs.map((d) => d.belgeNo).join(', ')})` : 'Vega ile fark kalmadı; fiş kesilmedi');
      tamam();
    } catch (e) {
      toast(e.message, true);
      kapat(true);
    }
  };
  return (
    <Modal baslik="Stoğu düzelt" kapat={() => !mesgul && kapat()} alt={<><Btn onClick={() => kapat()} disabled={mesgul}>Vazgeç</Btn><Btn kind="primary" icon="check" busy={mesgul} disabled={!vegaOk || !yazilacak.length} onClick={yaz}>Evet, Vega'ya yaz ({yazilacak.length})</Btn></>}>
      <p style={{ margin: 0 }}><b>{s.depoAd}</b> deposunda {yazilacak.length} ürünün Vega stoku {s.no} sayımına çekilir.{urunler.length > farkli.length ? ` Seçilen ${urunler.length - farkli.length} üründe düzeltilecek fark yok.` : ''}</p>
      <div>
        {artan.length > 0 && <div>Yoktu, var oldu: <b className="pos">{artan.length} ürün, +{adet(artan)}</b> (sayım giriş fişi)</div>}
        {eksilen.length > 0 && <div>Vardı, eksik: <b className="neg">{eksilen.length} ürün, −{adet(eksilen)}</b> (sayım çıkış fişi)</div>}
      </div>
      <div className="birlestir-ozet">
        {yazilacak.slice(0, 50).map((u) => <div key={u.productId}><span className="mono">{u.code}</span> <span className="muted">{u.name}</span> <b className={u.fark > 0 ? 'pos' : 'neg'}>{isaret(u.fark)}</b></div>)}
        {yazilacak.length > 50 && <div className="muted">+{yazilacak.length - 50} ürün daha</div>}
      </div>
      {kesinDegil.length > 0 && (
        <div className="notice warn">
          <Icon name="warning" />
          <div>
            <p style={{ marginTop: 0 }}><b>{kesinDegil.length} ürünün farkı kesin değil</b> (sayılmayan raf, rafa kaldırılacak mal, elle bakılacak, Vega bekleyen ya da yeniden sayılan): {kesinDegil.slice(0, 6).map((u) => u.code).join(', ')}{kesinDegil.length > 6 ? ' …' : ''}</p>
            <label className="check"><input type="checkbox" checked={hepsi} onChange={(e) => setHepsi(e.target.checked)} /><span>Bunları da Vega'ya yaz</span></label>
          </div>
        </div>
      )}
      {!vegaOk && <div className="notice err"><Icon name="wifiOff" /><p>Vega'ya şu an ulaşılamıyor.</p></div>}
      <p className="muted small" style={{ margin: 0 }}>Hepsi birlikte yazılır; Sayımlar › Birleştir ekranındaki "Yapılan düzeltmeler" listesinden birlikte geri alınır.</p>
    </Modal>
  );
}

export function SayimDetay({ id, yenileListe }) {
  const { toast } = useApp();
  const [dahil, setDahil] = useState(false);
  const [gorunum, setGorunum] = useState('urun');
  const { veri: o, hata, yukleniyor, yukle } = useVeri(`/sayim/${id}${dahil ? '?dahil=1' : ''}`, [dahil]);
  const [onay, setOnay] = useState(false);
  const [excel, setExcel] = useState(false);
  const [sor, onayPenceresi] = useOnay();
  const [suzgec, setSuzgec] = useState('fark');
  const sadeceFark = suzgec === 'fark';
  const sadeceKontrol = suzgec === 'kontrol';
  const sadeceBekleyen = suzgec === 'bekleyen';
  const sadeceEksik = suzgec === 'eksik';
  // Yeniden say: işaretlenen ürünler (ürün kimlikleri) yeni bir sayım olarak terminale verilir.
  const [sec, setSec] = useState(() => new Set());
  const [yeniden, setYeniden] = useState(false);
  const [toplu, setToplu] = useState(false);
  // Satırdaki "İşlem" düğmesi: kabul / stoğu düzelt / sayıma gönder. `tekYeniden`: tek ürünü yeniden say (sayfadan ayrılmadan).
  const [kararU, setKararU] = useState(null);
  const [tekYeniden, setTekYeniden] = useState(null);

  const durumDegis = async (ne, soru) => {
    if (soru && !(await sor(...soru))) return;
    try {
      await api(`/sayim/${id}/${ne}`, { method: 'POST', body: {} });
      toast('Kaydedildi');
      yukle();
      yenileListe?.();
    } catch (e) {
      toast(e.message, true);
    }
  };

  const urunler = useMemo(() => (o ? o.urunler.filter((u) => (!sadeceFark || Math.abs(u.fark) > 1e-9 || u.sayilmayanRaflar.length > 0) && (!sadeceEksik || u.sayilmayanRaflar.length > 0) && (!sadeceKontrol || u.kontrol) && (!sadeceBekleyen || kararBekliyor(u))) : []), [o, sadeceFark, sadeceKontrol, sadeceBekleyen, sadeceEksik]);
  const kararSayisi = useMemo(() => (o ? o.urunler.filter(kararBekliyor).length : 0), [o]);
  const kararVar = sadeceBekleyen || (Boolean(o) && o.urunler.some((u) => u.karar || u.yenidenSayim));
  const satirlar = useMemo(() => (o ? o.satirlar.filter((l) => !sadeceFark || Math.abs(l.fark) > 1e-9) : []), [o, sadeceFark]);
  const secUrunler = useMemo(() => (o ? o.urunler.filter((u) => sec.has(u.productId)) : []), [o, sec]);
  const hepsiSecili = urunler.length > 0 && urunler.every((u) => sec.has(u.productId));
  const secCevir = (pid) => setSec((s) => { const n = new Set(s); n.has(pid) ? n.delete(pid) : n.add(pid); return n; });
  const hepsiniCevir = () => setSec((s) => { const n = new Set(s); urunler.forEach((u) => (hepsiSecili ? n.delete(u.productId) : n.add(u.productId))); return n; });

  return (
    <Durum yukleniyor={yukleniyor && !o} hata={hata}>
      {o && (() => {
        const s = o.oturum;
        const docs = s.vega_docs?.docs || [];
        const rafsiz = s.kind === 'RAFSIZ';
        const yenidenSayilabilir = s.status !== 'CANCELLED';
        // Satır düğmesi (kabul / Vega düzelt / sayıma gönder) yalnız sayım sürerken ya da onay beklerken.
        const islemAcik = ['OPEN', 'CLOSED'].includes(s.status);
        const duzeltilecek = secUrunler.filter(topluDuzeltilir).length;
        return (
          <>
            <SayfaBaslik baslik={s.title} alt={<>{s.no} · {s.depoAd} · {s.kind === 'GENEL' ? 'Genel sayım' : rafsiz ? (s.urunSayisi ? `Rafsız · ${s.urunSayisi} ürün` : 'Rafsız') : s.urunSayisi ? `Ürün bazlı · ${s.urunSayisi} ürün` : 'Raflı'}{s.kaynaklar?.length > 1 ? <> · {s.kaynaklar.map((k, i) => <React.Fragment key={k.id}>{i > 0 && ', '}<a href={`#/sayim/${k.id}`}>{k.no || 'sayım'}</a></React.Fragment>)} için yeniden sayım</> : s.kaynak && <> · <a href={`#/sayim/${s.kaynak}`}>{s.kaynakNo || 'sayım'}'den yeniden sayım</a></>}{s.scope && !s.urunSayisi ? ` (${s.scope.split(',').join(', ')})` : ''}{s.blind ? ' · kör' : ''} · {rafsiz ? `${o.toplam.terminal} terminal saydı · ${o.toplam.urun - o.toplam.sayilmadi} ürün okutuldu` : `${o.raflar.length} raf sayıldı${o.kapsam ? ` / ${o.kapsam.raf}` : ''}`}</>} geri={['/sayimlar', 'Sayımlar']}>
              <Rozet tur={SAYIM_DURUM[s.status][1]}>{SAYIM_DURUM[s.status][0]}</Rozet>
              <Btn icon="export" onClick={() => indir(`/sayim/${id}/csv?tur=${gorunum === 'raf' ? 'raf' : 'urun'}${dahil ? '&dahil=1' : ''}`, `${s.no}.csv`).catch((e) => toast(e.message, true))}>CSV</Btn>
              <Btn icon="export" kisayol="X" disabled={!o.urunler.length} onClick={() => setExcel(true)}>Excel</Btn>
              {s.status === 'OPEN' && <Btn icon="lock" onClick={() => durumDegis('kapat', ['Sayım kapatılsın mı?', `${o.gondermeyen?.length ? `Henüz göndermeyen var: ${gondermeyenMetni(o.gondermeyen)}. Kapatsanız da saydıkları terminalde durur ve gönderebilirler. ` : ''}Terminallerde görünmez olur; onay için hazır hale gelir. Gerekirse yeniden açılabilir.`, { tamam: 'Kapat' }])}>Sayımı kapat</Btn>}
              {s.status === 'CLOSED' && <Btn icon="refresh" onClick={() => durumDegis('ac')}>Yeniden aç</Btn>}
              {['OPEN', 'CLOSED'].includes(s.status) && <Btn kind="danger" icon="x" onClick={() => durumDegis('iptal', ['Sayım iptal edilsin mi?', (o.gondermeyen?.length ? `Henüz göndermeyen var: ${gondermeyenMetni(o.gondermeyen)}. İptal ederseniz saydıkları terminalden silinir. ` : '') + iptalFisMetni(o.urunler) + 'Raf miktarları sayım gönderilirken güncellendi; iptal bunları geri almaz, yalnız sayımı kapatır ve Vega\'ya yazılmasını engeller.', { tamam: 'İptal et', tehlike: true }])}>İptal</Btn>}
              {['OPEN', 'CLOSED'].includes(s.status) && <Btn kind="primary" icon="check" kisayol="Ctrl Enter" disabled={!o.satirlar.length} title={o.satirlar.length ? '' : rafsiz ? 'Onaylamak için en az bir terminalden sayım gönderilmeli' : 'Onaylamak için terminalden en az bir raf sayılıp gönderilmeli'} onClick={() => setOnay(true)}>Onayla</Btn>}
              {s.status === 'APPROVED' && <Btn icon="undo" onClick={() => durumDegis('geri-al', ['Onay geri alınsın mı?', docs.length ? `Vega'daki ${docs.map((d) => d.belgeNo).join(', ')} fişleri silinir ve sayım "onay bekliyor"a döner.` : 'Sayım "onay bekliyor" durumuna döner.', { tamam: 'Geri al', tehlike: docs.length > 0 }])}>Onayı geri al</Btn>}
            </SayfaBaslik>

            <div className="uyari-yan">
            {o.gondermeyen?.length > 0 && <div className="notice warn" style={{ marginBottom: 14 }}><Icon name="warning" /><p>Sayıma başlamış, henüz göndermemiş: <b>{gondermeyenMetni(o.gondermeyen)}</b>. Terminal çevrimdışı olabilir; sayılan terminalde durur, gönderilince buraya düşer.</p></div>}
            {s.note && <div className="notice info" style={{ marginBottom: 14 }}><Icon name="info" /><p>Not: {s.note}</p></div>}
            {s.personel?.length > 0 && ['OPEN', 'CLOSED'].includes(s.status) && <div className="notice info" style={{ marginBottom: 14 }}><Icon name="info" /><p>Yalnız şu kişilere verildi: <b>{personelMetni(s.personel)}</b>.{s.status === 'OPEN' && ' Hepsi terminalden bitirince sayım kendiliğinden kapanır ve onay bekler.'}</p></div>}
            {s.status === 'OPEN' && rafsiz && <div className="notice info" style={{ marginBottom: 14 }}><Icon name="info" /><p>Sayım sürüyor. Terminaller raf okutmadan ürün sayıp gönderir; aynı ürünün terminallerdeki sayıları toplanır. Bir terminal yeniden gönderirse yalnız kendi önceki sayısının yerine geçer. Raf miktarları değişmez.{!o.satirlar.length && <> <b>Henüz gönderim olmadığı için Onayla kapalı.</b></>}</p></div>}
            {s.status === 'OPEN' && !rafsiz && <div className="notice info" style={{ marginBottom: 14 }}><Icon name="info" /><p>Sayım sürüyor. Terminaller raf raf sayıp gönderdikçe aşağıdaki liste dolar. Aynı raf tekrar sayılırsa en son sayılan geçerlidir.{!o.satirlar.length && <> <b>Henüz hiçbir raf sayılıp gönderilmediği için Onayla kapalı</b>; terminalden en az bir raf gönderilince açılır.</>}</p></div>}
            {docs.length > 0 && (
              <div className="notice ok" style={{ marginBottom: 14 }}>
                <Icon name="check" />
                <p>Vega'ya yazıldı ({tarihSaat(s.vega_written_at)}): {docs.map((d) => `${d.belgeNo} (${d.giris ? 'giriş' : 'çıkış'}, ${d.kalem} kalem)`).join(' · ')}</p>
              </div>
            )}

            {o.toplam.canli && s.status !== 'APPROVED' && (
              <div className="notice info" style={{ marginBottom: 14 }}>
                <Icon name="info" />
                <p>Canlı sayım: sayarken rafa kaldırılan ya da raftan alınan mal sayılana eklendi (silinmedi). Vega farkı ürün sayıldığı anda sabitlenir; onay ile sayım arasındaki satış fişe karışmaz.{o.toplam.donmayi > 0 && <> {o.toplam.donmayi} ürünün farkı sonraki Vega okumasında sabitlenecek.</>}</p>
              </div>
            )}
            </div>
            <EksikRafUyarisi liste={o.urunler.filter((u) => u.sayilmayanRaflar.length)} goster={() => { setGorunum('urun'); setSuzgec('eksik'); }} />
            {o.urunDurum && <UrunDurumKarti d={o.urunDurum} acik={s.status === 'OPEN'} yenidenSay={yenidenSayilabilir && setTekYeniden} />}
            {o.kapsam && !o.urunDurum && <KapsamKarti k={o.kapsam} />}

            <div className="card">
              <div className="toolbar">
                <Secim
                  deger={suzgec}
                  degis={setSuzgec}
                  secenekler={[...(o.toplam.eksikRaf > 0 ? [['eksik', `Rafı sayılmayanlar · ${o.toplam.eksikRaf}`]] : []), ['fark', `Yalnız fark olanlar${o.toplam.vegaFarkli ? ` · ${o.toplam.vegaFarkli}` : ''}`], ...(gorunum === 'urun' && kararVar ? [['bekleyen', `Karar bekleyenler · ${kararSayisi}`]] : []), ...(gorunum === 'urun' && o.toplam.kontrol > 0 ? [['kontrol', `Elle bakılacaklar · ${o.toplam.kontrol}`]] : []), ['hepsi', 'Hepsi']]}
                />
                <Secim deger={gorunum} degis={setGorunum} secenekler={[['urun', 'Ürün bazında'], ['raf', rafsiz ? 'Terminal bazında' : 'Raf bazında']]} />
                {gorunum === 'urun' && s.status !== 'APPROVED' && (
                  <label className="check" title={rafsiz ? 'Hiç okutulmayan ama Vega\'da stoğu olan ürünler de listeye girer ve 0 sayılır' : 'Genel sayımda: hiç okutulmayan ama Vega\'da stoğu olan ürünler de listeye girer (fark = raflardaki kayıt + bekleyen − Vega)'}>
                    <input type="checkbox" checked={dahil} onChange={(e) => setDahil(e.target.checked)} /><span>Sayılmayan stoklu ürünleri ekle{rafsiz ? ' (0 sayılır)' : ''}</span>
                  </label>
                )}
                {gorunum === 'urun' && yenidenSayilabilir && o.urunler.length > 0 && (
                  <>
                    <div className="grow" />
                    {secUrunler.length > 0 ? (
                      <>
                        <span className="small"><b>{secUrunler.length} ürün seçili</b></span>
                        <Btn size="sm" onClick={() => setSec(new Set())}>Seçimi kaldır</Btn>
                        <Btn size="sm" icon="refresh" onClick={() => setYeniden(true)} title="Seçilen ürünleri yeni bir sayım olarak terminale ver">Yeniden say</Btn>
                        {islemAcik && <Btn size="sm" kind="primary" icon="database" disabled={!duzeltilecek} onClick={() => setToplu(true)} title={duzeltilecek ? "Seçilen ürünlerin Vega stokunu tek fişle sayıma çek" : 'Seçilen ürünlerde düzeltilecek fark yok'}>Seçilenlerin stoğunu düzelt{duzeltilecek && duzeltilecek < secUrunler.length ? ` · ${duzeltilecek}` : ''}</Btn>}
                      </>
                    ) : <span className="muted small">{islemAcik ? 'Yeniden saydırmak ya da stoğu düzeltmek' : 'Yeniden saydırmak'} için ürünleri işaretleyin</span>}
                  </>
                )}
              </div>
              {gorunum === 'urun' ? (
                urunler.length === 0 ? <div className="empty">{o.urunler.length ? 'Bu süzgece uyan ürün yok.' : 'Henüz sayım gelmedi.'}</div> : rafsiz ? (
                  <div className="tbl-wrap tbl-scroll sayim-tablo">
                    <table className="tbl">
                      <thead><tr>{yenidenSayilabilir && <th style={{ width: 34 }}><input type="checkbox" checked={hepsiSecili} onChange={hepsiniCevir} title="Görünen ürünlerin hepsini işaretle" /></th>}<th>Ürün</th><th>Sayan terminaller</th><th className="num">Sayılan</th><th className="num">Vega</th><th className="num">Fark</th><th>Not</th>{islemAcik && <th style={{ width: 1 }}>İşlem</th>}</tr></thead>
                      <tbody>
                        {urunler.map((u) => (
                          <tr key={u.productId} className={`click${u.sayilmayanRaflar.length ? ' eksik' : ''}`} onClick={() => (window.location.hash = `/urun/${u.productId}`)}>
                            {yenidenSayilabilir && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sec.has(u.productId)} onChange={() => secCevir(u.productId)} /></td>}
                            <td><div className="name">{u.name}</div><div className="code">{u.code}</div></td>
                            <td className="mono small">{u.sayilmadi ? <Rozet tur="b-mute">sayılmadı</Rozet> : u.raflar.join(', ')}</td>
                            <td className="num">{miktar(u.sayilan)}</td>
                            <td className="num">{miktar(u.vegaStock)}</td>
                            <FarkHucresi u={u} />
                            <td><KararRozet u={u} /><YenidenRozet u={u} /><CanliNot u={u} rafsiz /></td>
                            {islemAcik && <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}><Btn size="sm" icon="edit" onClick={() => setKararU(u)} title="Sayımı kabul et · Stoğu düzelt · Sayıma gönder">İşlem</Btn></td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="tbl-wrap tbl-scroll sayim-tablo">
                    <table className="tbl">
                      <thead><tr>{yenidenSayilabilir && <th style={{ width: 34 }}><input type="checkbox" checked={hepsiSecili} onChange={hepsiniCevir} title="Görünen ürünlerin hepsini işaretle" /></th>}<th>Ürün</th><th>Sayılan raflar</th><th className="num">Sayılan</th><th className="num">Vega</th><th className="num">Fark</th><th className="num">Rafa kaldırılacak</th><th>Not</th>{islemAcik && <th style={{ width: 1 }}>İşlem</th>}</tr></thead>
                      <tbody>
                        {urunler.map((u) => (
                          <tr key={u.productId} className={`click${u.sayilmayanRaflar.length ? ' eksik' : ''}`} onClick={() => (window.location.hash = `/urun/${u.productId}`)}>
                            {yenidenSayilabilir && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sec.has(u.productId)} onChange={() => secCevir(u.productId)} /></td>}
                            <td><div className="name">{u.name}</div><div className="code">{u.code}</div></td>
                            <td className="mono small">{u.sayilmadi ? <Rozet tur="b-mute">sayılmadı</Rozet> : u.raflar.join(', ')}{u.sayilmayanRaflar.map((r) => <div key={r.shelf}><Rozet tur="b-err">{r.sayim ? `${r.shelf}: ${miktar(r.qty)} (${r.sayim} sayımında)` : `${r.shelf} sayılmadı${r.qty > 0 ? ` (sistemde ${miktar(r.qty)})` : ''}`}</Rozet></div>)}</td>
                            <td className="num">{u.sayilmadi ? '—' : miktar(u.sayilan)}</td>
                            <td className="num">{miktar(u.vegaStock)}</td>
                            <FarkHucresi u={u} />
                            <td className="num">{u.rafaKaldirilacak ? miktar(u.rafaKaldirilacak) : ''}{u.bekleyen - u.bekleyenSayilan > 1e-9 && <div className="small muted" title="Rafa kaldırılmayı bekliyor görünen ama Vega stokunda karşılığı olmayan miktar: Rafa Kaldır'dan geçmeden rafa konmuş ya da satılmış olabilir.">{miktar(u.bekleyen - u.bekleyenSayilan)} eski kayıt</div>}</td>
                            <td className="not-sutun"><KararRozet u={u} /><YenidenRozet u={u} /><CanliNot u={u} /></td>
                            {islemAcik && <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}><Btn size="sm" icon="edit" onClick={() => setKararU(u)} title="Sayımı kabul et · Stoğu düzelt · Sayıma gönder">İşlem</Btn></td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : satirlar.length === 0 ? <div className="empty">{o.satirlar.length ? 'Bu süzgece uyan satır yok.' : 'Henüz sayım gelmedi.'}</div> : rafsiz ? (
                <div className="tbl-wrap tbl-scroll sayim-tablo">
                  <table className="tbl">
                    <thead><tr><th>Terminal</th><th>Ürün</th><th className="num">Sayılan</th><th>Sayan</th><th>Gönderim</th></tr></thead>
                    <tbody>
                      {satirlar.map((l) => (
                        <tr key={l.shelf + l.product_id}>
                          <td className="mono">{l.terminal}</td>
                          <td><div className="name">{l.urunAd}</div><div className="code">{l.urunKod}</div></td>
                          <td className="num">{miktar(l.counted)}</td>
                          <td className="muted">{l.user}</td>
                          <td className="muted">{tarihSaat(l.submitted_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="tbl-wrap tbl-scroll sayim-tablo">
                  <table className="tbl">
                    <thead><tr><th>Raf</th><th>Ürün</th><th className="num">Önceki</th><th className="num">Sayılan</th><th className="num">Fark</th><th>Sayan</th><th>Zaman</th></tr></thead>
                    <tbody>
                      {satirlar.map((l) => (
                        <tr key={l.shelf + l.product_id}>
                          <td className="mono"><a href={`#/raf/${o.oturum.depo}/${encodeURIComponent(l.shelf)}`}>{l.shelf}</a></td>
                          <td><div className="name">{l.urunAd}</div><div className="code">{l.urunKod}</div></td>
                          <td className="num">
                            {miktar(l.sistemAnda ?? l.server_before)}
                            {Math.abs(l.hareket_sonra || 0) > 0.0001 && <div className="small muted" title="Ürün sayıldıktan sonra bu rafa kaldırılan ya da raftan alınan miktar; sayılana eklendi, raf stokunda duruyor">sayıldıktan sonra {isaret(l.hareket_sonra)}</div>}
                            {Math.abs(l.catisma) > 0.0001 && <div className="small" style={{ color: 'var(--warn)' }} title="Sayım gönderilirken sunucudaki miktar terminalin gördüğünden farklıydı: sayarken başka bir terminal bu rafa kaldırma/alma yapmış olabilir. Sayım mutlak yazar; o hareketi kontrol edin.">terminal {miktar(l.terminal_system)} görüyordu · {miktar(l.catisma, true)}</div>}
                          </td>
                          <td className="num">{miktar(l.counted)}</td>
                          <td className={`num ${l.fark > 0 ? 'pos' : l.fark < 0 ? 'neg' : 'muted'}`}>{miktar(l.fark, true)}</td>
                          <td className="muted">{l.user} · {l.device}</td>
                          <td className="muted">{tarihSaat(l.submitted_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {yeniden && <YenidenSayPenceresi ozet={o} urunler={secUrunler} kapat={() => setYeniden(false)} tamam={(yid) => { setYeniden(false); setSec(new Set()); yenileListe?.(); window.location.hash = `/sayim/${yid}`; }} />}
            {toplu && <TopluDuzeltPenceresi ozet={o} urunler={secUrunler} dahil={dahil} kapat={(yenile) => { setToplu(false); if (yenile) yukle(); }} tamam={() => { setToplu(false); setSec(new Set()); yukle(); yenileListe?.(); }} />}
            {tekYeniden && <YenidenSayPenceresi ozet={o} urunler={tekYeniden} kapat={() => setTekYeniden(null)} tamam={() => { setTekYeniden(null); yukle(); yenileListe?.(); }} />}
            {kararU && <UrunKararPenceresi ozet={o} u={o.urunler.find((x) => x.productId === kararU.productId) || kararU} dahil={dahil} kapat={() => setKararU(null)} tamam={() => { setKararU(null); yukle(); yenileListe?.(); }} yenidenAc={() => { setTekYeniden([kararU]); setKararU(null); }} />}
            {excel && <ExcelPenceresi ozet={o} dahil={dahil} kapat={() => setExcel(false)} />}
            {onay && <OnayPenceresi ozet={o} dahil={dahil} kapat={() => setOnay(false)} tamam={() => { setOnay(false); yukle(); }} />}
            {onayPenceresi}
          </>
        );
      })()}
    </Durum>
  );
}

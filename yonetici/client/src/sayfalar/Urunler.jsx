import React, { useEffect, useState } from 'react';
import { Alan, api, Ara, Btn, Durum, GomuluCtx, HAREKET, Icon, indir, miktar, Modal, Rozet, SayfaBaslik, Secim, tarihSaat, useApp, useDepo, useGecikmeli, useOnay, useVeri } from '../lib.jsx';
import EtiketPenceresi from './Etiket.jsx';
import { PersonelSecici } from '../personel.jsx';

const FILTRE = [
  ['hepsi', 'Stoklu / rafta'],
  ['sayilmamis', 'Sayılmamış ürünler'],
  ['sayilmamis-rafsiz', 'Sayılmamış, rafta yok'],
  ['sayilmis', 'Sayılmış ürünler'],
  ['rafta', 'Rafta'],
  ['yerlesmemis', 'Yerleşmemiş'],
  ['bekleyen', 'Rafa kaldırılacak'],
  ['fazla', 'Raf fazlası'],
  ['adressiz', 'Raf adresi yok'],
];

const kisaTarih = (ts) => new Date(ts).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: '2-digit' });

function SayimRozeti({ s }) {
  if (!s) return <Rozet tur="b-warn">Sayılmadı</Rozet>;
  if (s.durum === 'eksik') return <Rozet tur="b-warn">Eksik sayıldı{s.raflar.length ? ` · kalan raf ${s.raflar.slice(0, 3).join(', ')}` : ''}</Rozet>;
  return <Rozet tur="b-ok">✓ Sayıldı {kisaTarih(s.tarih)}</Rozet>;
}

const ZIMMET = { VEGA: ['Vega kartı', 'b-info'], IMPORT: ['Excel', 'b-mute'], ADMIN: ['Elle', 'b-mute'], TERMINAL: ['Terminal', 'b-info'] };

/** Bir iş emrine en çok bu kadar ürün girer (sunucudaki SAYIM_URUN_SINIR). */
const EMIR_SINIR = 20000;

/**
 * Ürünler: solda arama sonucu liste (terminalde mi rozetiyle), sağda seçilen ürünün ayrıntısı. Seçim adreste durur
 * (#/urun/<kart no>); ↑ ↓ ile listede gezilir. Terminale gitmeyen ürünün sağ bölmesinde hangi koşulun tutmadığı yazar.
 */
export default function Urunler({ secili = '' }) {
  const [q, setQ] = useState('');
  const [filtre, setFiltre] = useState('hepsi');
  const [aktif, setAktif] = useState(true);
  const [emir, setEmir] = useState(null);
  const ara = useGecikmeli(q);
  const { qs, depo, setDepo, depolar, cok, ad } = useDepo();
  const sorgu = `filtre=${filtre}&q=${encodeURIComponent(ara)}${aktif ? '&aktif=1' : ''}${qs}`;
  const yol = `/urunler?${sorgu}`;
  const { veri, hata, yukleniyor, yukle } = useVeri(yol, [yol], { enAz: 20000 });
  const { toast } = useApp();
  // Kimlik → ürün: süzgeç ya da arama değişince ekrandan çıkan işaretli ürün de iş emrine girer.
  const [isaretli, setIsaretli] = useState(() => new Map());
  const [etiket, setEtiket] = useState(false);
  const isaretle = (u) => setIsaretli((s) => {
    const n = new Map(s);
    if (n.has(u.id)) n.delete(u.id);
    else n.set(u.id, u);
    return n;
  });
  // Raf ve sayım bilgisi depoya göredir; depo değişince işaretler kalkar.
  useEffect(() => setIsaretli(new Map()), [depo]);
  const [tani, setTani] = useState(false);
  const gorunen = veri?.liste || [];
  const aktifId = secili || (gorunen[0] ? String(gorunen[0].id) : '');
  // İş emri: işaretli ürün varsa onların hepsi, yoksa süzgece uyanların sayılmamışları. Zaten iş emrinde olan ikinci kez verilmez.
  // Sayım tek depoya açılır.
  const emirDepo = depo || (!cok && depolar[0] ? String(depolar[0].ind) : '');
  const sayilmamis = (l) => l.filter((u) => u.sayim?.durum !== 'sayildi' && !u.isEmri);
  const hedef = isaretli.size ? [...isaretli.values()].filter((u) => !u.isEmri) : sayilmamis(gorunen);
  // Ekran ilk 300 ürünü gösterir; iş emri süzgece uyanların hepsinden kurulur.
  const devami = !isaretli.size && veri && veri.toplam > veri.liste.length;
  const [hazirlaniyor, setHazirlaniyor] = useState(false);
  // "Tümünü seç" süzgece uyan bütün ürünleri işaretler, yalnız ekrandaki ilk 300'ü değil.
  const hepsiSecili = Boolean(veri?.toplam) && isaretli.size >= veri.toplam && gorunen.every((u) => isaretli.has(u.id));
  const [seciliyor, setSeciliyor] = useState(false);
  const tumunuSec = async () => {
    if (hepsiSecili) return setIsaretli(new Map());
    setSeciliyor(true);
    try {
      const l = veri.toplam > veri.liste.length ? (await api(`${yol}&limit=${EMIR_SINIR}`)).liste : gorunen;
      setIsaretli((s) => new Map([...s, ...l.map((u) => [u.id, u])]));
    } catch (e) {
      toast(e.message, true);
    } finally {
      setSeciliyor(false);
    }
  };
  const emirAc = async () => {
    if (!devami) return setEmir({ urunler: hedef, depo: emirDepo, secili: isaretli.size > 0, emirde: isaretli.size - (isaretli.size ? hedef.length : 0) });
    setHazirlaniyor(true);
    try {
      const v = await api(`${yol}&limit=${EMIR_SINIR}`);
      const l = sayilmamis(v.liste);
      if (!l.length) toast('Bu süzgeçte sayılmamış ürün yok', true);
      else setEmir({ urunler: l, depo: emirDepo, secili: false, emirde: 0, kesik: v.toplam > v.liste.length });
    } catch (e) {
      toast(e.message, true);
    } finally {
      setHazirlaniyor(false);
    }
  };
  return (
    <>
      <SayfaBaslik baslik="Ürünler" alt={`Ad, kod ya da barkod${depo ? ` · ${ad(depo)} deposu` : ''}`}>
        <Btn icon="search" kisayol="T" onClick={() => setTani(true)}>Neden terminalde yok?</Btn>
        <Btn icon="barcode" kisayol="E" disabled={!isaretli.size} onClick={() => setEtiket(true)}>Etiket bas{isaretli.size ? ` (${isaretli.size})` : ''}</Btn>
        <Btn icon="export" kisayol="X" onClick={() => indir(`/urunler.csv?${sorgu}`, 'urunler.csv').catch((e) => toast(e.message, true))}>Excel</Btn>
      </SayfaBaslik>
      <Ara buyuk deger={q} degis={setQ} yer="Kod, ad ya da barkod yazın" otomatik />
      <div className="card ek-bar">
        <label className="check"><input type="checkbox" checked={aktif} onChange={(e) => setAktif(e.target.checked)} /><b>Yalnız aktif ürünler</b></label>
        {cok && (
          <label className="row" style={{ gap: 8 }}>
            <b>Depo</b>
            <select className="inp" value={depo} onChange={(e) => setDepo(e.target.value)} style={{ width: 'auto' }}>
              <option value="">Tüm depolar</option>
              {depolar.map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
            </select>
          </label>
        )}
        {veri?.sayac && (
          <span className="row" style={{ gap: 6 }}>
            <Rozet tur="b-warn">Sayılmamış {miktar(veri.sayac.sayilmamis)}</Rozet>
            <Rozet tur="b-ok">Sayılmış {miktar(veri.sayac.sayilmis)}</Rozet>
          </span>
        )}
        <div className="grow" />
        {!emirDepo && <span className="muted small">İş emri için depo seçin</span>}
        <Btn kind="primary" icon="count" busy={hazirlaniyor} disabled={!emirDepo || !(hedef.length || devami)} onClick={emirAc}>
          {isaretli.size ? 'Seçilenlere' : 'Sayılmamışlara'} sayım iş emri ver{devami ? (filtre.startsWith('sayilmamis') ? ` (${miktar(veri.toplam)})` : '') : hedef.length ? ` (${miktar(hedef.length)})` : ''}
        </Btn>
      </div>
      <div className="bolme" style={{ marginTop: 14 }}>
        <div className="card bolme-liste">
          <div className="toolbar">
            <select className="inp" value={filtre} onChange={(e) => setFiltre(e.target.value)} aria-label="Süzgeç" style={{ width: 'auto' }}>
              {FILTRE.map(([k, a]) => <option key={k} value={k}>{a}</option>)}
            </select>
            <div className="grow" />
            {veri && <span className="muted small">{miktar(veri.toplam)} ürün{veri.toplam > veri.liste.length ? ` (ilk ${veri.liste.length})` : ''}</span>}
          </div>
          {veri?.toplam > 0 && (
            <div className="row" style={{ padding: '8px 16px', borderBottom: '1px solid var(--line-soft)' }}>
              <label className="check"><input type="checkbox" checked={hepsiSecili} disabled={seciliyor} onChange={tumunuSec} /><b>{seciliyor ? 'Seçiliyor…' : `Tümünü seç (${miktar(veri.toplam)})`}</b></label>
              <div className="grow" />
              {isaretli.size > 0 && <span className="muted small">{miktar(isaretli.size)} seçili</span>}
              {isaretli.size > 0 && <Btn size="sm" onClick={() => setIsaretli(new Map())}>Temizle</Btn>}
            </div>
          )}
          <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={veri && veri.liste.length === 0 && 'Eşleşen ürün yok.'}>
            <div className="bolme-kaydir">
              {gorunen.map((u) => (
                <a key={u.id} href={`#/urun/${encodeURIComponent(u.id)}`} className={`liste-oge ${u.sayim?.durum === 'sayildi' ? 'sayildi' : ''} ${String(u.id) === aktifId ? 'on' : ''}`}>
                  <div className="u">
                    <span className="row" style={{ gap: 8, minWidth: 0 }}>
                      <input type="checkbox" checked={isaretli.has(u.id)} onClick={(e) => e.stopPropagation()} onChange={() => isaretle(u)} aria-label="Etiket ya da sayım için seç" />
                      <b className="kirp">{u.name}</b>
                    </span>
                    {u.terminalde ? <span className="durum-nokta ok">Terminalde</span> : <span className="durum-nokta yok">Terminalde yok</span>}
                  </div>
                  <div className="alt">
                    <span className="mono">{u.code}</span>
                    {` · Vega ${miktar(u.vegaStock)} · rafta ${miktar(u.raf)}`}
                    {u.bekleyen ? ` · bekleyen ${miktar(u.bekleyen)}` : ''}
                    {u.fark ? <span className={u.fark > 0 ? 'neg' : 'pos'}>{` · yerleşmemiş ${miktar(u.fark, true)}`}</span> : null}
                  </div>
                  <div className="rozet row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {u.pasif && <Rozet tur="b-err">Pasif</Rozet>}
                    <SayimRozeti s={u.sayim} />
                    {u.isEmri && <Rozet tur="b-info">İş emrinde</Rozet>}
                  </div>
                </a>
              ))}
            </div>
          </Durum>
          <div className="muted small" style={{ padding: '10px 16px 12px', borderTop: '1px solid var(--line-soft)' }}>
            Yerleşmemiş = Vega stoku − raflardaki − rafa kaldırılmayı bekleyen. Artı: rafı belli olmayan mal; eksi: raflarda Vega'dan fazla görünen mal.
          </div>
        </div>
        <div className="card panel">
          {aktifId ? (
            <GomuluCtx.Provider value="panel">
              <UrunDetay key={aktifId} id={aktifId} />
            </GomuluCtx.Provider>
          ) : (
            <div className="bos-panel">Ürün arayın; soldan seçtiğiniz ürünün rafları, hareketleri ve terminal durumu burada görünür.</div>
          )}
        </div>
      </div>
      {etiket && <EtiketPenceresi tur="urun" urunler={[...isaretli.keys()]} kapat={() => setEtiket(false)} />}
      {tani && <StokTani kapat={() => setTani(false)} />}
      {emir && (
        <SayimEmriPenceresi
          urunler={emir.urunler}
          depo={emir.depo}
          depoAd={ad(emir.depo)}
          secili={emir.secili}
          emirde={emir.emirde}
          kesik={emir.kesik}
          kapat={() => setEmir(null)}
          tamam={() => { setEmir(null); setIsaretli(new Map()); yukle(); }}
        />
      )}
    </>
  );
}

/** Seçilen (ya da sayılmamış) ürünleri deponun terminallerine sayım iş emri olarak verir. `emirde`: zaten iş emrinde olan işaretli ürün sayısı. */
function SayimEmriPenceresi({ urunler, depo, depoAd, secili, emirde, kesik, kapat, tamam }) {
  const { toast } = useApp();
  const rafli = urunler.filter((u) => u.rafSayisi > 0).length;
  const [rafsiz, setRafsiz] = useState(rafli === 0);
  const [baslik, setBaslik] = useState(`${depoAd} ${secili ? 'ürün sayımı' : 'sayılmamış ürünler'}`);
  const [kor, setKor] = useState(true);
  const [personel, setPersonel] = useState([]);
  const [mesgul, setMesgul] = useState(false);
  const ver = async () => {
    setMesgul(true);
    try {
      const r = await api('/sayim-emri', { method: 'POST', body: { depo, urunler: urunler.map((u) => u.id), rafsiz, title: baslik, blind: kor, personel } });
      toast(`${r.no} terminale verildi: ${r.urun} ürün${r.rafsiz ? `; rafı olmayan ${r.rafsiz.urun} ürün ${r.rafsiz.no} rafsız sayımında` : ''}`);
      tamam();
    } catch (e) {
      toast(e.message, true);
      setMesgul(false);
    }
  };
  return (
    <Modal baslik={`Sayım iş emri · ${depoAd}`} kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" busy={mesgul} onClick={ver}>Terminale ver ({urunler.length})</Btn></>}>
      <div className="notice info">
        <Icon name="info" />
        <p><b>{urunler.length} {secili ? '' : 'sayılmamış '}ürün</b> yalnız <b>{depoAd}</b> deposuna verilir.{emirde > 0 ? ` İşaretlediğiniz ${emirde} ürün zaten iş emrinde, ikinci kez verilmez.` : ''}{kesik ? ` Bir iş emrine en çok ${miktar(EMIR_SINIR)} ürün girer; kalanı sonraki iş emrine girer.` : ''}</p>
      </div>
      <div style={{ maxHeight: 160, overflowY: 'auto' }}>
        {urunler.slice(0, 300).map((u) => <div key={u.id} style={{ padding: '3px 0' }}><span className="mono small">{u.code}</span> {u.name}{u.rafSayisi ? '' : <span className="muted small"> · rafı yok</span>}</div>)}
        {urunler.length > 300 && <div className="muted small">+{urunler.length - 300} ürün daha</div>}
      </div>
      <Alan etiket="Sayım türü">
        <select className="inp" value={rafsiz ? 'rafsiz' : 'rafli'} onChange={(e) => setRafsiz(e.target.value === 'rafsiz')}>
          <option value="rafli" disabled={!rafli}>Raflı: raf okutularak ({rafli} ürünün rafı var)</option>
          <option value="rafsiz">Rafsız: yalnız ürün okutulur ({urunler.length} ürün)</option>
        </select>
      </Alan>
      {!rafsiz && rafli < urunler.length && <div className="notice info"><Icon name="info" /><p>{urunler.length - rafli} ürünün rafı yok; atlanmaz, aynı anda açılan ayrı bir rafsız sayımla terminale gider.</p></div>}
      <Alan etiket="Başlık"><input className="inp" value={baslik} onChange={(e) => setBaslik(e.target.value)} /></Alan>
      <PersonelSecici depo={depo} secili={personel} degis={setPersonel} />
      <label className="check"><input type="checkbox" checked={kor} onChange={(e) => setKor(e.target.checked)} /><span><b>Kör sayım</b></span></label>
    </Modal>
  );
}

/** Ürün terminalde değilse tutmayan koşul ve ne yapılacağı; terminaldeyse tek satır. */
function TerminalDurumu({ t }) {
  if (!t) return null;
  if (t.terminalde) return <div className="terminal-durum ok"><Icon name="check" size={16} /> Terminalde: okutulur, ana veride gider.</div>;
  return (
    <div className="terminal-durum">
      <div className="small muted" style={{ marginBottom: 8 }}>Neden terminalde yok?</div>
      {t.kontroller.map((k, i) => (
        <div key={i} className={`kontrol ${k.ok ? 'ok' : 'yok'}`}>
          <Icon name={k.ok ? 'check' : 'warning'} size={17} />
          <span>{k.baslik && <b>{k.baslik} </b>}{k.metin}</span>
        </div>
      ))}
      {t.ipucu && <div className="notice info" style={{ marginTop: 10 }}><Icon name="info" /><p>{t.ipucu}</p></div>}
    </div>
  );
}

const TANI_DURUM = { terminalde: ['Terminalde', 'b-ok'], tamam: ['Tamam', 'b-mute'], yok: ['Terminale gitmiyor', 'b-warn'], bilgi: ['Bilgi', 'b-info'] };

/** Vega'da stoku olan ürünün terminalde neden görünmediği: Vega envanteri belge belge, her girişin durumu. */
export function StokTani({ kapat, ilk = '' }) {
  const [q, setQ] = useState(ilk);
  const [d, setD] = useState(null);
  const [hata, setHata] = useState(null);
  const [mesgul, setMesgul] = useState(false);
  const sorgula = async (x = q) => {
    if (!String(x).trim()) return;
    setMesgul(true);
    setHata(null);
    try {
      setD(await api(`/tani/stok?q=${encodeURIComponent(String(x).trim())}`));
    } catch (e) {
      setHata(e.message);
      setD(null);
    } finally {
      setMesgul(false);
    }
  };
  useEffect(() => {
    if (ilk) sorgula(ilk);
  }, []);
  return (
    <Modal baslik="Neden terminalde yok?" genis kapat={kapat} alt={<Btn onClick={kapat}>Kapat</Btn>}>
      <div className="row" style={{ gap: 8 }}>
        <input className="inp mono" style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sorgula()} placeholder="Stok kodu, kart no ya da barkod" autoFocus />
        <Btn kind="primary" icon="search" busy={mesgul} onClick={() => sorgula()}>Sorgula</Btn>
      </div>
      <p className="small muted">Vega'dan canlı okunur, bir şey yazılmaz. Belgeye girmeyen stok terminalde Rafa Kaldır ekranında ürün okutularak kaldırılır.</p>
      {hata && <div className="notice warn"><Icon name="warning" /><p>{hata}</p></div>}
      {d && d.kartlar.length === 0 && <div className="empty">Vega'da "{d.ara}" kodlu, numaralı ya da barkodlu kart yok.</div>}
      {d?.kartlar.map((k) => (
        <div key={k.id} style={{ marginTop: 12 }}>
          <div><b>{k.ad}</b> <span className="mono muted">{k.kod} · kart {k.id}</span></div>
          {k.kartNeden && <div className="notice warn" style={{ marginTop: 6 }}><Icon name="warning" /><p>{k.kartNeden}</p></div>}
          {k.depolar.length === 0 ? (
            <div className="empty">Bu kartın hiçbir depoda Vega stoku ya da raf stoku yok.</div>
          ) : (
            <table className="tbl" style={{ marginTop: 8 }}>
              <thead><tr><th>Depo</th><th className="num">Vega stok</th><th className="num">Raflarda</th><th className="num">Belgede bekleyen</th><th className="num">Belgesiz</th></tr></thead>
              <tbody>
                {k.depolar.map((x) => (
                  <tr key={x.depo}>
                    <td><b>{x.depoAd}</b>{!x.kullaniliyor && <div className="code">kullanılan depolarda değil</div>}</td>
                    <td className="num">{miktar(x.vegaStock)}</td>
                    <td className="num">{miktar(x.raf)}</td>
                    <td className="num">{x.bekleyen ? miktar(x.bekleyen) : ''}</td>
                    <td className={`num ${x.belgesiz > 0 ? 'neg' : x.belgesiz < 0 ? 'pos' : 'muted'}`}>{miktar(x.belgesiz, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {k.girisler.length > 0 && (
            <div className="tbl-scroll" style={{ marginTop: 8, maxHeight: 340 }}>
              <table className="tbl">
                <thead><tr><th>Giriş belgesi</th><th>Depo</th><th className="num">Miktar</th><th>Durum</th></tr></thead>
                <tbody>
                  {k.girisler.map((g) => (
                    <tr key={`${g.depo}-${g.tip}-${g.belgeInd}`}>
                      <td><span className="mono">{g.belgeNo}</span><div className="code">{g.tur} ({g.anahtar}) · {g.tarih}</div></td>
                      <td className="muted">{g.depoAd}</td>
                      <td className="num">{miktar(g.miktar)}</td>
                      <td><Rozet tur={TANI_DURUM[g.durum][1]}>{TANI_DURUM[g.durum][0]}</Rozet><div className="small muted">{g.neden}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {k.cikislar.length > 0 && (
            <div className="small muted" style={{ marginTop: 6 }}>
              Çıkışlar: {k.cikislar.map((c) => `${c.depoAd} · ${c.tur} ${c.adet} belge ${miktar(c.miktar)}`).join('; ')}
            </div>
          )}
        </div>
      ))}
    </Modal>
  );
}

function Duzelt({ urun, konum, kapat, tamam }) {
  const { toast } = useApp();
  const { depolar, cok, depo: secili, varsayilan } = useDepo();
  const [depo, setDepo] = useState(String(konum?.depo ?? (secili || varsayilan || depolar[0]?.ind || '')));
  const [raf, setRaf] = useState(konum?.shelf || '');
  const [qty, setQty] = useState(konum ? String(konum.qty) : '');
  const [not, setNot] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const kaydet = async () => {
    setMesgul(true);
    try {
      await api('/konum', { method: 'POST', body: { productId: urun.id, shelf: raf, qty: Number(String(qty).replace(',', '.')), not, depo } });
      toast('Raf miktarı kaydedildi');
      tamam();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Modal baslik="Raf miktarını düzelt" kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" busy={mesgul} onClick={kaydet}>Kaydet</Btn></>}>
      <div><b>{urun.name}</b> <span className="mono muted">{urun.code}</span></div>
      {cok && (
        <Alan etiket="Depo">
          <select className="inp" value={depo} onChange={(e) => setDepo(e.target.value)} disabled={Boolean(konum)}>
            {depolar.map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
          </select>
        </Alan>
      )}
      <Alan etiket="Raf" ipucu="Tanımlı bir raf kodu"><input className="inp mono" value={raf} onChange={(e) => setRaf(e.target.value.toUpperCase())} autoFocus={!konum} disabled={Boolean(konum)} /></Alan>
      <Alan etiket={`Raftaki miktar (${urun.unit})`} ipucu="0 yazılırsa ürün raftan kalkar"><input className="inp mono" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus={Boolean(konum)} /></Alan>
      <Alan etiket="Not"><input className="inp" value={not} onChange={(e) => setNot(e.target.value)} placeholder="Neden düzeltildi" /></Alan>
      <div className="notice info"><Icon name="info" /><p>Raftaki miktar ve ürünün raf adresi değişir; Vega stoku değişmez. Vega'yı düzeltmek için sayım açın.</p></div>
    </Modal>
  );
}

function DepoSec({ depo, setDepo, kilitli }) {
  const { depolar, cok } = useDepo();
  if (!cok) return null;
  return (
    <Alan etiket="Depo">
      <select className="inp" value={depo} onChange={(e) => setDepo(e.target.value)} disabled={kilitli}>
        {depolar.map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
      </select>
    </Alan>
  );
}

/** Ürünü başka rafa taşı; miktar boşsa raftakinin hepsi. Yeni raf ürünün adresi olur; eski rafta mal kalmazsa adresi kalkar. */
export function Tasi({ urun, kaynak, kapat, tamam }) {
  const { toast } = useApp();
  const [hedef, setHedef] = useState('');
  const [qty, setQty] = useState(kaynak.qty ? String(kaynak.qty) : '');
  const [zimmet, setZimmet] = useState(Boolean(kaynak.zimmet && kaynak.zimmet !== 'VEGA'));
  const [mesgul, setMesgul] = useState(false);
  const kaydet = async () => {
    setMesgul(true);
    try {
      const q = String(qty).trim() === '' ? null : Number(String(qty).replace(',', '.'));
      const r = await api('/tasi', { method: 'POST', body: { depo: kaynak.depo, productId: urun.id, from: kaynak.shelf, to: hedef, qty: q, zimmetTasi: zimmet } });
      toast(`${miktar(r.tasinan)} ${urun.unit} ${hedef} rafına taşındı`);
      tamam();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Modal baslik="Başka rafa taşı" kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" busy={mesgul} disabled={!hedef.trim()} onClick={kaydet}>Taşı</Btn></>}>
      <div><b>{urun.name}</b> <span className="mono muted">{urun.code}</span></div>
      <div className="muted small">Kaynak: <span className="mono">{kaynak.shelf}</span>{kaynak.depoAd ? ` · ${kaynak.depoAd}` : ''} · rafta {miktar(kaynak.qty || 0)}</div>
      <Alan etiket="Hedef raf" ipucu="Tanımlı değilse açılır"><input className="inp mono" value={hedef} onChange={(e) => setHedef(e.target.value.toUpperCase())} autoFocus /></Alan>
      {kaynak.qty > 0 && <Alan etiket={`Miktar (${urun.unit})`} ipucu="Boş bırakılırsa raftakinin hepsi"><input className="inp mono" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Alan>}
      {kaynak.zimmet === 'VEGA' ? (
        <label className="check">
          <input type="checkbox" checked={zimmet} onChange={() => setZimmet(!zimmet)} />
          <span>Yeni rafı elle verilmiş adres yap (Vega kartındaki eski adres kalır; onu Vega'da silin)</span>
        </label>
      ) : (
        <div className="muted small">Yeni raf ürünün adresi olur. {kaynak.shelf} rafında mal kalmazsa o adres kalkar.</div>
      )}
    </Modal>
  );
}

function Zimmetle({ urun, kapat, tamam }) {
  const { toast } = useApp();
  const { depolar, depo: secili, varsayilan } = useDepo();
  const [depo, setDepo] = useState(String(secili || varsayilan || depolar[0]?.ind || ''));
  const [raf, setRaf] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const kaydet = async () => {
    setMesgul(true);
    try {
      await api('/zimmet', { method: 'POST', body: { productId: urun.id, shelf: raf, depo } });
      toast(`${raf} rafına zimmetlendi`);
      tamam();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Modal baslik="Rafa zimmetle" kapat={kapat} alt={<><Btn onClick={kapat}>Vazgeç</Btn><Btn kind="primary" busy={mesgul} disabled={!raf.trim()} onClick={kaydet}>Zimmetle</Btn></>}>
      <div><b>{urun.name}</b> <span className="mono muted">{urun.code}</span></div>
      <DepoSec depo={depo} setDepo={setDepo} />
      <Alan etiket="Raf" ipucu="Tanımlı değilse açılır"><input className="inp mono" value={raf} onChange={(e) => setRaf(e.target.value.toUpperCase())} autoFocus /></Alan>
      <div className="notice info"><Icon name="info" /><p>Zimmetli ürün rafta hiç yokken de o rafta "sayılmayı bekliyor" olarak görünür. Ürün birden çok rafa zimmetlenebilir.</p></div>
    </Modal>
  );
}

export function UrunDetay({ id }) {
  const { depo: secDepo, ad: depoAdi } = useDepo();
  const yol = `/urun/${encodeURIComponent(id)}${secDepo ? `?depo=${secDepo}` : ''}`;
  const { veri: d, hata, yukleniyor, yukle } = useVeri(yol, [yol]);
  const { toast } = useApp();
  const [sor, onayPenceresi] = useOnay();
  const [duzelt, setDuzelt] = useState(null);
  const [tasi, setTasi] = useState(null);
  const [zimmetle, setZimmetle] = useState(false);
  const [etiket, setEtiket] = useState(false);
  const [tani, setTani] = useState(false);
  // Raflar: miktarı olanlar + zimmetli olup rafta olmayanlar, tek listede.
  const raflar = [];
  if (d) {
    const zim = new Map((d.asilRaflar || []).map((h) => [`${h.depo}|${h.shelf}`, h]));
    for (const k of d.konumlar) raflar.push({ ...k, zimmet: zim.get(`${k.depo}|${k.shelf}`)?.source || null });
    const var_ = new Set(d.konumlar.map((k) => `${k.depo}|${k.shelf}`));
    for (const h of d.asilRaflar || []) if (!var_.has(`${h.depo}|${h.shelf}`)) raflar.push({ depo: h.depo, depoAd: h.depoAd, shelf: h.shelf, qty: 0, updated_at: null, zimmet: h.source });
  }
  const zimmetKaldir = async (k) => {
    if (!(await sor('Zimmet kaldırılsın mı?', `${d.urun.name} artık ${k.shelf} rafına zimmetli olmayacak. Raftaki miktar değişmez.`, { tamam: 'Kaldır' }))) return;
    try {
      await api('/zimmet', { method: 'DELETE', body: { productId: d.urun.id, shelf: k.shelf, depo: k.depo } });
      toast('Zimmet kaldırıldı');
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  return (
    <Durum yukleniyor={yukleniyor && !d} hata={hata}>
      {d && (
        <>
          <SayfaBaslik baslik={d.urun.name} alt={<><span className="mono">{d.urun.code} · {d.urun.unit}</span>{d.urun.pasif && <> <Rozet tur="b-err">Vega'da pasif</Rozet></>}</>} geri={['/urunler', 'Ürün ve stok']}>
            <Btn icon="search" onClick={() => setTani(true)}>Neden terminalde yok?</Btn>
            <Btn icon="barcode" onClick={() => setEtiket(true)}>Barkod etiketi</Btn>
            <Btn icon="mapPoint" onClick={() => setZimmetle(true)}>Rafa zimmetle</Btn>
            <Btn icon="plus" onClick={() => setDuzelt({})}>Rafa ekle / düzelt</Btn>
          </SayfaBaslik>
          <TerminalDurumu t={d.terminal} />
          <div className={`notice ${d.sayim?.durum === 'sayildi' ? 'ok' : 'warn'}`} style={{ marginBottom: 12 }}>
            <Icon name={d.sayim?.durum === 'sayildi' ? 'check' : 'warning'} />
            <p><b>
              {secDepo ? depoAdi(secDepo) : 'Bütün depolar'}:{' '}
              {!d.sayim ? 'henüz sayılmadı' : d.sayim.durum === 'eksik' ? `eksik sayıldı${d.sayim.raflar.length ? `, sayılmayan raf ${d.sayim.raflar.join(', ')}` : ''}` : `${kisaTarih(d.sayim.tarih)} tarihinde sayıldı`}
            </b></p>
          </div>
          <div className="grid g4" style={{ marginBottom: 14 }}>
            <div className="card stat"><span className="k">Vega stok</span><span className="v">{miktar(d.vegaStock)}</span></div>
            <div className="card stat"><span className="k">Raflarda</span><span className="v">{miktar(d.raf)}</span><span className="s">{d.konumlar.length} raf</span></div>
            <div className="card stat"><span className="k">Rafa kaldırılacak</span><span className="v">{miktar(d.bekleyen)}</span></div>
            <div className={`card stat ${Math.abs(d.fark) > 1e-9 ? 'warn' : ''}`}><span className="k">Yerleşmemiş</span><span className="v">{miktar(d.fark, true)}</span></div>
          </div>
          {d.depolar.length > 1 && (
            <div className="card" style={{ marginBottom: 14 }}>
              <div className="card-head"><Icon name="layers" /><h2>Depolar</h2></div>
              <table className="tbl">
                <thead><tr><th>Depo</th><th className="num">Vega stok</th><th className="num">Raflarda</th><th className="num">Rafa kaldırılacak</th><th className="num">Yerleşmemiş</th></tr></thead>
                <tbody>
                  {d.depolar.map((x) => (
                    <tr key={x.depo}>
                      <td><b>{x.depoAd}</b></td>
                      <td className="num">{miktar(x.vegaStock)}</td>
                      <td className="num">{miktar(x.raf)}</td>
                      <td className="num">{x.bekleyen ? miktar(x.bekleyen) : ''}</td>
                      <td className={`num ${x.fark > 0 ? 'neg' : x.fark < 0 ? 'pos' : 'muted'}`}>{miktar(x.fark, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="grid g2" style={{ marginBottom: 14 }}>
            <div className="card">
              <div className="card-head"><Icon name="mapPoint" /><h2>Raflar</h2></div>
              {raflar.length === 0 ? (
                <div className="empty">Bu ürün hiçbir rafta değil ve hiçbir rafa zimmetli değil.</div>
              ) : (
                <table className="tbl">
                  <thead><tr><th>Raf</th><th>Depo</th><th className="num">Miktar</th><th>Zimmet</th><th>Son değişiklik</th><th /></tr></thead>
                  <tbody>
                    {raflar.map((k) => (
                      <tr key={`${k.depo}|${k.shelf}`}>
                        <td className="mono"><a href={`#/raf/${k.depo}/${encodeURIComponent(k.shelf)}`}>{k.shelf}</a></td>
                        <td className="muted">{k.depoAd}</td>
                        <td className="num">{k.qty > 0 ? miktar(k.qty) : <Rozet tur="b-warn">sayılmadı</Rozet>}</td>
                        <td>{k.zimmet ? <Rozet tur={(ZIMMET[k.zimmet] || [])[1]}>{(ZIMMET[k.zimmet] || [k.zimmet])[0]}</Rozet> : ''}</td>
                        <td className="muted">{k.updated_at ? tarihSaat(k.updated_at) : ''}</td>
                        <td style={{ whiteSpace: 'nowrap', width: 1 }}>
                          {k.qty > 0 && <Btn kind="ghost" size="sm" icon="edit" onClick={() => setDuzelt(k)} title="Miktarı düzelt" />}
                          <Btn kind="ghost" size="sm" icon="transfer" onClick={() => setTasi(k)} title="Başka rafa taşı" />
                          {k.zimmet && k.zimmet !== 'VEGA' && <Btn kind="ghost" size="sm" icon="x" onClick={() => zimmetKaldir(k)} title="Zimmeti kaldır" />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="card">
              <div className="card-head"><Icon name="barcode" /><h2>Kart</h2></div>
              <div className="card-pad">
                <dl className="kv">
                  <dt>Vega kart no</dt><dd className="mono">{d.urun.id}</dd>
                  <dt>Barkod</dt>
                  <dd>{d.urun.barcodes?.length ? <div className="chip-list">{d.urun.barcodes.map((b) => <span className="chip" key={b}>{b}</span>)}</div> : <span className="muted">yok (terminalde ürün kodu okutulur)</span>}</dd>
                  {d.rafAdresi && <><dt>Vega raf adresi</dt><dd className="mono">{d.rafAdresi}</dd></>}
                </dl>
                {d.kabul.length > 0 && (
                  <>
                    <hr className="sep" style={{ margin: '14px 0' }} />
                    <div className="small muted" style={{ marginBottom: 6 }}>Mal kabul belgeleri</div>
                    {d.kabul.map((k) => (
                      <div key={k.id} className="row small" style={{ padding: '3px 0' }}>
                        <a className="mono" href={`#/kabul/${encodeURIComponent(k.id)}`}>{k.docNo}</a>
                        <span className="muted">{k.date} · {k.depoAd}</span>
                        <span className="grow" style={{ flex: 1 }} />
                        <span className="num">{miktar(k.shelved)}/{miktar(k.accepted)}</span>
                        {k.acik ? <Rozet tur="b-warn">açık</Rozet> : <Rozet tur="b-ok">tamam</Rozet>}
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="card">
            <div className="card-head"><Icon name="history" /><h2>Hareketler</h2></div>
            {d.hareketler.length === 0 ? (
              <div className="empty">Hareket yok.</div>
            ) : (
              <div className="tbl-scroll">
                <table className="tbl">
                  <thead><tr><th>Zaman</th><th>Tür</th><th>Raf</th><th className="num">Miktar</th><th className="num">Sonra</th><th>Belge / not</th><th>Kim</th></tr></thead>
                  <tbody>
                    {d.hareketler.map((h) => (
                      <tr key={h.id}>
                        <td className="muted">{tarihSaat(h.ts)}</td>
                        <td><Rozet tur={(HAREKET[h.kind] || [])[1]}>{(HAREKET[h.kind] || [h.kind])[0]}</Rozet></td>
                        <td className="mono">{h.shelf}<div className="code">{h.depoAd}</div></td>
                        <td className={`num ${h.delta > 0 ? 'pos' : h.delta < 0 ? 'neg' : ''}`}>{miktar(h.delta, true)}</td>
                        <td className="num">{miktar(h.after)}</td>
                        <td className="muted">{h.ref || ''}</td>
                        <td className="muted">{h.user || '—'}{h.device ? ` · ${h.device}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {etiket && <EtiketPenceresi tur="urun" urunler={[d.urun.id]} kapat={() => setEtiket(false)} />}
          {tani && <StokTani ilk={d.urun.code !== '?' ? d.urun.code : d.urun.id} kapat={() => setTani(false)} />}
          {duzelt && <Duzelt urun={d.urun} konum={duzelt.shelf ? duzelt : null} kapat={() => setDuzelt(null)} tamam={() => { setDuzelt(null); yukle(); }} />}
          {tasi && <Tasi urun={d.urun} kaynak={tasi} kapat={() => setTasi(null)} tamam={() => { setTasi(null); yukle(); }} />}
          {zimmetle && <Zimmetle urun={d.urun} kapat={() => setZimmetle(false)} tamam={() => { setZimmetle(false); yukle(); }} />}
          {onayPenceresi}
        </>
      )}
    </Durum>
  );
}

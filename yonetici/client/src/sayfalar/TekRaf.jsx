import React, { useMemo, useState } from 'react';
import { KodKutusu, kodSayisi } from '../kodkutusu.jsx';
import { api, Ara, Btn, Durum, Icon, miktar, Rozet, SayfaBaslik, Secim, tarihSaat, useApp, useOnay, useVeri } from '../lib.jsx';

/** Yapıştırılan kodlardan sonra: kaç tane eklendi, hangileri bulunamadı. */
function Sonuc({ s }) {
  return (
    <div className={`notice ${s.bulunamayan.length || s.belirsiz.length ? 'warn' : 'ok'}`} style={{ marginTop: 12 }}>
      <Icon name={s.bulunamayan.length || s.belirsiz.length ? 'alert' : 'check'} />
      <div style={{ flex: 1 }}>
        <p style={{ margin: 0 }}>
          <b>{miktar(s.eklenen)}</b> ürün eklendi{s.zatenVar ? `, ${miktar(s.zatenVar)} ürün zaten listedeydi` : ''}.
        </p>
        {s.bulunamayan.length > 0 && (
          <p style={{ margin: '6px 0 0' }}>
            <b>Bulunamayan kod ({miktar(s.bulunamayan.length)}):</b> <span className="mono">{s.bulunamayan.join(' · ')}</span>
          </p>
        )}
        {s.belirsiz.length > 0 && (
          <p style={{ margin: '6px 0 0' }}>
            <b>Aynı koda iki kart uyuyor, hangisi belli olmadı ({miktar(s.belirsiz.length)}):</b> <span className="mono">{s.belirsiz.join(' · ')}</span>
          </p>
        )}
      </div>
    </div>
  );
}

function Ekle({ yukle }) {
  const { toast } = useApp();
  const [metin, setMetin] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [sonuc, setSonuc] = useState(null);
  const sayi = useMemo(() => kodSayisi(metin), [metin]);
  const ekle = async () => {
    setMesgul(true);
    try {
      const s = await api('/tek-raf', { method: 'POST', body: { kodlar: metin } });
      setSonuc(s);
      if (!s.bulunamayan.length && !s.belirsiz.length) setMetin('');
      toast(`${s.eklenen} ürün eklendi`);
      yukle();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-head"><Icon name="plus" /><h2>Ürün ekle</h2></div>
      <div className="card-pad stack">
        <KodKutusu kodlar={metin} degis={setMetin} etiket="Tek rafa düşürülecek ürünler (stok kodu)" />
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <Btn kind="primary" icon="plus" busy={mesgul} disabled={!sayi} onClick={ekle}>Listeye ekle</Btn>
          <span className="muted small">{sayi ? `${miktar(sayi)} kod` : ''}</span>
        </div>
        {sonuc && <Sonuc s={sonuc} />}
      </div>
    </div>
  );
}

const DURUM = { acik: 'ACIK', olmuyor: 'TEKILLESTIRILEMEZ', tamam: 'TAMAM' };

function DurumRozeti({ x }) {
  if (x.durum === 'TEKILLESTIRILEMEZ') return <Rozet tur="b-err">Tekilleştirilemiyor</Rozet>;
  return x.acik ? <Rozet tur="b-warn">{x.adresSayisi} adres</Rozet> : <Rozet tur="b-ok">Tamam</Rozet>;
}

function Raflar({ r }) {
  return (
    <span className="chip-list">
      {r.raflar.map((x) => (
        <span key={x.raf} className="chip mono" title={x.adres ? 'Ürünün raf adresi' : 'Adresi yok ama rafta stok var'}>
          {x.raf}{x.qty ? ` · ${miktar(x.qty)}` : ''}{x.adres ? '' : ' *'}
        </span>
      ))}
    </span>
  );
}

export default function TekRaf() {
  const { veri, hata, yukleniyor, yukle } = useVeri('/tek-raf');
  const { toast } = useApp();
  const [sekme, setSekme] = useState('acik');
  const [q, setQ] = useState('');
  const [sor, onayPenceresi] = useOnay();
  const kayitlar = veri?.kayitlar || [];
  const gorunen = useMemo(() => {
    const t = q.trim().toLocaleLowerCase('tr');
    return kayitlar.filter((x) => (sekme === 'hepsi' || DURUM[sekme] === x.durum) && (!t || `${x.code} ${x.name}`.toLocaleLowerCase('tr').includes(t)));
  }, [kayitlar, sekme, q]);
  const kaldir = async (idler, metin) => {
    if (!(await sor('Listeden kaldırılsın mı?', metin, { tamam: 'Kaldır', tehlike: true }))) return;
    try {
      const s = await api('/tek-raf/kaldir', { method: 'POST', body: { idler } });
      toast(`${s.kaldirilan} ürün kaldırıldı`);
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  const yenidenAc = async (idler) => {
    try {
      const s = await api('/tek-raf/yeniden-ac', { method: 'POST', body: { idler } });
      toast(`${s.acilan} ürün yeniden açıldı`);
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  // Açık ürünler için ürün bazlı sayım (Sayımlar'da açılır): ürünün bütün raflarını sayar, raftaki başka mala dokunmaz.
  const say = async () => {
    const kodlar = kayitlar.filter((x) => x.durum !== 'TEKILLESTIRILEMEZ' && x.acik).map((x) => x.code).filter(Boolean).join('\n');
    if (!(await sor('Açık ürünler sayılsın mı?', `${miktar(veri.acik)} ürün için yalnız bu ürünleri kapsayan bir sayım açılır; terminaller ürünlerin bulunduğu rafları sayar.`, { tamam: 'Sayımı aç' }))) return;
    try {
      const r = await api('/sayimlar', { method: 'POST', body: { title: 'Tek raf için ürün sayımı', kind: 'RAF', blind: false, depo: veri.depo, urunler: kodlar, yalnizUrun: true } });
      toast(`${r.no} açıldı`);
      window.location.hash = `/sayim/${r.id}`;
    } catch (e) {
      toast(e.message, true);
    }
  };
  const temizle = async () => {
    if (!(await sor('Tamamlananlar temizlensin mi?', `Tek rafa inmiş ${miktar(veri.tamam)} ürün listeden kalkar.`, { tamam: 'Temizle' }))) return;
    try {
      const s = await api('/tek-raf/tamamlananlari-temizle', { method: 'POST' });
      toast(`${s.kaldirilan} ürün temizlendi`);
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  return (
    <>
      {onayPenceresi}
      <SayfaBaslik baslik="Tek rafa düşürülecek ürünler" alt="Birden fazla raf adresi olan ürünler: terminalde Rafa Kaldır'da uyarı çıkar, çalışan tek rafta toplar" />
      <Durum yukleniyor={yukleniyor && !veri} hata={hata}>
        {veri && (
          <>
            <div className="notice info" style={{ marginBottom: 14 }}>
              <Icon name="info" />
              <p>
                Uyarı yalnız <b>{veri.depoAd}</b> deposunda çıkar. {veri.haric.length ? <><b>{veri.haric.join(', ')}</b> ile başlayan raflar (Toybelen) sayılmaz. </> : null}
                Ürün tek adrese inince kayıt kendiliğinden <b>tamam</b> olur ve terminalden kalkar. Çalışan ürünü tek rafa indiremezse terminalden <b>tekilleştirilemiyor</b> der: uyarı susar, nedeni burada görünür. Program hangi rafın kalacağını seçmez, stoğa dokunmaz.
              </p>
            </div>
            <Ekle yukle={yukle} />
            <div className="card">
              <div className="toolbar">
                <Secim
                  deger={sekme}
                  degis={setSekme}
                  secenekler={[
                    ['acik', `Açık (${miktar(veri.acik)})`],
                    ['olmuyor', `Tekilleştirilemiyor (${miktar(veri.tekillesmez)})`],
                    ['tamam', `Tamam (${miktar(veri.tamam)})`],
                    ['hepsi', 'Hepsi'],
                  ]}
                />
                <Ara deger={q} degis={setQ} yer="Kod ya da ürün adı" />
                <div className="grow" />
                {veri.acik > 0 && <Btn icon="count" title="Açık ürünler için yalnız bu ürünleri kapsayan bir sayım açar: raflardaki gerçek adetler bulunur, sonra tek rafa indirilir" onClick={say}>Açık ürünleri say</Btn>}
                {veri.tamam > 0 && <Btn icon="trash" onClick={temizle}>Tamamlananları temizle</Btn>}
              </div>
              <Durum bos={!gorunen.length ? (kayitlar.length ? 'Bu süzgece uyan ürün yok.' : 'Liste boş. Yukarıdan stok kodlarını yapıştırın.') : null}>
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead>
                      <tr><th>Stok kodu</th><th>Ürün</th><th>Raflar (adet)</th><th>Durum</th><th>Eklendi · bildirim</th><th /></tr>
                    </thead>
                    <tbody>
                      {gorunen.map((x) => (
                        <tr key={x.id}>
                          <td className="mono"><a href={'#/urun/' + encodeURIComponent(x.id)}>{x.code}</a></td>
                          <td>{x.name}</td>
                          <td><Raflar r={x} /></td>
                          <td><DurumRozeti x={x} /></td>
                          <td className="muted small">
                            {tarihSaat(x.eklendi)}
                            {x.tekillesmez && (
                              <div style={{ marginTop: 4, color: 'var(--ink)' }}>
                                <b>{x.tekillesmez.neden || 'Neden yazılmadı'}</b>
                                <div className="muted">{[x.tekillesmez.kim, x.tekillesmez.cihaz, tarihSaat(x.tekillesmez.at)].filter(Boolean).join(' · ')}</div>
                              </div>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {x.tekillesmez && <Btn size="sm" icon="refresh" title="Yeniden aç: terminalde uyarı döner" onClick={() => yenidenAc([x.id])}>Yeniden aç</Btn>}{' '}
                            <Btn size="sm" icon="trash" title="Listeden kaldır" onClick={() => kaldir([x.id], `${x.code} listeden kalkar; terminalde uyarı çıkmaz.`)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {gorunen.some((x) => x.raflar.some((r) => !r.adres)) && <p className="muted small" style={{ margin: '10px 14px' }}>* Raf adresi tanımlı değil, ama rafta stok var.</p>}
              </Durum>
            </div>
          </>
        )}
      </Durum>
    </>
  );
}

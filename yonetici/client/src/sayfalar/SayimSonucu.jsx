import React, { useMemo, useState } from 'react';
import { Ara, Btn, Durum, Icon, indir, miktar, Rozet, SayfaBaslik, Secim, tarihSaat, useApp, useDepo, useVeri } from '../lib.jsx';
import { donem } from './Raporlar.jsx';

const YOL = { BIRLESIK: 'Birleşik düzeltme', ONAY: 'Sayım onayı', DUZELTME: 'Stoğu düzelt', KABUL: 'Kabul edildi' };
const EN_COK = 500;

/** Vega stoku hiç yokken var olan ya da sıfıra inen ürün, miktarı değişenden ayrılsın. */
function Uc({ u }) {
  if (u.once === null || u.sonra === null) return null;
  if (u.fark > 0 && u.once <= 0) return <Rozet tur="b-info">Vega'da hiç yoktu</Rozet>;
  if (u.fark < 0 && u.sonra <= 0) return <Rozet tur="b-warn">Hiç kalmadı</Rozet>;
  return null;
}

function UrunTablosu({ liste, bos, vegasiz = false }) {
  const [acik, setAcik] = useState(null);
  const [hepsi, setHepsi] = useState(false);
  const { cok, depo } = useDepo();
  const depolu = cok && !depo;
  if (!liste.length) return <div className="empty">{bos}</div>;
  const goster = hepsi ? liste : liste.slice(0, EN_COK);
  const sutun = 4 + (depolu ? 1 : 0) + (vegasiz ? 0 : 1);
  return (
    <>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Ürün</th>{depolu && <th>Depo</th>}{!vegasiz && <th className="num">Vega stoku</th>}<th className="num">Fark</th><th>Sayan</th><th>Sayım</th></tr>
          </thead>
          <tbody>
            {goster.map((u) => {
              const k = `${u.depo}|${u.productId}`;
              const nolar = [...new Map(u.kayitlar.map((x) => [x.sayimId, x.sayimNo]))];
              return (
                <React.Fragment key={k}>
                  <tr className="click" onClick={() => setAcik(acik === k ? null : k)}>
                    <td><div className="name">{u.urunAd}</div><div className="code">{u.urunKod}</div></td>
                    {depolu && <td>{u.depoAd}</td>}
                    {!vegasiz && <td className="num">{u.once === null || u.sonra === null ? '—' : `${miktar(u.once)} → ${miktar(u.sonra)}`}<div><Uc u={u} /></div></td>}
                    <td className={`num ${u.fark > 0 ? 'pos' : 'neg'}`}><b>{miktar(u.fark, true)}</b> <span className="muted small">{u.birim}</span></td>
                    <td className="muted small">{u.sayanlar.join(', ') || '—'}</td>
                    <td className="muted small"><span className="mono">{nolar.map(([, no]) => no).join(', ')}</span><div>{tarihSaat(u.son)}</div></td>
                  </tr>
                  {acik === k && (
                    <tr className="detay">
                      <td colSpan={sutun}>
                        <table className="tbl">
                          <thead><tr><th>Sayım</th><th>Zaman</th><th>İşlem</th><th>Sayan</th><th className="num">Sayılan</th><th className="num">Fark</th><th>Vega fişi</th></tr></thead>
                          <tbody>
                            {u.kayitlar.map((x, i) => (
                              <tr key={i}>
                                <td><a href={x.birlesim ? '#/sayim-birlestir' : `#/sayim/${x.sayimId}`}><span className="mono">{x.sayimNo}</span> {x.baslik}</a></td>
                                <td className="muted">{tarihSaat(x.zaman)}</td>
                                <td>{YOL[x.yol]}</td>
                                <td className="muted">{x.sayanlar.join(', ') || '—'}</td>
                                <td className="num">{miktar(x.sayilan)}</td>
                                <td className={`num ${x.fark > 0 ? 'pos' : 'neg'}`}>{miktar(x.fark, true)}{x.eksikKayit && <div><Rozet tur="b-warn">Önceki düzeltme eksik</Rozet></div>}</td>
                                <td className="mono small">{x.belgeNo || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {liste.length > goster.length && <div className="no-print" style={{ padding: 12 }}><Btn size="sm" onClick={() => setHepsi(true)}>+{liste.length - goster.length} ürün daha</Btn></div>}
    </>
  );
}

function SayimTablosu({ liste }) {
  if (!liste.length) return <div className="empty">Bu aralıkta onaylanan ya da stoğu düzeltilen sayım yok.</div>;
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead><tr><th>Sayım</th><th>Depo</th><th>Sayan</th><th className="num">Sayılan ürün</th><th className="num">Düzeltilen ürün</th><th className="num">Var oldu</th><th className="num">Eksik</th><th>Tarih</th></tr></thead>
        <tbody>
          {liste.map((s) => (
            <tr key={s.id} className="click" onClick={() => (window.location.hash = s.birlesim ? '/sayim-birlestir' : `/sayim/${s.id}`)}>
              <td><div className="name">{s.baslik}</div><div className="code">{s.no}</div></td>
              <td>{s.depoAd}</td>
              <td className="muted small">{s.sayanlar.join(', ') || '—'}</td>
              <td className="num">{miktar(s.urun)}</td>
              <td className="num">{s.yazilan ? miktar(s.yazilan) : <span className="muted small">Vega'ya fark yazılmadı</span>}</td>
              <td className="num pos">{s.artan ? miktar(s.artan, true) : '—'}</td>
              <td className="num neg">{s.eksilen ? miktar(-s.eksilen, true) : '—'}</td>
              <td className="muted">{tarihSaat(s.zaman)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Bütün sayımların toplam sonucu (İsmail, 2026-12-25): Vega'ya yazılan farklar ürün başına; "yoktu, var oldu" ve "vardı, eksik". */
export default function SayimSonucu() {
  const { toast } = useApp();
  const { depo, ad } = useDepo();
  const [bas, setBas] = useState('');
  const [bit, setBit] = useState('');
  const [kisi, setKisi] = useState('');
  const [sekme, setSekme] = useState('artan');
  const [q, setQ] = useState('');
  const qs = new URLSearchParams(Object.entries({ bas, bit, depo, kisi }).filter(([, v]) => v)).toString();
  const { veri, hata, yukleniyor } = useVeri(`/sayim-sonucu?${qs}`, [qs], { enAz: 10000 });
  const secDonem = (d) => { const [a, b] = d === 'tum' ? ['', ''] : donem(d); setBas(a); setBit(b); };
  const suz = useMemo(() => {
    const a = q.trim().toLocaleLowerCase('tr');
    return (l) => (a ? l.filter((u) => `${u.urunKod} ${u.urunAd}`.toLocaleLowerCase('tr').includes(a)) : l);
  }, [q]);
  const t = veri?.toplam;
  const sekmeler = [
    ['artan', `Yoktu, var oldu · ${t?.artanUrun ?? 0}`],
    ['eksilen', `Vardı, eksik · ${t?.eksilenUrun ?? 0}`],
    ...(veri?.yazilmayan.length ? [['yazilmayan', `Vega'ya yazılmadı · ${veri.yazilmayan.length}`]] : []),
    ['sayimlar', `Sayımlar · ${veri?.sayimlar.length ?? 0}`],
  ];
  const aktif = sekmeler.some(([k]) => k === sekme) ? sekme : 'artan';

  return (
    <>
      <SayfaBaslik baslik="Sayım sonucu (toplam)" alt="Bütün sayımlarda Vega'ya yazılan farklar">
        <Btn icon="export" kisayol="X" onClick={() => indir(`/sayim-sonucu.xlsx?${qs}`, `sayim-sonucu${bas ? `-${bas}` : ''}${bit ? `-${bit}` : ''}.xlsx`).catch((e) => toast(e.message, true))}>Excel</Btn>
        <Btn icon="printer" kisayol="P" onClick={() => window.print()}>Yazdır / PDF</Btn>
      </SayfaBaslik>
      <div className="card no-print" style={{ marginBottom: 14 }}>
        <div className="toolbar">
          <Secim deger={bas || bit ? '' : 'tum'} degis={secDonem} secenekler={[['tum', 'Hepsi'], ['bugun', 'Bugün'], ['hafta', 'Bu hafta'], ['ay', 'Bu ay'], ['onceki', 'Geçen ay']]} />
          <input type="date" className="inp" style={{ width: 150 }} value={bas} onChange={(e) => setBas(e.target.value)} aria-label="Başlangıç" />
          <span className="muted">–</span>
          <input type="date" className="inp" style={{ width: 150 }} value={bit} onChange={(e) => setBit(e.target.value)} aria-label="Bitiş" />
          <select className="inp" style={{ width: 170 }} value={kisi} onChange={(e) => setKisi(e.target.value)} aria-label="Sayan">
            <option value="">Sayan: herkes</option>
            {[...new Set([...(veri?.kisiler || []), ...(kisi ? [kisi] : [])])].map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </div>
      </div>
      <div className="print-only" style={{ paddingBottom: 12 }}>
        <b>Sayım sonucu</b> · {bas || bit ? `${bas || '…'} / ${bit || '…'}` : 'bütün sayımlar'} · {depo ? ad(depo) : 'bütün depolar'}{kisi ? ` · sayan: ${kisi}` : ''} · {sekmeler.find(([k]) => k === aktif)[1]}
      </div>
      <Durum yukleniyor={yukleniyor && !veri} hata={hata}>
        {veri && (
          <>
            <div className="grid g3" style={{ marginBottom: 14 }}>
              <div className="card stat"><div className="k">Yoktu, var oldu</div><div className="v">{miktar(t.artanAdet, true)}</div><div className="s">{t.artanUrun} ürün · Vega'da görünmüyordu, sayımda çıktı</div></div>
              <div className="card stat"><div className="k">Vardı, eksik</div><div className="v dikkat">{miktar(-t.eksilenAdet, true)}</div><div className="s">{t.eksilenUrun} ürün · Vega'da görünüyordu, sayımda çıkmadı</div></div>
              <div className="card stat"><div className="k">Net fark</div><div className="v">{miktar(t.net, true)}</div><div className="s">adet{t.dengeli ? ` · ${t.dengeli} üründe düzeltmeler birbirini götürdü` : ''}</div></div>
            </div>
            {t.eksikKayit > 0 && (
              <div className="notice warn" style={{ marginBottom: 14 }}>
                <Icon name="warning" />
                <p>{t.eksikKayit} ürün eski sürümde birden çok kez düzeltilmiş; ilk düzeltmenin miktarı kayıtlı olmadığı için toplama girmedi. Satırı açınca Vega fişleri görünür.</p>
              </div>
            )}
            <div className="card">
              <div className="toolbar no-print">
                <Secim deger={aktif} degis={setSekme} secenekler={sekmeler} />
                <div className="grow" />
                {aktif !== 'sayimlar' && <Ara deger={q} degis={setQ} yer="Stok kodu ya da ürün adı" />}
              </div>
              {aktif === 'sayimlar'
                ? <SayimTablosu liste={veri.sayimlar} />
                : <UrunTablosu key={aktif} liste={suz(veri[aktif])} vegasiz={aktif === 'yazilmayan'} bos={q ? 'Aramaya uyan ürün yok.' : 'Bu aralıkta böyle bir ürün yok.'} />}
              <div className="muted small no-print" style={{ padding: '10px 16px' }}>
                {aktif === 'yazilmayan'
                  ? '"Sayımı kabul et" denmiş ama Vega stoku düzeltilmemiş farklar. Yukarıdaki toplama girmez.'
                  : '"Stoğu düzelt" ve Vega\'ya yazılarak onaylanan sayımlar toplanır; geri alınan fişler girmez. Aynı ürün birden çok sayımda düzeltildiyse farklar toplanır. Satıra tıklayınca hangi sayımdan geldiği açılır.'}
              </div>
            </div>
          </>
        )}
      </Durum>
    </>
  );
}

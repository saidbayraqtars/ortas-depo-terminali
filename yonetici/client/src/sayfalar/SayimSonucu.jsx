import React, { useMemo, useState } from 'react';
import { Ara, Btn, Durum, Icon, indir, miktar, Rozet, SayfaBaslik, Secim, tarihSaat, useApp, useDepo, useVeri } from '../lib.jsx';
import { donemAraligi } from './SayimDonemi.jsx';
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

const SONUC = {
  EKLENDI: ['b-ok', 'Eklendi'],
  DUSULDU: ['b-warn', 'Düşüldü'],
  FARK_YOK: ['b-mute', 'Fark yok'],
  DENGELI: ['b-mute', 'Düzeltmeler eşitlendi'],
  BASKA: ['b-mute', 'Başka sayımla düzeltildi'],
  RAF_KALDI: ['b-warn', 'Sayılmayan rafı var'],
  YAZILMADI: ['b-err', "Vega'ya yazılmadı"],
};

/** Sayılan her ürün: Vega'da kaçtı, kaç sayıldı, kaç oldu, ne yapıldı (İsmail, 2026-12-31). */
function SayilanTablosu({ liste, bos }) {
  const [hepsi, setHepsi] = useState(false);
  const { cok, depo } = useDepo();
  const depolu = cok && !depo;
  if (!liste.length) return <div className="empty">{bos}</div>;
  const goster = hepsi ? liste : liste.slice(0, EN_COK);
  return (
    <>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>Ürün</th>{depolu && <th>Depo</th>}<th className="num">Sayılan</th><th className="num">Vega stoku</th><th className="num">Fark</th><th>Sonuç</th><th>Sayan</th><th>Sayım</th></tr></thead>
          <tbody>
            {goster.map((u) => (
              <tr key={`${u.depo}|${u.productId}`} className="click" onClick={() => (window.location.hash = `/urun/${u.productId}`)}>
                <td><div className="name">{u.urunAd}</div><div className="code">{u.urunKod}</div></td>
                {depolu && <td>{u.depoAd}</td>}
                <td className="num"><b>{u.sayilmadi ? '—' : miktar(u.sayilan)}</b></td>
                <td className="num">{u.once === null || u.sonra === null ? '—' : u.once === u.sonra ? miktar(u.sonra) : `${miktar(u.once)} → ${miktar(u.sonra)}`}</td>
                <td className={`num ${u.fark > 0 ? 'pos' : u.fark < 0 ? 'neg' : 'muted'}`}><b>{u.fark ? miktar(u.fark, true) : '0'}</b></td>
                <td>
                  <Rozet tur={SONUC[u.sonuc][0]}>{SONUC[u.sonuc][1]}</Rozet>
                  {u.sonuc === 'YAZILMADI' && <div className="muted small">{u.bekleyen === null ? 'Vega karşılaştırması bekliyor' : `yazılmamış fark ${miktar(u.bekleyen, true)}`}</div>}
                  {u.kalanRaflar.length > 0 && <div className="muted small">Sayılmayan raf: {u.kalanRaflar.slice(0, 3).join(', ')}{u.kalanRaflar.length > 3 ? ` +${u.kalanRaflar.length - 3}` : ''}</div>}
                  {u.sayilmadi && <div className="muted small">Sayılmadan düzeltildi</div>}
                </td>
                <td className="muted small">{u.sayanlar.join(', ') || '—'}</td>
                <td className="muted small"><span className="mono">{u.sayimlar.slice(0, 3).map((s) => s.no).join(', ')}{u.sayimlar.length > 3 ? ` +${u.sayimlar.length - 3}` : ''}</span><div>{tarihSaat(u.son)}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {liste.length > goster.length && <div className="no-print" style={{ padding: 12 }}><Btn size="sm" onClick={() => setHepsi(true)}>+{liste.length - goster.length} ürün daha</Btn></div>}
    </>
  );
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

function SayimTablosu({ liste, isaretli, cevir }) {
  if (!liste.length) return <div className="empty">Bu aralıkta sayım yok.</div>;
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead><tr><th className="no-print" style={{ width: 34 }} /><th>Sayım</th><th>Depo</th><th>Sayan</th><th className="num">Sayılan ürün</th><th className="num">Düzeltilen ürün</th><th className="num">Var oldu</th><th className="num">Eksik</th><th>Tarih</th></tr></thead>
        <tbody>
          {liste.map((s) => (
            <tr key={s.id} className="click" onClick={() => (window.location.hash = s.birlesim ? '/sayim-birlestir' : `/sayim/${s.id}`)}>
              <td className="no-print" onClick={(e) => e.stopPropagation()}>{!s.birlesim && <input type="checkbox" checked={isaretli.has(s.id)} onChange={() => cevir(s.id)} aria-label={`${s.no} seç`} />}</td>
              <td><div className="name">{s.baslik}</div><div className="code" style={{ whiteSpace: 'nowrap' }}>{s.no}</div></td>
              <td>{s.depoAd}</td>
              <td className="muted small">{s.sayanlar.join(', ') || '—'}</td>
              <td className="num">{miktar(s.urun)}</td>
              <td className="num">{s.yazilan > 0 && miktar(s.yazilan)}{s.birlesikler.length > 0 ? <div className="muted small">{s.birlesikler.join(', ')} ile</div> : !s.yazilan && <span className="muted small">yazılmadı</span>}</td>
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
export default function SayimSonucu({ secim = '' }) {
  const { toast } = useApp();
  const { depo, ad } = useDepo();
  const [bas, setBas] = useState('');
  const [bit, setBit] = useState('');
  const [kisi, setKisi] = useState('');
  const [sekme, setSekme] = useState('sayilan');
  // Yalnız seçilen sayımların sonucu: seçim adreste durur (#/raporlar/sayim-sonucu/<kimlik,kimlik>).
  const donemSecim = secim.startsWith('donem:') ? secim.slice(6) : '';
  const secilen = useMemo(() => (donemSecim ? [] : secim.split(',').filter(Boolean)), [secim, donemSecim]);
  const { veri: donemler } = useVeri('/sayim-donemleri');
  const donemKaydi = (donemler || []).find((d) => d.id === donemSecim);
  const [isaretli, setIsaretli] = useState(() => new Set());
  const cevir = (id) => setIsaretli((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sayimSec = (l) => { setIsaretli(new Set()); setSekme('sayilan'); window.location.hash = `/raporlar/sayim-sonucu${l.length ? `/${l.map(encodeURIComponent).join(',')}` : ''}`; };
  const [q, setQ] = useState('');
  const qs = new URLSearchParams(Object.entries({ bas, bit, depo, kisi, sayimlar: secilen.join(','), donem: donemSecim }).filter(([, v]) => v)).toString();
  const { veri, hata, yukleniyor } = useVeri(`/sayim-sonucu?${qs}`, [qs], { enAz: 10000 });
  const secDonem = (d) => { const [a, b] = d === 'tum' ? ['', ''] : donem(d); setBas(a); setBit(b); };
  const suz = useMemo(() => {
    const a = q.trim().toLocaleLowerCase('tr');
    return (l) => (a ? l.filter((u) => `${u.urunKod} ${u.urunAd}`.toLocaleLowerCase('tr').includes(a)) : l);
  }, [q]);
  const t = veri?.toplam;
  const sekmeler = [
    ['sayilan', `Sayılan ürünler · ${veri?.sayilan.length ?? 0}`],
    ['artan', `Yoktu, var oldu · ${t?.artanUrun ?? 0}`],
    ['eksilen', `Vardı, eksik · ${t?.eksilenUrun ?? 0}`],
    ...(veri?.yazilmayan.length ? [['yazilmayan', `Vega'ya yazılmadı · ${veri.yazilmayan.length}`]] : []),
    ['sayimlar', `Sayımlar · ${veri?.sayimlar.length ?? 0}`],
  ];
  const aktif = sekmeler.some(([k]) => k === sekme) ? sekme : 'sayilan';

  return (
    <>
      <SayfaBaslik baslik="Sayım sonucu (toplam)" alt="Sayılan ürünler: Vega'da kaçtı, kaç oldu">
        <Btn icon="export" kisayol="X" onClick={() => indir(`/sayim-sonucu.xlsx?${qs}`, `sayim-sonucu${bas ? `-${bas}` : ''}${bit ? `-${bit}` : ''}.xlsx`).catch((e) => toast(e.message, true))}>Excel</Btn>
        <Btn icon="printer" kisayol="P" onClick={() => window.print()}>Yazdır / PDF</Btn>
      </SayfaBaslik>
      <div className="card no-print" style={{ marginBottom: 14 }}>
        <div className="toolbar">
          <Secim deger={bas || bit ? '' : 'tum'} degis={secDonem} secenekler={[['tum', 'Hepsi'], ['bugun', 'Bugün'], ['hafta', 'Bu hafta'], ['ay', 'Bu ay'], ['onceki', 'Geçen ay']]} />
          <input type="date" className="inp" style={{ width: 150 }} value={bas} onChange={(e) => setBas(e.target.value)} aria-label="Başlangıç" />
          <span className="muted">–</span>
          <input type="date" className="inp" style={{ width: 150 }} value={bit} onChange={(e) => setBit(e.target.value)} aria-label="Bitiş" />
          {donemler?.length > 0 && (
            <select className="inp" style={{ width: 230 }} value={donemSecim} onChange={(e) => { setIsaretli(new Set()); window.location.hash = `/raporlar/sayim-sonucu${e.target.value ? `/${encodeURIComponent(`donem:${e.target.value}`)}` : ''}`; }} aria-label="Sayım dönemi">
              <option value="">Sayım dönemi: hepsi</option>
              {donemler.map((d) => <option key={d.id} value={d.id}>{d.ad} · {d.depoAd}</option>)}
            </select>
          )}
          <select className="inp" style={{ width: 170 }} value={kisi} onChange={(e) => setKisi(e.target.value)} aria-label="Sayan">
            <option value="">Sayan: herkes</option>
            {[...new Set([...(veri?.kisiler || []), ...(kisi ? [kisi] : [])])].map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </div>
      </div>
      {secilen.length > 0 && <div className="notice info" style={{ marginBottom: 14 }}><Icon name="info" /><p><b>Yalnız seçilen {secilen.length} sayımın sonucu.</b> <a href="#/raporlar/sayim-sonucu">Bütün sayımları göster</a></p></div>}
      <div className="print-only" style={{ paddingBottom: 12 }}>
        <b>Sayım sonucu</b>{donemKaydi ? ` · ${donemKaydi.ad} (${donemAraligi(donemKaydi)})` : ''} · {bas || bit ? `${bas || '…'} / ${bit || '…'}` : 'bütün sayımlar'} · {depo ? ad(depo) : 'bütün depolar'}{kisi ? ` · sayan: ${kisi}` : ''} · {sekmeler.find(([k]) => k === aktif)[1]}
      </div>
      <Durum yukleniyor={yukleniyor && !veri} hata={hata}>
        {veri && (
          <>
            <div className="card stat" style={{ marginBottom: 14 }}><div className="k">Sayılan ürün</div><div className="v">{miktar(t.sayilanUrun)}</div><div className="s">{miktar(t.sayilanAdet)} adet · {miktar(t.artanUrun)} üründe eklendi · {miktar(t.eksilenUrun)} üründe düşüldü · {miktar(t.farksizUrun)} üründe fark yok{t.yazilmadiUrun ? ` · ${miktar(t.yazilmadiUrun)} ürünün farkı Vega'ya yazılmadı` : ''}{t.rafKaldiUrun ? ` · ${miktar(t.rafKaldiUrun)} ürünün sayılmayan rafı var` : ''}</div></div>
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
                {aktif === 'sayimlar' && (isaretli.size > 0 ? <Btn size="sm" kind="primary" onClick={() => sayimSec([...isaretli])}>Seçilen {isaretli.size} sayımın sonucu</Btn> : <span className="muted small">Yalnız bazı sayımların sonucu için işaretleyin</span>)}
                {aktif !== 'sayimlar' && <Ara deger={q} degis={setQ} yer="Stok kodu ya da ürün adı" />}
              </div>
              {aktif === 'sayimlar'
                ? <SayimTablosu liste={veri.sayimlar} isaretli={isaretli} cevir={cevir} />
                : aktif === 'sayilan' ? <SayilanTablosu liste={suz(veri.sayilan)} bos={q ? 'Aramaya uyan ürün yok.' : 'Bu aralıkta sayılan ürün yok.'} />
                : <UrunTablosu key={aktif} liste={suz(veri[aktif])} vegasiz={aktif === 'yazilmayan'} bos={q ? 'Aramaya uyan ürün yok.' : 'Bu aralıkta böyle bir ürün yok.'} />}
              <div className="muted small no-print" style={{ padding: '10px 16px' }}>
                {aktif === 'sayilan' ? 'Sayılan bütün ürünler; düzeltilen ürün düzeltildiği güne, düzeltilmeyen sayıldığı güne göre süzülür. Fark sütunu Vega\'ya yazılandır.' : aktif === 'yazilmayan'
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

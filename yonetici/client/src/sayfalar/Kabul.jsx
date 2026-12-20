import React, { useMemo, useState } from 'react';
import { api, indir, Ara, Btn, Durum, Icon, Ilerleme, miktar, Modal, Rozet, SayfaBaslik, Secim, Sekmeler, tarihSaat, useApp, useDepo, useOnay, useVeri } from '../lib.jsx';

// Depolar arası gönderim belgeleri (Vega 37/129 ve terminalden kabul edilenler); gerisi alış belgesidir.
const depoArasi = (b) => b.izahat === 'D37' || b.izahat === 'D129';

/** Satırdaki "Bekliyor" yerine malın rafa gidip gitmediğini açıkça söyler. */
function RafDurumu({ b }) {
  if (b.elleKapali) return <Rozet tur="b-mute">Elle kapatıldı</Rozet>;
  if (!b.acik) return <Rozet tur="b-ok">Rafa kalktı</Rozet>;
  return b.kalan >= b.kabul - 1e-9 ? <Rozet tur="b-warn">Rafa kalkmadı</Rozet> : <Rozet tur="b-info">Kısmen kalktı</Rozet>;
}

const gunAd = (ts) => new Date(ts).toLocaleDateString('tr-TR');

/** Kaç takvim günüdür bekliyor: bugün yeşil, 1-2 gün mavi, 3 gün ve üstü turuncu, 8 gün ve üstü kırmızı. */
function YasRozeti({ ts }) {
  const bugun = new Date().setHours(0, 0, 0, 0);
  const gun = Math.max(0, Math.round((bugun - new Date(ts).setHours(0, 0, 0, 0)) / 86400000));
  if (gun === 0) return <Rozet tur="b-ok">bugün</Rozet>;
  return <Rozet tur={gun >= 8 ? 'b-err' : gun >= 3 ? 'b-warn' : 'b-info'}>{gun} gün</Rozet>;
}

// Özet (rapor kataloğu) bir ürün satırına tıklanınca Mal kabul'ün hangi süzgeçle açılacağını buradan alır.
const YER_ANAHTAR = 'kabul-yer';
export function kabulYerineGit(yer) {
  try {
    sessionStorage.setItem(YER_ANAHTAR, yer || '');
  } catch {}
  window.location.hash = '/kabul';
}
function ilkYer() {
  try {
    const y = sessionStorage.getItem(YER_ANAHTAR) || '';
    sessionStorage.removeItem(YER_ANAHTAR);
    return y;
  } catch {
    return '';
  }
}

const YAS = [['bugun', 'Bugün'], ['g1_3', '1–3 gün'], ['g4_7', '4–7 gün'], ['g8', '8 gün ve üstü']];

/**
 * Özet (İsmail 2026-12-04: "1800+ bekleyen var, karışık"): bekleyenin ne kadarı gerçekten depoda (rafa kaldırılacak iş), ne kadarı
 * depoda yok (rafa konmadan satılmış / gönderilmiş); depoda olanın yaşı; kim ne kadar rafa kaldırdı; en uzun bekleyenler.
 */
export function KabulOzet({ git }) {
  const { depo, ad } = useDepo();
  const { veri, hata, yukleniyor } = useVeri(`/kabul-ozet${depo ? `?depo=${depo}` : ''}`, [depo], { enAz: 10000 });
  if (!veri) return <Durum yukleniyor={yukleniyor} hata={hata} />;
  const toplam = (k) => veri.depolar.reduce((t, d) => ({ urun: t.urun + d[k].urun, adet: t.adet + d[k].adet }), { urun: 0, adet: 0 });
  const bek = toplam('bekleyen');
  const isVar = toplam('isVar');
  const cikmis = toplam('cikmis');
  const sayi = (o) => <>{miktar(o.urun)} <span style={{ fontSize: 14, fontWeight: 500 }}>ürün</span></>;
  return (
    <>
      <div className="grid g3" style={{ marginBottom: 14 }}>
        <button type="button" className="card stat" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => git('urun', '')}>
          <span className="k">Rafa bekleyen (programın saydığı){depo ? ` · ${ad(depo)}` : ''}</span>
          <span className="v">{sayi(bek)}</span>
          <span className="s">{miktar(bek.adet)} adet · gelen − rafa kaldırılan</span>
        </button>
        <button type="button" className={`card stat ${isVar.urun ? 'warn' : ''}`} style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => git('urun', 'var')}>
          <span className="k">Depoda duruyor, rafa kaldırılmadı</span>
          <span className="v">{sayi(isVar)}</span>
          <span className="s">{miktar(isVar.adet)} adet · asıl iş bu: Vega stoku var, rafta yok</span>
        </button>
        <button type="button" className="card stat" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => git('urun', 'yok')}>
          <span className="k">Depoda yok</span>
          <span className="v">{sayi(cikmis)}</span>
          <span className="s">{miktar(cikmis.adet)} adet · Vega'da rafsız stok yok: rafa konmadan satılmış ya da gönderilmiş</span>
        </button>
      </div>
      <div className="grid g2" style={{ marginBottom: 14, alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h2>Depoda duran mal ne zamandır bekliyor</h2></div>
          {veri.depolar.length === 0 ? <div className="empty">Rafa bekleyen mal yok.</div> : (
            <table className="tbl">
              <thead><tr><th>Depo</th>{YAS.map(([k, a]) => <th key={k} className="num">{a}</th>)}</tr></thead>
              <tbody>
                {veri.depolar.map((d) => (
                  <tr key={d.depo}>
                    <td>{d.depoAd}<div className="muted small">{miktar(d.isVar.urun)} ürün depoda · {miktar(d.cikmis.urun)} depoda yok</div></td>
                    {YAS.map(([k]) => (
                      <td key={k} className="num" style={k === 'g8' && d.yas[k].urun ? { color: 'var(--err)', fontWeight: 600 } : undefined}>
                        {d.yas[k].urun ? <>{miktar(d.yas[k].urun)} <span className="muted small">ürün</span><div className="muted small">{miktar(d.yas[k].adet)} adet</div></> : <span className="muted">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h2>Kim ne kadar rafa kaldırdı</h2><div className="grow" /><a className="muted small" href="#/raporlar">Çalışan raporu</a></div>
          {veri.kisiler.length === 0 ? <div className="empty">Son 7 günde rafa kaldırma yok.</div> : (
            <table className="tbl">
              <thead><tr><th>Kişi</th><th className="num">Bugün</th><th className="num">Dün</th><th className="num">Son 7 gün</th><th>Son kayıt</th></tr></thead>
              <tbody>
                {veri.kisiler.map((k) => (
                  <tr key={k.user}>
                    <td><b>{k.user}</b></td>
                    {['bugun', 'dun', 'hafta'].map((a) => (
                      <td key={a} className="num">{k[a].urun ? <>{miktar(k[a].urun)} <span className="muted small">ürün</span><div className="muted small">{miktar(k[a].adet)} adet</div></> : <span className="muted">—</span>}</td>
                    ))}
                    <td className="muted">{tarihSaat(k.son)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h2>Depoda duran, en uzun bekleyen ürünler</h2><div className="grow" /><Btn size="sm" onClick={() => git('urun', 'var')}>Hepsini gör</Btn></div>
        {veri.enEski.length === 0 ? <div className="empty">Depoda duran rafa bekleyen mal yok.</div> : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Ürün</th><th>Depo</th><th className="num">Rafa kaldırılacak</th><th className="num">Vega stoku</th><th className="num">Rafta</th><th>İlk giriş</th><th className="num">Bekliyor</th></tr></thead>
              <tbody>
                {veri.enEski.map((u) => (
                  <tr key={`${u.depo}|${u.productId}`} className="click" onClick={() => (window.location.hash = `/urun/${u.productId}`)}>
                    <td><div className="name">{u.urunAd}</div><div className="code">{u.urunKod}</div></td>
                    <td>{u.depoAd}</td>
                    <td className="num"><b>{miktar(u.isVar)}</b> <span className="muted small">{u.birim}</span>{u.cikmis > 0 && <div className="muted small">{miktar(u.cikmis)} depoda yok</div>}</td>
                    <td className="num">{miktar(u.vega)}</td>
                    <td className="num">{miktar(u.raf)}</td>
                    <td className="muted">{gunAd(u.enEski)}</td>
                    <td className="num" style={u.gun >= 3 ? { color: 'var(--err)', fontWeight: 600 } : undefined}>{u.gun ? `${u.gun} gün` : 'bugün'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="muted small" style={{ padding: '10px 4px 0' }}>
        "Depoda duruyor" = bekleyenin, ürünün Vega stokundan raftaki kadarı düşüldükten sonra kalan kısmı (mal depoda, rafta değil). "Depoda yok" kısmı rafa kaldırılamaz:
        mal rafa konmadan satılmış, başka depoya gönderilmiş ya da hiç gelmemiştir; ileride doğrudan siparişe giden mal için SIPARIS SATIS rafı kullanılmalı.
      </div>
    </>
  );
}

/** Rafa bekleyen ürünler: belge eşleşmesi yok; ürün başına gelen − rafa kaldırılan (sunucu `bekleyenUrunler`). */
function BekleyenUrunler({ yer, setYer }) {
  const { cok, depo, setDepo, ad } = useDepo();
  const [q, setQ] = useState('');
  const { veri, hata, yukleniyor } = useVeri('/bekleyen?limit=5000', [], { enAz: 10000 });
  const liste = useMemo(() => {
    const a = q.trim().toLocaleLowerCase('tr');
    return (veri?.urunler || []).filter((u) => (!depo || u.depo === Number(depo))
      && (yer !== 'var' || u.isVar > 0) && (yer !== 'yok' || u.cikmis > 0)
      && (!a || u.urunKod.toLocaleLowerCase('tr').includes(a) || u.urunAd.toLocaleLowerCase('tr').includes(a)));
  }, [veri, q, depo, yer]);
  const ozet = veri?.ozet;
  // Depo seçiliyken o depoda bekleyen yoksa 0 gösterilir (bütün depoların toplamı değil); diğer depodakiler ayrıca söylenir.
  const depoOzet = depo && ozet ? ozet.depolar.find((d) => d.depo === Number(depo)) || { urun: 0, adet: 0 } : null;
  const baska = depoOzet ? ozet.urun - depoOzet.urun : 0;
  return (
    <>
      {baska > 0 && (
        <div className="notice info" style={{ margin: '0 0 12px', alignItems: 'center' }}>
          <Icon name="package" />
          <p style={{ flex: 1 }}>{ad(depo)} dışındaki depolarda {baska} ürün daha rafa bekliyor ({ozet.depolar.filter((d) => d.depo !== Number(depo)).map((d) => `${d.depoAd}: ${miktar(d.adet)} adet`).join(', ')}).</p>
          <Btn onClick={() => setDepo('')}>Bütün depoları göster</Btn>
        </div>
      )}
      <div className="card">
        <div className="toolbar">
          <Secim deger={yer} degis={setYer} secenekler={[['', 'Hepsi'], ['var', 'Depoda duran'], ['yok', 'Depoda olmayan']]} />
          <Ara deger={q} degis={setQ} yer="Stok kodu ya da ürün adı" />
          <div className="grow" />
          <span className="muted">{liste.length} ürün</span>
        </div>
        <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={liste.length === 0 && 'Rafa kaldırılmayı bekleyen ürün yok.'}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Ürün</th>{cok && !depo && <th>Depo</th>}<th className="num">Bekleyen adet</th><th>Bekleme</th><th>Depoda mı</th></tr>
              </thead>
              <tbody>
                {liste.map((u) => (
                  <tr key={`${u.depo}|${u.productId}`} className="click" onClick={() => (window.location.hash = `/urun/${u.productId}`)}>
                    <td><div className="name">{u.urunAd}</div><div className="code">{u.urunKod}</div></td>
                    {cok && !depo && <td>{u.depoAd}</td>}
                    <td className="num" title={`Gelen ${miktar(u.gelen)} · rafa kaldırılan ${miktar(u.rafa)}`}><b>{miktar(u.bekleyen)}</b> <span className="muted small">{u.birim}</span></td>
                    <td title={`İlk giriş ${gunAd(u.enEski)}`}><YasRozeti ts={u.enEski} />{u.belgeSayisi > 1 && <span className="muted small"> · {u.belgeSayisi} belge</span>}</td>
                    <td>
                      {u.cikmis <= 0 ? <Rozet tur="b-warn">Depoda, rafa kaldırılmadı</Rozet> : u.isVar <= 0 ? <Rozet tur="b-mute">Depoda yok</Rozet> : <><Rozet tur="b-warn">{miktar(u.isVar)} depoda</Rozet> <Rozet tur="b-mute">{miktar(u.cikmis)} yok</Rozet></>}
                      <div className="muted small">Vega {miktar(u.vega)} · rafta {miktar(u.raf)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Durum>
        <div className="muted small" style={{ padding: '10px 4px 0' }}>
          Bekleyen = milattan beri Vega'da kabul edilen − aynı ürün için rafa kaldırılan (belgeli ya da belgesiz fark etmez) − rafa konmadan başka depoya gönderilen. Mal önce rafa konup fatura sonra girilse de toplam doğru çıkar.
        </div>
      </div>
    </>
  );
}

const gunBasi = (gunOnce) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - gunOnce);
  return d.getTime();
};
const ARALIK = [['bugun', 'Bugün', 0], ['7', 'Son 7 gün', 6], ['30', 'Son 30 gün', 29], ['milat', 'Milattan beri', null]];

const KD = {
  TAMAM: ['b-ok', 'Kaldırıldı'],
  KISMEN: ['b-info', 'Kısmen'],
  YOK: ['b-warn', 'Kaldırılmadı'],
};

/**
 * Rafa kaldırma durumu, ürün × depo: hangi ürün hangi depoda rafa kalktı, hangisi kalkmadı (sunucu `kaldirmaDurumu`).
 * Her depo ayrı sütun; seçili depo varsa yalnız o depo. Süzgeç ürünün (seçili depoysa o depodaki) durumuna göredir.
 */
export function KaldirmaDurumu() {
  const { cok, depo, ad } = useDepo();
  const { toast } = useApp();
  const [durum, setDurum] = useState('');
  const [q, setQ] = useState('');
  const { veri, hata, yukleniyor } = useVeri('/kaldirma-durumu?limit=5000', [], { enAz: 10000 });
  const depolar = useMemo(() => (veri?.ozet.depolar || []).filter((d) => !depo || d.depo === Number(depo)), [veri, depo]);
  const liste = useMemo(() => {
    const a = q.trim().toLocaleLowerCase('tr');
    return (veri?.urunler || [])
      .map((u) => {
        const hucre = u.depolar.filter((d) => !depo || d.depo === Number(depo));
        const genel = hucre.reduce((t, d) => (['TAMAM', 'KISMEN', 'YOK'].indexOf(d.durum) > ['TAMAM', 'KISMEN', 'YOK'].indexOf(t) ? d.durum : t), 'TAMAM');
        return { ...u, hucre, genel };
      })
      .filter((u) => u.hucre.length && (!durum || u.genel === durum)
        && (!a || u.urunKod.toLocaleLowerCase('tr').includes(a) || u.urunAd.toLocaleLowerCase('tr').includes(a)));
  }, [veri, q, depo, durum]);
  const ozet = veri?.ozet;
  const say = (k) => (depo ? depolar.reduce((t, d) => t + d[k.toLowerCase()], 0) : ozet?.[k.toLowerCase()] ?? 0);
  const qs = `${depo ? `depo=${depo}&` : ''}${durum ? `durum=${durum}&` : ''}q=${encodeURIComponent(q)}`;
  return (
    <>
      <div className="grid g3" style={{ marginBottom: 12 }}>
        <div className="card stat warn"><span className="k">Rafa kaldırılmamış</span><span className="v">{ozet ? miktar(say('YOK')) : '—'}</span><span className="s">ürün{depo ? ` · ${ad(depo)}` : ''}</span></div>
        <div className="card stat"><span className="k">Kısmen kaldırılmış</span><span className="v">{ozet ? miktar(say('KISMEN')) : '—'}</span><span className="s">ürün</span></div>
        <div className="card stat"><span className="k">Rafa kaldırılmış</span><span className="v">{ozet ? miktar(say('TAMAM')) : '—'}</span><span className="s">ürün</span></div>
      </div>
      <div className="card">
        <div className="toolbar">
          <Secim deger={durum} degis={setDurum} secenekler={[['', 'Hepsi'], ['YOK', 'Kaldırılmamış'], ['KISMEN', 'Kısmen'], ['TAMAM', 'Kaldırılmış']]} />
          <Ara deger={q} degis={setQ} yer="Stok kodu, ad ya da barkod" />
          <div className="grow" />
          <span className="muted">{liste.length} ürün</span>
          <Btn icon="export" onClick={() => indir(`/kaldirma-durumu.csv?${qs}`, 'rafa-kaldirma-durumu.csv').catch((e) => toast(e.message, true))}>Excel (CSV)</Btn>
        </div>
        <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={liste.length === 0 && 'Bu süzgece uyan ürün yok.'}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Ürün</th>{depolar.map((d) => <th key={d.depo}>{cok ? d.depoAd : 'Durum'}</th>)}<th>Bekleme</th></tr>
              </thead>
              <tbody>
                {liste.slice(0, 1500).map((u) => (
                  <tr key={u.productId} className="click" onClick={() => (window.location.hash = `/urun/${u.productId}`)}>
                    <td><div className="name">{u.urunAd}</div><div className="code">{u.urunKod}</div></td>
                    {depolar.map((d) => {
                      const x = u.hucre.find((h) => h.depo === d.depo);
                      return (
                        <td key={d.depo}>
                          {x ? (
                            <>
                              <Rozet tur={KD[x.durum][0]}>{KD[x.durum][1]}</Rozet>
                              <div className="muted small">{x.durum === 'TAMAM' ? `${miktar(x.gelen)} ${u.birim}` : `${miktar(x.rafa)} / ${miktar(x.gelen)} ${u.birim} · ${miktar(x.bekleyen)} bekliyor`}</div>
                            </>
                          ) : <span className="muted">—</span>}
                        </td>
                      );
                    })}
                    <td>{u.genel === 'TAMAM' ? <span className="muted">—</span> : <YasRozeti ts={u.enEski} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Durum>
        <div className="muted small" style={{ padding: '10px 4px 0' }}>
          Milattan beri bir depoya kabul edilen mal: gelen − rafa kaldırılan (belgeli ya da belgesiz). “—” o depoya bu ürün hiç gelmemiş demektir. En çok 1500 ürün gösterilir; tamamı için Excel (CSV).
        </div>
      </div>
    </>
  );
}

/** Rafa kaldırılan ürünler: belgeye bakılmaz; ürün başına rafa kaldırılan + rafsız gönderilen (sunucu `kaldirilanListe`). */
export function KaldirilanUrunler() {
  const { cok, depo } = useDepo();
  const [q, setQ] = useState('');
  const [aralik, setAralik] = useState('7');
  const gun = ARALIK.find((x) => x[0] === aralik)[2];
  const bas = gun === null ? '' : String(gunBasi(gun));
  const { veri, hata, yukleniyor } = useVeri(`/kaldirilan?limit=5000${bas ? `&bas=${bas}` : ''}`, [bas], { enAz: 10000 });
  const liste = useMemo(() => {
    const a = q.trim().toLocaleLowerCase('tr');
    return (veri?.urunler || []).filter((u) => (!depo || u.depo === Number(depo))
      && (!a || u.urunKod.toLocaleLowerCase('tr').includes(a) || u.urunAd.toLocaleLowerCase('tr').includes(a)));
  }, [veri, q, depo]);
  return (
    <>
      <div className="card">
        <div className="toolbar">
          <Secim deger={aralik} degis={setAralik} secenekler={ARALIK.map(([k, etiket]) => [k, etiket])} />
          <Ara deger={q} degis={setQ} yer="Stok kodu ya da ürün adı" />
          <div className="grow" />
          <span className="muted">{liste.length} ürün</span>
        </div>
        <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={liste.length === 0 && 'Bu aralıkta rafa kaldırılan ürün yok.'}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Ürün</th>{cok && !depo && <th>Depo</th>}<th className="num">Rafa kaldırılan</th><th className="num">Rafsız gönderilen</th><th>Raf</th><th>Kim</th><th>Son</th></tr>
              </thead>
              <tbody>
                {liste.map((u) => (
                  <tr key={`${u.depo}|${u.productId}`} className="click" onClick={() => (window.location.hash = `/urun/${u.productId}`)}>
                    <td><div className="name">{u.urunAd}</div><div className="code">{u.urunKod}</div></td>
                    {cok && !depo && <td>{u.depoAd}</td>}
                    <td className="num"><b>{miktar(u.rafa)}</b> <span className="muted small">{u.birim}</span>{u.kayit > 1 && <div className="muted small">{u.kayit} kez</div>}</td>
                    <td className="num">{u.rafsizGiden ? miktar(u.rafsizGiden) : <span className="muted">—</span>}</td>
                    <td className="mono small" style={{ whiteSpace: 'nowrap' }}>{u.raflar.slice(0, 3).join(', ')}{u.raflar.length > 3 ? ` +${u.raflar.length - 3}` : ''}</td>
                    <td className="muted small">{u.kisiler.join(', ')}</td>
                    <td className="muted">{tarihSaat(u.son)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Durum>
        <div className="muted small" style={{ padding: '10px 4px 0' }}>
          Belgeye bakılmaz: terminalden rafa kaldırılan her ürün burada görünür (geri alınanlar hariç). Rafsız gönderilen mal rafa konmadan başka depoya gittiği için bu depoda rafa bekleyenden düşer.
        </div>
      </div>
    </>
  );
}

export default function Kabul() {
  const [sekme, setSekme] = useState('urun');
  const [yer, setYer] = useState(ilkYer);
  const [durum, setDurum] = useState('tumu');
  const [tur, setTur] = useState('hepsi');
  const [q, setQ] = useState('');
  const { cok, depo, setDepo, ad } = useDepo();
  const { durum: sunucuDurum } = useApp();
  // Bütün depolar alınır, seçili depo burada süzülür: menüdeki sayı bütün depoları sayıyor; seçili depoda belge
  // yokken liste boş kalıp sayıyla çelişmesin, başka depodaki belge söylensin.
  const { veri, hata, yukleniyor } = useVeri(`/kabul?durum=${durum}`, [durum]);
  const { liste, baska } = useMemo(() => {
    const a = q.trim().toLocaleUpperCase('tr');
    const ara = (veri || []).filter((b) => (!a || b.docNo.toLocaleUpperCase('tr').includes(a) || b.supplier.toLocaleUpperCase('tr').includes(a))
      && (tur === 'hepsi' || (tur === 'depo' ? depoArasi(b) : !depoArasi(b))));
    const secili = ara.filter((b) => !depo || b.depo === Number(depo));
    return { liste: secili, baska: ara.length - secili.length };
  }, [veri, q, depo, tur]);
  const milat = sunucuDurum?.kabulBaslangic ? new Date(`${sunucuDurum.kabulBaslangic}T00:00:00`).toLocaleDateString('tr-TR') : '';
  return (
    <>
      <SayfaBaslik baslik="Mal kabul" alt={`Vega alış belgeleri${milat ? ` · ${milat} ve sonrası` : ''}`} />
      <Sekmeler sekmeler={[['urun', 'Bekleyen ürünler'], ['durum', 'Depo durumu'], ['kalkan', 'Rafa kaldırılanlar'], ['belge', 'Belgeler']]} deger={sekme} degis={setSekme} />
      {sekme === 'urun' ? <BekleyenUrunler yer={yer} setYer={setYer} /> : sekme === 'durum' ? <KaldirmaDurumu /> : sekme === 'kalkan' ? <KaldirilanUrunler /> : (
        <div className="card">
          <div className="toolbar">
            <Secim deger={durum} degis={setDurum} secenekler={[['tumu', 'Tümü'], ['acik', 'Rafa kalkmamış'], ['kapali', 'Rafa kalkmış']]} />
            <Secim deger={tur} degis={setTur} secenekler={[['hepsi', 'Tüm belgeler'], ['alis', 'Alış'], ['depo', 'Depolar arası']]} />
            <Ara deger={q} degis={setQ} yer="Belge no ya da tedarikçi" />
            <div className="grow" />
            <span className="muted">{liste.length} belge</span>
          </div>
          {baska > 0 && (
            <div className="notice info" style={{ margin: '0 0 12px', alignItems: 'center' }}>
              <Icon name="package" />
              <p style={{ flex: 1 }}>{ad(depo)} dışındaki depolarda {baska} belge daha var.</p>
              <Btn onClick={() => setDepo('')}>Bütün depoları göster</Btn>
            </div>
          )}
          <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={liste.length === 0 && "Bu listede belge yok. Vega'da kabul tarihi Ayarlar › Mal kabul başlangıcından eski olanlar gelmez."}>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr><th>Tarih</th>{cok && !depo && <th>Depo</th>}<th>Belge</th><th>Tür</th><th>Tedarikçi</th><th className="num">Kalem</th><th className="num">Kalan</th><th /></tr>
                </thead>
                <tbody>
                  {liste.map((b) => (
                    <tr key={b.id} className="click" onClick={() => (window.location.hash = `/kabul/${encodeURIComponent(b.id)}`)}>
                      <td className="muted">{b.date}</td>
                      {cok && !depo && <td>{b.depoAd}</td>}
                      <td className="mono">{b.docNo}</td>
                      <td className="muted">{depoArasi(b) ? <Rozet tur="b-info">{b.tur}</Rozet> : b.tur}</td>
                      <td>{b.supplier || '—'}</td>
                      <td className="num">{b.biten}/{b.kalemSayisi}</td>
                      <td className="num">{miktar(b.kalan)}</td>
                      <td><RafDurumu b={b} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Durum>
          <div className="muted small" style={{ padding: '10px 4px 0' }}>
            Terminal malı belgeye bakmadan rafa kaldırır; kaldırılan miktar ürün bazında en eski belgeden başlayarak belgelere yazılır. Asıl bekleyen mal "Bekleyen ürünler" sekmesinde ürün bazlı hesaplanır.
          </div>
        </div>
      )}
    </>
  );
}

export function KabulDetay({ id }) {
  const { toast } = useApp();
  const { veri: b, hata, yukleniyor, yukle } = useVeri(`/kabul/${encodeURIComponent(id)}`);
  const [sor, onayPenceresi] = useOnay();
  const kapatAc = async (kapat) => {
    if (kapat && !(await sor('Belge kapatılsın mı?', 'Kalan satırlar terminalde görünmez ve "rafa kaldırılacak" sayılmaz. Mal rafa kaldırılmadan başka yere konduysa kullanın. Sonra yeniden açılabilir.', { tamam: 'Kapat' }))) return;
    try {
      await api(`/kabul/${encodeURIComponent(id)}/${kapat ? 'kapat' : 'ac'}`, { method: 'POST', body: {} });
      toast(kapat ? 'Belge kapatıldı' : 'Belge yeniden açıldı');
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  return (
    <Durum yukleniyor={yukleniyor && !b} hata={hata}>
      {b && (
        <>
          <SayfaBaslik baslik={<span className="mono">{b.docNo}</span>} alt={`${b.depoAd} deposu · ${b.tur} · ${b.date} · ${b.supplier || 'tedarikçi yok'}`} geri={['/kabul', 'Mal kabul']}>
            {b.elleKapali ? <Btn icon="refresh" onClick={() => kapatAc(false)}>Yeniden aç</Btn> : b.acik ? <Btn icon="x" onClick={() => kapatAc(true)}>Elle kapat</Btn> : null}
          </SayfaBaslik>
          <div className="card" style={{ marginBottom: 14 }}>
            <div className="card-head"><h2>Satırlar</h2><div className="grow" /><span className="muted">{b.biten}/{b.kalemSayisi} tamam · kalan {miktar(b.kalan)}</span></div>
            <table className="tbl">
              <thead><tr><th>Ürün</th><th className="num">Kabul</th><th className="num">Rafa kaldırılan</th><th className="num">Kalan</th><th>İlerleme</th></tr></thead>
              <tbody>
                {b.lines.map((l) => (
                  <tr key={l.id} className="click" onClick={() => (window.location.hash = `/urun/${l.productId}`)}>
                    <td><div className="name">{l.urunAd}</div><div className="code">{l.urunKod}</div></td>
                    <td className="num">{miktar(l.accepted)} <span className="muted small">{l.unit}</span></td>
                    <td className="num">{miktar(l.shelved)}</td>
                    <td className="num">{miktar(Math.max(0, l.accepted - l.shelved))}</td>
                    <td style={{ width: 140 }}><Ilerleme oran={l.accepted ? l.shelved / l.accepted : 0} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card">
            <div className="card-head"><Icon name="history" /><h2>Rafa kaldırma kayıtları</h2></div>
            {b.hareketler.length === 0 ? (
              <div className="empty">Bu belgeden henüz rafa kaldırma yok.</div>
            ) : (
              <table className="tbl">
                <thead><tr><th>Zaman</th><th>Ürün</th><th>Raf</th><th className="num">Miktar</th><th>Kim</th></tr></thead>
                <tbody>
                  {b.hareketler.map((h) => (
                    <tr key={h.id}>
                      <td className="muted">{tarihSaat(h.ts)}</td>
                      <td><div className="name">{h.urunAd}</div><div className="code">{h.urunKod}</div></td>
                      <td className="mono"><a href={`#/raf/${h.depo}/${encodeURIComponent(h.shelf)}`}>{h.shelf}</a></td>
                      <td className="num">{miktar(h.delta)}</td>
                      <td className="muted">{h.user} · {h.device}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {onayPenceresi}
        </>
      )}
    </Durum>
  );
}

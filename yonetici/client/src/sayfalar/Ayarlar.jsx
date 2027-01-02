import React, { useEffect, useState } from 'react';
import { Alan, api, Btn, GomuluCtx, Icon, miktar, Rozet, SayfaBaslik, tarihSaat, useApp, useOnay, useVeri } from '../lib.jsx';
import Bekleme from './Bekleme.jsx';
import VegaDurum from './VegaDurum.jsx';

const TURLER = [
  ['20', 'Alış faturası (20)'],
  ['26', 'Alış irsaliyesi (26)'],
  ['32', 'Stok giriş fişi (32)'],
  ['D37', 'Depolar arası transfer — giren depoda'],
  ['D129', 'Depo gönderiminin kabulü — alan şubede'],
];

/** İşaretli bilinen türler + elle yazılan diğer IZAHAT numaraları. */
function kabulGovde(k) {
  const bilinen = k.izahat.filter((x) => TURLER.some(([t]) => t === x));
  const diger = k.ekTur === undefined ? k.izahat.filter((x) => !bilinen.includes(x)) : k.ekTur.split(/[^\d]+/).filter(Boolean);
  return { izahat: [...new Set([...bilinen, ...diger])], baslangic: k.baslangic, gun: Number(k.gun) || 0 };
}

function Bolum({ ikon, baslik, aciklama, children, alt }) {
  return (
    <div className="card">
      <div className="card-head"><Icon name={ikon} /><h2>{baslik}</h2></div>
      <div className="card-pad stack">
        {aciklama && <p className="muted" style={{ margin: 0 }}>{aciklama}</p>}
        {children}
      </div>
      {alt && <div className="modal-foot" style={{ justifyContent: 'flex-start' }}>{alt}</div>}
    </div>
  );
}


const bosDepo = (x) => (x === null || x === undefined ? '' : String(x));

const SORUNLU = ['FIS_YOK', 'SATIR_FARKLI', 'STOK_TUTMUYOR', 'PROGRAMDA_YOK'];

/** Son yedek alınırken yapılan karşılaştırma: programın yazdığı fişler ile Vega'nın o anki kayıtları. */
function VegaKarsilastirma({ son }) {
  if (!son) return null;
  const say = (x) => (x === null || x === undefined ? '' : miktar(x));
  return (
    <Bolum ikon="database" baslik="Vega ile karşılaştırma"
      aciklama="Yedek alınırken programın Vega'ya yazdığı her satır yeniden kontrol edilir: fiş duruyor mu, miktarı aynı mı, sonraki satış ve girişlerle birlikte bugünkü stok tutuyor mu.">
      {son.hata ? (
        <div><Rozet tur="b-err">Yapılamadı</Rozet> {tarihSaat(son.at)} · {son.hata}. Program verisi yedekte duruyor; Vega'ya ulaşılınca yeniden yedek alın.</div>
      ) : (
        <>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {son.sorun > 0 ? <Rozet tur="b-err">{son.sorun} sorun</Rozet> : <Rozet tur="b-ok">Sorun yok</Rozet>}
            {son.bak > 0 && <Rozet tur="b-warn">{son.bak} satıra bakın</Rozet>}
            <span className="small muted">{tarihSaat(son.at)} · {miktar(son.satir)} fiş satırı, {miktar(son.urun)} ürün, {miktar(son.transfer)} transfer fişi</span>
          </div>
          {son.satirlar.length > 0 && (
            <div className="tbl-scroll" style={{ maxHeight: 360, border: '1px solid var(--line-soft)', borderRadius: 8 }}>
              <table className="tbl dar">
                <thead><tr><th>Ürün</th><th>Sonuç</th><th className="num">Sayılan</th><th className="num">Yazılan</th><th className="num">Beklenen</th><th className="num">Vega</th></tr></thead>
                <tbody>
                  {son.satirlar.map((x, i) => (
                    <tr key={i}>
                      <td style={{ whiteSpace: 'nowrap' }}><div className="mono small">{x.kod || '—'}</div><div className="small muted">{x.kaynak} · {x.belge_no}</div></td>
                      <td style={{ whiteSpace: 'normal' }}><Rozet tur={SORUNLU.includes(x.durum) ? 'b-err' : 'b-warn'}>{x.durumAd}</Rozet><div className="small muted">{x.aciklama}</div></td>
                      <td className="num">{say(x.sayilan)}</td><td className="num">{say(x.hedef)}</td><td className="num">{say(x.beklenen)}</td><td className="num">{say(x.vega)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {son.fazla > 0 && <div className="small muted">{son.fazla} satır daha var; hepsi yedek dosyasındaki vy_denetim tablosunda.</div>}
        </>
      )}
    </Bolum>
  );
}

/** Depolar arası transfer: terminalden Vega'ya depo gönderim (128) ve kabul (129) fişi yazma. */
function TransferAyari({ a, kaydet }) {
  const { veri } = useVeri('/transfer');
  const [t, setT] = useState({ aktif: false, yoldaDepo: '', userno: '', onek: 'A', gun: 45, ...(a.transfer || {}) });
  const [cift, setCift] = useState(() => [bosDepo(a.transfer?.cift?.[0]), bosDepo(a.transfer?.cift?.[1])]);
  const d = (k) => (e) => setT((x) => ({ ...x, [k]: e.target.value }));
  const depolar = veri?.depolar || [];
  const bos = (x) => (x === null || x === undefined ? '' : String(x));
  // Ayardaki null ('otomatik' / boş) Number(null) = 0 olup sunucuda geçersiz sayılmasın.
  const sayi = (x) => (x === '' || x === null || x === undefined ? null : Number(x));
  const ciftGecerli = cift[0] !== '' && cift[1] !== '' && cift[0] !== cift[1];
  const ciftSec = (i) => (e) => setCift((c) => c.map((x, j) => (j === i ? e.target.value : x)));
  return (
    <Bolum ikon="truck" baslik="Depolar arası transfer" aciklama="Terminalden depoya gönder ve gönderim kabul: program Vega'ya depo gönderim fişi (128) ve gönderim kabul fişi (129) yazar. Kabulde gelmeyen mal kayıtlı kalır (Depo transferi sayfası)."
      alt={<Btn kind="primary" onClick={() => kaydet({ transfer: { aktif: Boolean(t.aktif), yoldaDepo: sayi(t.yoldaDepo), userno: sayi(t.userno), onek: t.onek, gun: Number(t.gun) || 45, cift: ciftGecerli ? cift.map(Number) : [] } }, 'Transfer ayarı kaydedildi')}>Kaydet</Btn>}>
      <label className="check"><input type="checkbox" checked={Boolean(t.aktif)} onChange={(e) => setT((x) => ({ ...x, aktif: e.target.checked }))} /><span><b>Depolar arası transfer açık</b><br /><span className="muted small">Kapalıyken terminalde "Depoya Gönder" ve "Gönderim Kabul" görünmez. Önce Vega kopyasında denenmelidir.</span></span></label>
      <div className="grid g2">
        <Alan etiket="Transfer yapılacak 1. depo" ipucu="Terminal çıkış deposunu bu iki depodan sorar (Ortaş: Merkez)">
          <select className="inp" value={cift[0]} onChange={ciftSec(0)}>
            <option value="">Seçilmedi</option>
            {depolar.map((x) => <option key={x.ind} value={x.ind}>{x.ad}</option>)}
          </select>
        </Alan>
        <Alan etiket="Transfer yapılacak 2. depo" ipucu="Varış, çıkışın karşısındaki depodur (Ortaş: Toybelen)">
          <select className="inp" value={cift[1]} onChange={ciftSec(1)}>
            <option value="">Seçilmedi</option>
            {depolar.map((x) => <option key={x.ind} value={x.ind}>{x.ad}</option>)}
          </select>
        </Alan>
        {t.aktif && !ciftGecerli && <div className="notice warn" style={{ gridColumn: '1 / -1' }}><Icon name="warning" /><p>Transfer açıkken birbirinden farklı iki depo seçilmeli; seçilmezse terminalde transfer görünmez ve gelen işlemler reddedilir. Sunucu bu iki depo dışındaki gönderim ve kabulü reddeder, Vega'dan da yalnız bu çifti okur.</p></div>}
        <Alan etiket="Yoldaki depo" ipucu="Mal gönderimle kabul arasında bu depoda durur (Ortaş: TRANSFER)">
          <select className="inp" value={bos(t.yoldaDepo)} onChange={d('yoldaDepo')}>
            <option value="">{veri?.yolda ? `Otomatik: ${veri.yoldaAd}` : 'Otomatik (adı TRANSFER olan depo)'}</option>
            {depolar.map((x) => <option key={x.ind} value={x.ind}>{x.ad}</option>)}
          </select>
        </Alan>
        <Alan etiket="Belge no öneki" ipucu="Vega'daki seri: A0000575"><input className="inp mono" value={t.onek || ''} onChange={(e) => setT((x) => ({ ...x, onek: e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) }))} /></Alan>
        <Alan etiket="Vega kullanıcı no (USERNO)" ipucu="Boşsa aynı türde en çok kullanılan"><input className="inp mono" value={bos(t.userno)} onChange={(e) => setT((x) => ({ ...x, userno: e.target.value.replace(/D/g, '') }))} /></Alan>
        <Alan etiket="Açık gönderim süresi (gün)" ipucu="Kabul bekleyen gönderim için kaç gün geriye bakılır"><input className="inp mono" value={bos(t.gun)} onChange={(e) => setT((x) => ({ ...x, gun: e.target.value.replace(/D/g, '') }))} /></Alan>
      </div>
    </Bolum>
  );
}

function VegaAyari({ a, kaydet }) {
  const { toast } = useApp();
  const [v, setV] = useState({ ...a.vega, password: '' });
  const [firmalar, setFirmalar] = useState(null);
  const [donemler, setDonemler] = useState([]);
  const [depolar, setDepolar] = useState([]);
  const [mesgul, setMesgul] = useState('');
  const d = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const govde = () => ({ ...v, ...(v.password ? {} : { password: undefined }) });
  // Varsayılan depo yalnız kullanılan depolardan seçilir (hiçbiri seçili değilse hepsi).
  const kullanilan = (v.depolar || []).length ? depolar.filter((x) => v.depolar.map(Number).includes(x.ind)) : depolar;

  const yukleFirma = async (firma, sessiz) => {
    if (!firma) return;
    try {
      const [dn, dp] = await Promise.all([
        api('/vega/donemler', { method: 'POST', body: { ...govde(), firma } }),
        api('/vega/depolar', { method: 'POST', body: { ...govde(), firma } }),
      ]);
      setDonemler(dn);
      setDepolar(dp);
    } catch (e) {
      if (!sessiz) toast(e.message, true);
    }
  };

  useEffect(() => {
    if (a.vega.firma) {
      api('/vega/firmalar', { method: 'POST', body: {} }).then(setFirmalar).catch(() => {});
      yukleFirma(a.vega.firma, true);
    }
  }, []);

  const dene = async () => {
    setMesgul('dene');
    try {
      const r = await api('/vega/dene', { method: 'POST', body: govde() });
      setFirmalar(r.firmalar);
      toast(`Bağlantı tamam · ${r.firmalar.length} firma`);
      if (r.firmalar.length === 1 && !v.firma) {
        setV((x) => ({ ...x, firma: r.firmalar[0].ind }));
        yukleFirma(r.firmalar[0].ind);
      }
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul('');
    }
  };

  const sec = (firma) => {
    setV((x) => ({ ...x, firma: Number(firma) || null, donem: null, depo: null }));
    setDonemler([]);
    setDepolar([]);
    yukleFirma(Number(firma));
  };

  const kaydetVega = async () => {
    setMesgul('kaydet');
    await kaydet({ vega: { ...govde(), firma: v.firma ? Number(v.firma) : null, donem: v.donem ? Number(v.donem) : null, depo: v.depo ? Number(v.depo) : null, depolar: (v.depolar || []).map(Number), sayimDepolar: (v.sayimDepolar || []).map(Number) } });
    setMesgul('');
  };

  return (
    <Bolum
      ikon="database"
      baslik="Vega bağlantısı"
      aciklama="Ürünler, stok ve mal kabul belgeleri buradan okunur. Onaylanan sayım fişleri buraya yazılır."
      alt={<><Btn icon="refresh" busy={mesgul === 'dene'} onClick={dene}>Bağlantıyı dene</Btn><Btn kind="primary" busy={mesgul === 'kaydet'} onClick={kaydetVega} disabled={!v.firma}>Kaydet</Btn></>}
    >
      <div className="grid g3">
        <Alan etiket="SQL Server" ipucu="Örnek: SUNUCU\SQLEXPRESS ya da 192.168.1.10"><input className="inp mono" value={v.server || ''} onChange={d('server')} /></Alan>
        <Alan etiket="Port" ipucu="Boş: 1433 ya da adlandırılmış örnek"><input className="inp mono" value={v.port || ''} onChange={d('port')} /></Alan>
        <Alan etiket="Veritabanı"><input className="inp mono" value={v.database || ''} onChange={d('database')} /></Alan>
        <Alan etiket="Kullanıcı"><input className="inp mono" value={v.user || ''} onChange={d('user')} /></Alan>
        <Alan etiket="Parola" ipucu={a.vega.hasPassword ? 'Kayıtlı; değiştirmek için yazın' : ''}><input className="inp" type="password" value={v.password} onChange={d('password')} placeholder={a.vega.hasPassword ? '••••••' : ''} /></Alan>
      </div>
      <div className="grid g3">
        <Alan etiket="Firma">
          <select className="inp" value={v.firma || ''} onChange={(e) => sec(e.target.value)}>
            <option value="">{firmalar ? 'Seçin' : 'Önce bağlantıyı deneyin'}</option>
            {(firmalar || (v.firma ? [{ ind: v.firma, ad: `F${String(v.firma).padStart(4, '0')}` }] : [])).map((f) => <option key={f.ind} value={f.ind}>F{String(f.ind).padStart(4, '0')} · {f.ad}</option>)}
          </select>
        </Alan>
        <Alan etiket="Dönem" ipucu="Otomatik kalsın: yıl değişince yeni döneme geçer, devri girilmeyen ürünü eski yılın bakiyesiyle okur">
          <select className="inp" value={v.donem || ''} onChange={(e) => setV((x) => ({ ...x, donem: e.target.value ? Number(e.target.value) : null }))}>
            <option value="">Otomatik (bu yıl)</option>
            {donemler.map((x) => <option key={x.ind} value={x.ind}>D{String(x.ind).padStart(4, '0')} · {x.yil}</option>)}
          </select>
        </Alan>
        <Alan etiket="Varsayılan depo" ipucu="Terminal ilk açılışta bu depoda başlar; terminalden değiştirilebilir">
          <select className="inp" value={v.depo || ''} onChange={(e) => setV((x) => ({ ...x, depo: Number(e.target.value) || null }))}>
            <option value="">İlk depo</option>
            {(depolar.length ? kullanilan.filter((x) => !(v.sayimDepolar || []).map(Number).includes(x.ind)) : v.depo ? [{ ind: v.depo, ad: String(v.depo) }] : []).map((x) => <option key={x.ind} value={x.ind}>{x.ad} ({x.ind})</option>)}
          </select>
        </Alan>
      </div>
      {depolar.length > 1 && (
        <Alan etiket="Kullanılan depolar" ipucu="Hiçbiri seçilmezse firmanın bütün depoları. Mal kabul belgeleri, stok ve raflar yalnız seçili depolardan gelir.">
          <div className="chip-list" style={{ maxHeight: 140, overflow: 'auto', gap: 10 }}>
            {depolar.map((x) => {
              const secili = (v.depolar || []).map(Number).includes(x.ind);
              return (
                <label key={x.ind} className="check" style={{ minWidth: 180 }}>
                  <input type="checkbox" checked={secili} onChange={() => setV((y) => {
                    const yeni = secili ? (y.depolar || []).filter((d) => Number(d) !== x.ind) : [...(y.depolar || []), x.ind];
                    // Varsayılan depo kullanılanlardan çıkarsa sunucu sessizce ilk depoyu alırdı; seçimi boşalt.
                    const depo = !yeni.length || yeni.map(Number).includes(Number(y.depo)) ? y.depo : null;
                    // Kullanılmayan depo "yalnız sayım" listesinde de kalmaz.
                    const sayimDepolar = (y.sayimDepolar || []).map(Number).filter((d) => !yeni.length || yeni.map(Number).includes(d));
                    return { ...y, depolar: yeni, depo, sayimDepolar };
                  })} />
                  <span>{x.ad} <span className="muted small">({x.ind})</span></span>
                </label>
              );
            })}
          </div>
        </Alan>
      )}
      {kullanilan.length > 1 && (
        <Alan etiket="Yalnız sayım yapılan depolar" ipucu="Sayımda ve terminalde seçilir, Vega stoku okunur; ama mal kabul belgesi ve rafa bekleyen çıkmaz, rafları stok kartının raf adresine (KOD10) yazılmaz, B2B raf listesi kopyalanmaz. Ortaş: ZİNCİRDEPO.">
          <div className="chip-list" style={{ maxHeight: 140, overflow: 'auto', gap: 10 }}>
            {kullanilan.map((x) => {
              const varsayilan = Number(v.depo) === x.ind;
              // Bekleme depolarının hedefi (Merkez) yalnız sayım olamaz; eski kayıtta işaretliyse sunucu yok sayar, burada da boş görünür.
              const hedef = Boolean(a.bekleme?.aktif) && Number(a.bekleme?.hedef) === x.ind;
              const secili = !hedef && (v.sayimDepolar || []).map(Number).includes(x.ind);
              return (
                <label key={x.ind} className="check" style={{ minWidth: 180 }} title={hedef ? 'Bekleme depolarının hedefi yalnız sayım olamaz' : varsayilan ? 'Varsayılan depo yalnız sayım olamaz' : ''}>
                  <input type="checkbox" checked={secili} disabled={hedef || (varsayilan && !secili)} onChange={() => setV((y) => ({
                    ...y,
                    sayimDepolar: secili ? (y.sayimDepolar || []).filter((d) => Number(d) !== x.ind) : [...(y.sayimDepolar || []), x.ind],
                  }))} />
                  <span>{x.ad} <span className="muted small">({x.ind})</span></span>
                </label>
              );
            })}
          </div>
        </Alan>
      )}
    </Bolum>
  );
}

function EtiketAyari({ a, kaydet }) {
  const { toast } = useApp();
  const [e, setE] = useState({ ...a.etiket });
  const [bilgi, setBilgi] = useState(null);
  const [yazicilar, setYazicilar] = useState([]);
  const [mesgul, setMesgul] = useState(false);
  useEffect(() => {
    api('/etiket/bicimler').then(setBilgi).catch(() => {});
    api('/yazicilar').then(setYazicilar).catch(() => {});
  }, []);
  const deneme = async () => {
    setMesgul(true);
    try {
      await kaydet({ etiket: e }, 'Etiket ayarı kaydedildi');
      const r = await api('/etiket/yazdir', { method: 'POST', body: { tur: 'raf', kodlar: ['DENEME-01'], bicim: e.rafBicim, yazici: e.yazici } });
      toast(`Deneme etiketi ${r.yazici} yazıcısına gönderildi`);
    } catch (er) {
      toast(er.message, true);
    } finally {
      setMesgul(false);
    }
  };
  return (
    <Bolum
      ikon="printer"
      baslik="Etiket yazıcısı"
      aciklama="Bu bilgisayara bağlı etiket yazıcısı. Yönetim ekranından ve terminallerden (Ürün Sorgu / Raf Sorgu › Etiket bas) istenen etiketler buradan çıkar. Toybelen köprüsünde yerel yazıcı açıksa oradaki terminallerin etiketi köprü bilgisayarından çıkar."
      alt={<><Btn kind="primary" onClick={() => kaydet({ etiket: e }, 'Etiket ayarı kaydedildi')}>Kaydet</Btn>{bilgi?.yazdirabilir && <Btn icon="printer" busy={mesgul} onClick={deneme}>Deneme etiketi bas</Btn>}</>}
    >
      {!bilgi?.yazdirabilir && <div className="notice warn"><Icon name="warning" /><p>Yazıcıya yalnız masaüstü programı basabilir (şu an tarayıcıdan/geliştirme sunucusundan açık).</p></div>}
      <div className="grid g3">
        <Alan etiket="Yazıcı">
          <select className="inp" value={e.yazici || ''} onChange={(x) => setE({ ...e, yazici: x.target.value })}>
            <option value="">Windows varsayılanı</option>
            {yazicilar.map((y) => <option key={y.ad} value={y.ad}>{y.ad}{y.varsayilan ? ' (varsayılan)' : ''}</option>)}
          </select>
        </Alan>
        <Alan etiket="Ürün etiketi boyutu">
          <select className="inp" value={e.urunBicim} onChange={(x) => setE({ ...e, urunBicim: x.target.value })}>
            {(bilgi?.bicimler || []).map((b) => <option key={b.kod} value={b.kod}>{b.ad}</option>)}
          </select>
        </Alan>
        <Alan etiket="Raf etiketi boyutu">
          <select className="inp" value={e.rafBicim} onChange={(x) => setE({ ...e, rafBicim: x.target.value })}>
            {(bilgi?.bicimler || []).map((b) => <option key={b.kod} value={b.kod}>{b.ad}</option>)}
          </select>
        </Alan>
      </div>
      <label className="check"><input type="checkbox" checked={e.rafGoster !== false} onChange={(x) => setE({ ...e, rafGoster: x.target.checked })} /><span><b>Ürün etiketine rafını yaz</b><br /><span className="muted small">Ürünün en çok bulunduğu raf etiketin köşesine basılır.</span></span></label>
    </Bolum>
  );
}

/** Sol listedeki kategoriler; bir seferde yalnız biri gösterilir (#/ayarlar/<kategori>). */
const KATEGORILER = [
  ['kaynak', 'Veri kaynağı ve bağlantı'],
  ['kabul', 'Mal kabul'],
  ['raflar', 'Raflar ve adresler'],
  ['transfer', 'Transfer'],
  ['siparis', 'Sipariş hazırlama'],
  ['bekleme', 'Bekleme depoları'],
  ['terminal', 'Terminal kolaylıkları'],
  ['etiket', 'Etiket'],
  ['yedek', 'Yedek'],
  ['genel', 'Genel'],
];

export default function Ayarlar({ kategori = '' }) {
  const { toast, durum, yenile } = useApp();
  const { veri: a, yukle } = useVeri('/ayarlar');
  const yedekler = useVeri('/yedekler');
  const yedekVega = useVeri('/yedek-vega');
  const [taslak, setTaslak] = useState(null);
  const [parola, setParola] = useState('');
  const [fis, setFis] = useState(null);
  const [acilis, setAcilis] = useState(null);
  const [mesgul, setMesgul] = useState('');
  const [sor, onayPenceresi] = useOnay();

  useEffect(() => {
    // Yalnız ilk yüklemede: bir bölüm kaydedilince diğer bölümlerdeki kaydedilmemiş değişiklik silinmesin.
    if (a) setTaslak((t) => t || { kabul: { ...a.kabul }, rafAdresi: { alan: '', depo: null, ...a.rafAdresi }, urun: { ...a.urun }, sayim: { ...a.sayim }, terminal: { sonRaflar: true, cerceve: true, kodGevsek: true, ...a.terminal }, siparis: { aktif: true, onekler: ['BYS-'], gun: 30, kismiDahil: false, secimli: true, notKelime: 'TERMİNAL', ...a.siparis, onekMetin: (a.siparis?.onekler || ['BYS-']).join(', ') }, yedek: { ...a.yedek }, port: a.port, yenileme: a.yenileme });
  }, [a]);
  useEffect(() => {
    api('/vega/fis-varsayilan').then(setFis).catch(() => {});
    window.masaustu?.acilistaBaslat?.().then(setAcilis).catch(() => {});
  }, []);

  const kaydet = async (govde, mesaj = 'Ayarlar kaydedildi') => {
    try {
      const r = await api('/ayarlar', { method: 'PUT', body: govde });
      toast(r.portDegisti ? 'Kaydedildi. Port değişikliği program yeniden açılınca geçerli olur.' : mesaj);
      yukle();
      yenile();
      return true;
    } catch (e) {
      toast(e.message, true);
      return false;
    }
  };

  if (!a || !taslak) return null;
  const t = taslak;
  const setT = (yol, deger) => setTaslak((x) => {
    const n = JSON.parse(JSON.stringify(x));
    const p = yol.split('.');
    let o = n;
    for (const k of p.slice(0, -1)) o = o[k];
    o[p.at(-1)] = deger;
    return n;
  });
  const tur = (k) => {
    const s = new Set(t.kabul.izahat);
    s.has(k) ? s.delete(k) : s.add(k);
    setT('kabul.izahat', [...s]);
  };

  const yedekAl = async () => {
    setMesgul('yedek');
    try {
      const r = await api('/yedek', { method: 'POST' });
      toast(r.vega?.hata ? `Yedek alındı, Vega kayıtları eklenemedi: ${r.vega.hata}` : `Yedek alındı: ${r.ad}`, Boolean(r.vega?.hata));
      yedekler.yukle();
      yedekVega.yukle();
    } catch (e) {
      toast(e.message, true);
    } finally {
      setMesgul('');
    }
  };
  const klasor = (ne) => api('/klasor', { method: 'POST', body: { ne } }).catch((e) => toast(e.message, true));

  const kat = KATEGORILER.some(([k]) => k === kategori) ? kategori : 'kaynak';
  return (
    <>
      <SayfaBaslik baslik="Ayarlar" />
      {onayPenceresi}
      <div className="rapor-duzen">
        <nav className="card rapor-katalog no-print">
          {KATEGORILER.map(([k, ad]) => (
            <a key={k} href={`#/ayarlar/${k}`} className={k === kat ? 'on' : ''}>{ad}</a>
          ))}
        </nav>
        <div className="stack">
          {kat === 'kaynak' && (
            <>
              <VegaDurum />
        <VegaAyari a={a} kaydet={(g) => kaydet(g, 'Vega ayarı kaydedildi, veri okunuyor')} />
          <Bolum ikon="mobile" baslik="Terminaldeki ürün listesi" aciklama="Terminal internetsiz çalışmak için ürün listesini saklar. Liste küçük olursa eşitleme hızlı olur."
            alt={<Btn kind="primary" onClick={() => kaydet({ urun: t.urun })}>Kaydet</Btn>}>
            <label className="check"><input type="radio" name="kapsam" checked={t.urun.kapsam === 'aktif'} onChange={() => setT('urun.kapsam', 'aktif')} />
              <span><b>Kullanılan kartlar</b><br /><span className="muted small">Depoda stoğu olan, son {t.urun.gun} günde hareket gören, rafta ya da açık belgede olan kartlar.</span></span></label>
            {t.urun.kapsam === 'aktif' && (
              <Alan etiket="Hareket süresi (gün)"><input className="inp mono" style={{ width: 120 }} value={t.urun.gun} onChange={(e) => setT('urun.gun', e.target.value.replace(/\D/g, ''))} /></Alan>
            )}
            <label className="check"><input type="radio" name="kapsam" checked={t.urun.kapsam === 'tum'} onChange={() => setT('urun.kapsam', 'tum')} />
              <span><b>Tüm kartlar</b><br /><span className="muted small">{durum?.vega.urun ? `${durum.vega.urun.toLocaleString('tr-TR')} kart` : ''} — eski terminallerde yavaşlayabilir.</span></span></label>
          </Bolum>
          <Bolum ikon="count" baslik="Vega'ya yazılan sayım fişi" aciklama="Onaylanan sayım Vega'ya sayım fişi olarak yazılırken fişin üst bilgisi. Boş bırakılan alan Vega'daki mevcut belgelerden kendiliğinden okunur; çoğu firmada boş bırakılır."
            alt={<Btn kind="primary" onClick={() => kaydet({ sayim: t.sayim })}>Kaydet</Btn>}>
            <div className="grid g2">
              <Alan etiket="Belge no öneki" ipucu={`Vega'nın kendi serisiyle çakışmasın: ${t.sayim.onek || 'T'}0000001`}><input className="inp mono" value={t.sayim.onek || ''} onChange={(e) => setT('sayim.onek', e.target.value.toUpperCase().slice(0, 3))} /></Alan>
              <Alan etiket="Vega kullanıcı no (USERNO)" ipucu="Fiş Vega'da hangi kullanıcı kesmiş gibi görünsün"><input className="inp mono" value={t.sayim.userno ?? ''} placeholder={fis ? String(fis.userno) : ''} onChange={(e) => setT('sayim.userno', e.target.value.replace(/\D/g, '') || null)} /></Alan>
              <Alan etiket="Şube (OZELKOD1)" ipucu="Vega belgesindeki Şube alanı; şube raporları buna göre süzer"><input className="inp" value={t.sayim.ozelkod1 ?? ''} placeholder={fis?.ozelkod1 || ''} onChange={(e) => setT('sayim.ozelkod1', e.target.value || null)} /></Alan>
              <Alan etiket="Kasa (OZELKOD2)" ipucu="Vega belgesindeki Kasa alanı; stok fişinde para hareketi yok, yalnız rapor süzgeci"><input className="inp" value={t.sayim.ozelkod2 ?? ''} placeholder={fis?.ozelkod2 || ''} onChange={(e) => setT('sayim.ozelkod2', e.target.value || null)} /></Alan>
            </div>
          </Bolum>
            </>
          )}
          {kat === 'siparis' && (
          <Bolum ikon="upload" baslik="Sipariş hazırlama" aciklama="Vega'daki açık satış siparişleri terminale gelir; depocu raf sırasıyla toplar. Okuma birkaç dakikada bir yenilenir."
            alt={<Btn kind="primary" onClick={() => kaydet({ siparis: { aktif: t.siparis.aktif, kismiDahil: t.siparis.kismiDahil, secimli: t.siparis.secimli !== false, notKelime: t.siparis.notKelime ?? '', gun: Number(t.siparis.gun) || 30, onekler: t.siparis.onekMetin } }, 'Sipariş ayarı kaydedildi, siparişler yeniden okunuyor')}>Kaydet</Btn>}>
            {!durum?.kaynak?.yetenekler?.siparis && <div className="notice warn"><Icon name="warning" /><p>Bu veri kaynağı sipariş okumayı desteklemiyor.</p></div>}
            <label className="check"><input type="checkbox" checked={t.siparis.aktif !== false} onChange={(e) => setT('siparis.aktif', e.target.checked)} />
              <span><b>Sipariş hazırlama açık</b><br /><span className="muted small">Kapalıyken siparişler okunmaz ve terminalde Sipariş Hazırla görünmez.</span></span></label>
            <div className="grid g2">
              <Alan etiket="Belge no önekleri" ipucu="Yalnız bu öneklerle başlayan siparişler gelir (Vega'daki seri). Virgülle ayırın: BYS-, BKY-">
                <input className="inp mono" value={t.siparis.onekMetin} onChange={(e) => setT('siparis.onekMetin', e.target.value.toLocaleUpperCase('tr-TR'))} />
              </Alan>
              <Alan etiket="Kaç günlük sipariş (gün)" ipucu="Bundan eski açık siparişler gelmez; terminale düşmüş olanlar kalır">
                <input className="inp mono" style={{ width: 120 }} value={t.siparis.gun} onChange={(e) => setT('siparis.gun', e.target.value.replace(/\D/g, ''))} />
              </Alan>
            </div>
            <label className="check"><input type="checkbox" checked={t.siparis.secimli !== false} onChange={(e) => setT('siparis.secimli', e.target.checked)} />
              <span><b>Yalnız seçtiğim siparişler terminale gitsin</b><br /><span className="muted small">Siparişler sayfasında "Terminale gönder" dediğiniz sipariş terminale düşer. Kapalıyken Vega'daki bütün açık siparişler kendiliğinden gider.</span></span></label>
            {t.siparis.secimli !== false && (
              <Alan etiket="Sipariş notunda bu kelime varsa kendiliğinden gönder" ipucu="B2B'de onaylarken sipariş notuna tek başına yazılır (büyük küçük harf fark etmez). Boş bırakırsanız yalnız elle gönderilir.">
                <input className="inp mono" style={{ width: 220 }} maxLength={40} value={t.siparis.notKelime ?? ''} onChange={(e) => setT('siparis.notKelime', e.target.value)} />
              </Alan>
            )}
            <label className="check"><input type="checkbox" checked={Boolean(t.siparis.kismiDahil)} onChange={(e) => setT('siparis.kismiDahil', e.target.checked)} />
              <span><b>Kısmen sevk edilmiş siparişler de gelsin</b><br /><span className="muted small">Vega'da bir kısmı faturalanmış/irsaliyelenmiş siparişin kalanı da toplanacak iş olur. Kapalıyken yalnız hiç sevk edilmemiş siparişler gelir.</span></span></label>
          </Bolum>
          )}
          {kat === 'terminal' && (
          <Bolum ikon="mobile" baslik="Terminal kolaylıkları" aciklama="El terminalinde işi hızlandıran davranışlar. Hepsi açık gelir; kapatılan, terminal bir sonraki eşitlemede bırakır."
            alt={<Btn kind="primary" onClick={() => kaydet({ terminal: t.terminal })}>Kaydet</Btn>}>
            <div className="stack" style={{ gap: 10 }}>
              {[
                ['sonRaflar', 'Son kullanılan raflar', 'Rafa Kaldır ve Raf Transferi’nde son okutulan 2 raf düğme olarak görünür; aynı rafa dönmek için yeniden okutmak gerekmez. İlk raf her zaman okutulur.'],
                ['cerceve', 'Okutmada ekran çerçevesi', 'Okutma doğruysa ekranın kenarı kısa süre yeşil, hatalıysa kırmızı yanar. Gürültülü depoda sese bakmadan anlaşılır.'],
                ['kodGevsek', 'Ürün kodunda boşluk, tire ve nokta yok sayılsın', 'Etikette "13 38 372" yazan ürün, kodu "1338372" olan kartla eşleşir. Birden çok kart eşleşirse hiçbiri seçilmez.'],
              ].map(([k, ad, ac]) => (
                <label key={k} className="check"><input type="checkbox" checked={t.terminal[k] !== false} onChange={(e) => setT(`terminal.${k}`, e.target.checked)} />
                  <span><b>{ad}</b><br /><span className="muted small">{ac}</span></span></label>
              ))}
            </div>
          </Bolum>
          )}
          {kat === 'kabul' && (
            <>
          <Bolum ikon="package" baslik="Mal kabul" aciklama="Vega'da depoya giren hangi belgeler rafa kaldırılacak iş olarak terminale gelsin?"
            alt={<Btn kind="primary" onClick={() => kaydet({ kabul: kabulGovde(t.kabul) })}>Kaydet</Btn>}>
            <div className="stack" style={{ gap: 8 }}>
              {TURLER.map(([k, ad]) => (
                <label key={k} className="check"><input type="checkbox" checked={t.kabul.izahat.includes(k)} onChange={() => tur(k)} /><span>{ad}</span></label>
              ))}
            </div>
            <Alan etiket="Diğer belge türleri (IZAHAT)" ipucu="Örnek: depolar arası transferin giriş türü. Virgülle ayırın.">
              <input
                className="inp mono"
                style={{ width: 180 }}
                value={t.kabul.ekTur ?? t.kabul.izahat.filter((k) => !TURLER.some(([x]) => x === k)).join(', ')}
                onChange={(e) => setT('kabul.ekTur', e.target.value.replace(/[^\d, ]/g, ''))}
              />
            </Alan>
            <Alan etiket="Ek olarak yalnız son kaç gün" ipucu="Örnek 3: 3 günden eski mal rafa bekleyenlerde görünmez. 0 (varsayılan) = yalnız aşağıdaki başlangıç tarihi (milat) geçerli.">
              <input type="number" min="0" max="365" className="inp" style={{ width: 100 }} value={t.kabul.gun ?? 0} onChange={(e) => setT('kabul.gun', e.target.value)} />
            </Alan>
            <Alan etiket="Başlangıç tarihi (milat)" ipucu="Bundan eski belgeler hiçbir zaman gelmez. Ortaş: terminallerin gerçek kullanıma başladığı gün, 31.10.2026.">
              <input type="date" className="inp" style={{ width: 180 }} value={t.kabul.baslangic || ''} onChange={(e) => setT('kabul.baslangic', e.target.value)} />
            </Alan>
          </Bolum>
            </>
          )}
          {kat === 'raflar' && (
            <>
          <Bolum ikon="mapPoint" baslik="Vega'daki raf adresi" aciklama="Ürünün raf adresleri Vega stok kartının bir özel kod alanında durur. Program ya bu alanı okuyup ürünü o raflara zimmetler ya da zimmetleri bu alana kendisi yazar. Birden çok raf virgülle: A-01-02, B-03-01."
            alt={<Btn kind="primary" onClick={async () => {
              if (t.rafAdresi.yaz && !t.rafAdresi.alan) {
                toast('"Program bu alana yazsın" için önce stok kartı alanını yazın (Ortaş: KOD10)', true);
                return;
              }
              const ilkYazma = t.rafAdresi.yaz && t.rafAdresi.alan && (!a.rafAdresi?.yaz || a.rafAdresi.alan !== t.rafAdresi.alan);
              if (ilkYazma && !(await sor(
                `${t.rafAdresi.alan} alanına yazılsın mı?`,
                `Bütün stok kartlarında ${t.rafAdresi.alan} alanındaki mevcut bilgi silinecek, yerine yalnız raf adresleri yazılacak.\nKartların eski değerleri programda saklanır.`,
                { tamam: 'Sil ve yaz', tehlike: true },
              ))) return;
              kaydet({ rafAdresi: t.rafAdresi }, 'Kaydedildi, Vega okunuyor');
            }}>Kaydet</Btn>}>
            <div className="grid g2">
              <Alan etiket="Stok kartı alanı" ipucu="Boş = kullanılmaz. Ortaş: KOD10">
                <input className="inp mono" value={t.rafAdresi.alan || ''} placeholder="KOD10" onChange={(e) => setT('rafAdresi.alan', e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))} />
              </Alan>
              <Alan etiket="Raflar hangi depoda">
                <select className="inp" value={t.rafAdresi.yaz && t.rafAdresi.tumDepolar !== false ? 'hepsi' : t.rafAdresi.depo ?? ''} onChange={(e) => { const v = e.target.value; setT('rafAdresi.tumDepolar', v === 'hepsi'); if (v !== 'hepsi') setT('rafAdresi.depo', v === '' ? null : Number(v)); }}>
                  {t.rafAdresi.yaz && <option value="hepsi">Bütün depolar (kartta hepsi)</option>}
                  <option value="">Varsayılan depo</option>
                  {(durum?.depolar || []).map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
                </select>
              </Alan>
            </div>
            <label className="check">
              <input type="checkbox" checked={Boolean(t.rafAdresi.yaz)} onChange={(e) => setT('rafAdresi.yaz', e.target.checked)} />
              <span><b>Program bu alana yazsın</b><br /><span className="muted small">Terminalde rafa kaldırılan, transfer edilen ya da sayımda bulunan ürünün rafı, ayrıca Excel ve yönetici zimmetleri karta yazılır (zimmet değişince ~3 sn sonra). Alandaki eski bilgi silinir (ilk değerler programda saklanır); Vega'da bu alan elle değiştirilmemeli.</span></span>
            </label>
            {!t.rafAdresi.yaz && (
              <label className="check">
                <input type="checkbox" checked={Boolean(t.rafAdresi.yeniRafAc)} onChange={(e) => setT('rafAdresi.yeniRafAc', e.target.checked)} />
                <span><b>Tanımsız adresleri raf olarak aç</b><br /><span className="muted small">Kapalıyken yalnız Raflar'da tanımlı kodlar alınır; alanda raf olmayan bilgi (araç modeli gibi) varsa kapalı tutun.</span></span>
              </label>
            )}
            {durum?.vega?.rafAdresi?.yaz && (
              <div className={`notice ${durum.vega.rafAdresi.hata ? 'warn' : 'info'}`}>
                <Icon name={durum.vega.rafAdresi.hata ? 'warning' : 'info'} />
                <p>
                  {durum.vega.rafAdresi.hata
                    ? <>Vega'ya yazılamadı: {durum.vega.rafAdresi.hata}</>
                    : <>{durum.vega.rafAdresi.urun?.toLocaleString('tr-TR')} ürünün {durum.vega.rafAdresi.adres?.toLocaleString('tr-TR')} raf adresi {durum.vega.rafAdresi.alan} alanında. Son yazmada {durum.vega.rafAdresi.yazilan?.toLocaleString('tr-TR')} kart güncellendi.</>}
                  {durum.vega.rafAdresi.baskaDepo > 0 && <> {durum.vega.rafAdresi.baskaDepo.toLocaleString('tr-TR')} zimmet başka depoda; kartta tek alan olduğundan yalnız {durum.vega.rafAdresi.depoAd || 'seçili depo'} adresleri yazılır.</>}
                  {durum.vega.rafAdresi.elle > 0 && <> Vega'da elle değiştirilmiş {durum.vega.rafAdresi.elle} kartın üzerine yazıldı.</>}
                  {durum.vega.rafAdresi.sigmayan > 0 && <> {durum.vega.rafAdresi.sigmayan} kartın adresleri {durum.vega.rafAdresi.uzunluk} karaktere sığmadı, önce malın durduğu raflar yazıldı (ör. {durum.vega.rafAdresi.sigmayanListe.slice(0, 3).join(', ')}).</>}
                </p>
              </div>
            )}
            {durum?.vega?.rafAdresi?.alan && !durum.vega.rafAdresi.yaz && (
              <div className="notice info">
                <Icon name="info" />
                <p>
                  {durum.vega.rafAdresi.urun.toLocaleString('tr-TR')} ürün, {durum.vega.rafAdresi.adres.toLocaleString('tr-TR')} raf adresi okundu.
                  {durum.vega.rafAdresi.tanimsiz > 0 && <> Raflar'da tanımlı olmayan {durum.vega.rafAdresi.tanimsiz.toLocaleString('tr-TR')} farklı değer alınmadı (en sık: {durum.vega.rafAdresi.tanimsizListe.slice(0, 5).map((x) => `${x.adres} ${x.kart}`).join(', ')}).</>}
                  {durum.vega.rafAdresi.gecersiz?.length > 0 && <> Raf kodu biçimine uymayan {durum.vega.rafAdresi.gecersiz.length >= 50 ? '50+' : durum.vega.rafAdresi.gecersiz.length} değer atlandı (ör. {durum.vega.rafAdresi.gecersiz.slice(0, 3).map((g) => `${g.code}: ${g.adres}`).join(', ')}).</>}
                </p>
              </div>
            )}
            {durum?.vega?.rafAdresi?.kullanilmiyor && (
              <div className="notice warn"><Icon name="warning" /><p>Raflar için seçilen depo "Kullanılan depolar" arasında değil; zimmetler terminale gitmez. Vega ayarından depoyu ekleyin.</p></div>
            )}
            {t.rafAdresi.alan && a.rafAdresi?.alan === t.rafAdresi.alan && durum?.vega?.ok && !durum?.vega?.rafAdresi?.alan && (
              <div className="notice warn"><Icon name="warning" /><p>{t.rafAdresi.alan} alanı Vega stok kartlarında bulunamadı.</p></div>
            )}
          </Bolum>
            </>
          )}
          {kat === 'transfer' && (
            <>
        <TransferAyari a={a} kaydet={kaydet} />
            </>
          )}
          {kat === 'bekleme' && (
            <GomuluCtx.Provider value>
              <Bekleme />
            </GomuluCtx.Provider>
          )}
          {kat === 'etiket' && (
            <>
          <EtiketAyari a={a} kaydet={kaydet} />
            </>
          )}
          {kat === 'yedek' && (
            <>
          <Bolum ikon="folder" baslik="Yedek ve dosyalar" aciklama={`Program verisi (raflar, raf stoku, sayımlar, kullanıcılar) her gün kendiliğinden yedeklenir; son ${a.yedek?.adet || 5} yedek kalır, eskisi silinir. Yedeğe Vega'nın stok hareketleri ile sayım ve transfer fişleri de eklenir, programın yazdıkları bunlarla karşılaştırılır. Bu, Vega'nın kendi yedeğinin yerini tutmaz.`}
            alt={<Btn kind="primary" onClick={async () => { if (await kaydet({ yedek: { klasor: t.yedek.klasor, adet: Number(t.yedek.adet) } })) yedekler.yukle(); }}>Kaydet</Btn>}>
            <div className="stack" style={{ gap: 10 }}>
              <Alan etiket="Yedek klasörü" ipucu="Yazılamazsa program kendi veri klasörüne yedekler"><input className="inp mono" value={t.yedek.klasor || ''} onChange={(e) => setT('yedek.klasor', e.target.value)} /></Alan>
              <Alan etiket="En çok yedek" ipucu="Fazlası en eskiden silinir"><input className="inp mono" style={{ width: 100 }} value={t.yedek.adet ?? ''} onChange={(e) => setT('yedek.adet', e.target.value.replace(/\D/g, ''))} /></Alan>
            </div>
            <div className="btns">
              <Btn icon="database" busy={mesgul === 'yedek'} onClick={yedekAl}>Şimdi yedekle</Btn>
              {durum?.masaustu && <Btn icon="folder" onClick={() => klasor('yedek')}>Yedek klasörü</Btn>}
              {durum?.masaustu && <Btn icon="history" onClick={() => klasor('gunluk')}>Günlük kayıtları</Btn>}
            </div>
            <div className="small muted">Son yedek: {tarihSaat(durum?.sonYedek)} · Yedekler: <span className="mono">{a.dosyalar.yedek}</span> · Veri: <span className="mono">{a.dosyalar.veri}</span></div>
            {yedekler.veri?.length > 0 && (
              <div className="tbl-scroll" style={{ maxHeight: 160, border: '1px solid var(--line-soft)', borderRadius: 8 }}>
                <table className="tbl">
                  <tbody>
                    {yedekler.veri.slice(0, 10).map((y) => (
                      <tr key={y.ad}><td className="mono small">{y.ad}</td><td className="num small">{(y.boyut / 1048576).toFixed(1)} MB</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Bolum>
          <VegaKarsilastirma son={yedekVega.veri?.son} />
            </>
          )}
          {kat === 'genel' && (
            <>
          <Bolum ikon="server" baslik="Sunucu" alt={<Btn kind="primary" onClick={() => kaydet({ port: Number(t.port), yenileme: Number(t.yenileme) })}>Kaydet</Btn>}>
            <div className="grid g2">
              <Alan etiket="Port" ipucu="Terminaller bu porta bağlanır"><input className="inp mono" value={t.port} onChange={(e) => setT('port', e.target.value.replace(/\D/g, ''))} /></Alan>
              <Alan etiket="Vega yenileme (sn)" ipucu="Yeni belge ve stok bu aralıkla gelir"><input className="inp mono" value={t.yenileme} onChange={(e) => setT('yenileme', e.target.value.replace(/\D/g, ''))} /></Alan>
            </div>
            {acilis !== null && (
              <label className="check">
                <input type="checkbox" checked={acilis} onChange={async (e) => { const v = e.target.checked; await window.masaustu.acilistaBaslat(v); setAcilis(v); toast(v ? 'Windows açılınca başlayacak' : 'Otomatik başlatma kapandı'); }} />
                <span><b>Windows açılınca başlat</b><br /><span className="muted small">Terminaller çalışsın diye program bu bilgisayarda hep açık kalmalı (pencere kapanınca saat yanında çalışır).</span></span>
              </label>
            )}
          </Bolum>
          <Bolum ikon="lock" baslik="Güvenlik" aciklama="Parola belirlenirse program açılırken sorulur ve yönetim ekranına ağdaki başka bilgisayardan da girilebilir (http://sunucu-adresi:port).">
            <div className="row">
              {a.yoneticiParolaVar ? <Rozet tur="b-ok">Parola var</Rozet> : <Rozet tur="b-mute">Parola yok</Rozet>}
            </div>
            <div className="row wrap">
              <input className="inp" type="password" style={{ maxWidth: 240 }} placeholder="Yeni parola (en az 4)" value={parola} onChange={(e) => setParola(e.target.value)} />
              <Btn kind="primary" disabled={parola.length < 4} onClick={async () => { if (await kaydet({ yoneticiParola: parola }, 'Parola belirlendi')) setParola(''); }}>Parolayı kaydet</Btn>
              {a.yoneticiParolaVar && <Btn kind="danger" onClick={() => kaydet({ yoneticiParola: '' }, 'Parola kaldırıldı')}>Kaldır</Btn>}
            </div>
          </Bolum>
        <Bolum ikon="info" baslik="Hakkında">
          <dl className="kv">
            <dt>Program</dt><dd>Ortaş Depo Yönetici {durum?.surum}</dd>
            <dt>Terminal uygulaması</dt><dd>{durum?.apk ? `${durum.apk.versionName} (${(durum.apk.boyut / 1048576).toFixed(1)} MB)` : 'yok'}</dd>
            <dt>Destek</dt><dd>ArcTeknik · Said Bayraktar</dd>
          </dl>
          {window.masaustu?.guncellemeDenetle && <div><Btn icon="refresh" onClick={() => window.masaustu.guncellemeDenetle().then((m) => toast(m)).catch((e) => toast(e.message, true))}>Güncellemeyi denetle</Btn></div>}
        </Bolum>
            </>
          )}
        </div>
      </div>
    </>
  );
}

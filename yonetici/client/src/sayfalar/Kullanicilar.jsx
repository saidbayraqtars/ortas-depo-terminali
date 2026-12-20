import React, { useEffect, useMemo, useState } from 'react';
import { Alan, api, Btn, Durum, Icon, Rozet, SayfaBaslik, useApp, useOnay, useVeri } from '../lib.jsx';

/** İzin listesinin kayıtlı hali: null = hepsi. Şablonla aynıysa şablon adı, değilse "Özel". */
function rolAdi(u, sablonlar) {
  if (u.perms === null) return ['Tam yetkili', 'b-ok'];
  const s = sablonlar.find((x) => x.id === u.role);
  return [s && s.id !== 'tam' ? s.ad : 'Özel', u.perms.length ? 'b-info' : 'b-mute'];
}

function Duzenle({ kullanici, katalog, kapat, tamam, eylemler = null }) {
  const { toast } = useApp();
  const yeni = !kullanici;
  const [username, setUsername] = useState(kullanici?.username || '');
  const [name, setName] = useState(kullanici?.name || '');
  const [pin, setPin] = useState('');
  const hepsi = katalog.izinler.map((i) => i.id);
  // Yeni kullanıcı: eski davranış gibi tam yetkiyle başlar; yönetici formdan daraltır.
  const [izinler, setIzinler] = useState(() => new Set(kullanici ? (kullanici.perms ?? hepsi) : hepsi));
  const [rol, setRol] = useState(kullanici?.role || 'tam');
  const [tumDepolar, setTumDepolar] = useState(kullanici ? kullanici.depots === null : true);
  const [depolar, setDepolar] = useState(() => new Set(kullanici?.depots || []));
  // Raf sınırı: kapsam.js önekleri ("TK*"); null = tüm raflar. Önizleme seçili depolardaki uyan raf sayısını gösterir.
  const [tumRaflar, setTumRaflar] = useState(kullanici ? !kullanici.shelves : true);
  const [rafOnek, setRafOnek] = useState((kullanici?.shelves || []).filter((x) => x !== '*' && !x.startsWith('-')).join(', '));
  // Hariç tutulan raf önekleri ("TK*"): kayıtta "-TK*" olarak durur. "Tüm raflar" ile birlikte de kullanılır (Merkez: tümü − TK*).
  const [rafHaric, setRafHaric] = useState((kullanici?.shelves || []).filter((x) => x.startsWith('-')).map((x) => x.slice(1)).join(', '));
  const rafMetni = [...(tumRaflar ? ['*'] : [rafOnek]), ...rafHaric.split(',').map((x) => x.trim()).filter(Boolean).map((x) => '-' + x)].join(',');
  const [rafOnizleme, setRafOnizleme] = useState([]);
  const onizlemeDepolari = tumDepolar ? katalog.depolar.map((d) => d.ind) : [...depolar];
  useEffect(() => {
    if ((tumRaflar && !rafHaric.trim()) || (!tumRaflar && !rafOnek.trim()) || onizlemeDepolari.length === 0) return setRafOnizleme([]);
    let iptal = false;
    const t = setTimeout(async () => {
      const sonuc = await Promise.all(onizlemeDepolari.map((d) => api(`/sayim-kapsam?depo=${d}&kapsam=${encodeURIComponent(rafMetni)}`).then((x) => ({ d, ...x })).catch((e) => ({ d, hata: e.message }))));
      if (!iptal) setRafOnizleme(sonuc);
    }, 300);
    return () => { iptal = true; clearTimeout(t); };
  }, [tumRaflar, rafOnek, rafHaric, tumDepolar, [...depolar].join(',')]);
  const gruplar = useMemo(() => {
    const m = new Map();
    for (const i of katalog.izinler) {
      if (!m.has(i.grup)) m.set(i.grup, []);
      m.get(i.grup).push(i);
    }
    return [...m];
  }, [katalog]);

  const sablonSec = (s) => {
    setRol(s.id);
    setIzinler(new Set(s.izinler === '*' ? hepsi : s.izinler));
  };
  const izinDegis = (id) => {
    setRol('ozel');
    setIzinler((x) => {
      const y = new Set(x);
      if (y.has(id)) y.delete(id);
      else y.add(id);
      return y;
    });
  };
  const depoDegis = (id) =>
    setDepolar((x) => {
      const y = new Set(x);
      if (y.has(id)) y.delete(id);
      else y.add(id);
      return y;
    });

  const tamYetki = hepsi.every((i) => izinler.has(i));
  const kaydet = async (e) => {
    e?.preventDefault();
    if (!tumDepolar && depolar.size === 0) return toast('En az bir depo seçin ya da "Tüm depolar"ı işaretleyin', true);
    if (!tumRaflar && !rafOnek.trim() && !rafHaric.trim()) return toast('En az bir raf öneki yazın (örnek: TK*) ya da "Tüm raflar"ı işaretleyin', true);
    const yetki = { perms: tamYetki ? '*' : [...izinler], role: tamYetki ? 'tam' : rol, depots: tumDepolar ? '*' : [...depolar], shelves: rafMetni };
    try {
      if (yeni) await api('/kullanicilar', { method: 'POST', body: { username, name, pin, ...yetki } });
      else await api(`/kullanici/${encodeURIComponent(kullanici.username)}`, { method: 'PUT', body: { name, ...(pin ? { pin } : {}), ...yetki } });
      toast('Kaydedildi; terminallere bir sonraki eşitlemede gider');
      tamam(yeni ? username : kullanici.username);
    } catch (er) {
      toast(er.message, true);
    }
  };
  return (
    <>
      <div className="panel-baslik">
        <div className="metin">
          <h2>{yeni ? 'Yeni kullanıcı' : kullanici.name || kullanici.username}</h2>
          <div className="sub">{yeni ? 'Adını ve şifresini yazın, yetkiyi aşağıdan seçin.' : <span className="mono">{kullanici.username}</span>}</div>
        </div>
        <div className="grow" />
        {eylemler && <div className="eylem">{eylemler}</div>}
      </div>
      <div className="panel-icerik">
      <form className="stack" onSubmit={kaydet}>
        {yeni && <Alan etiket="Kullanıcı adı" ipucu="Terminalde girişte yazılır; küçük harf, boşluksuz (ornek: ismail)"><input className="inp mono" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))} autoFocus /></Alan>}
        <Alan etiket="Ad soyad"><input className="inp" value={name} onChange={(e) => setName(e.target.value)} /></Alan>
        <Alan etiket={yeni ? 'Şifre' : 'Yeni şifre'} ipucu={yeni ? '4-8 haneli rakam' : 'Boş bırakılırsa değişmez'}><input className="inp mono" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} /></Alan>

        <div>
          <div className="field"><span>Yetkiler</span></div>
          <div className="seg" style={{ margin: '6px 0 12px' }}>
            {katalog.sablonlar.map((s) => (
              <button key={s.id} type="button" className={rol === s.id && (s.izinler === '*' ? tamYetki : true) ? 'on' : ''} onClick={() => sablonSec(s)}>{s.ad}</button>
            ))}
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            {gruplar.map(([grup, liste]) => (
              <div key={grup} className="stack" style={{ gap: 8 }}>
                <b className="small">{grup}</b>
                {liste.map((i) => (
                  <label key={i.id} className="check">
                    <input type="checkbox" checked={izinler.has(i.id)} onChange={() => izinDegis(i.id)} />
                    <span>{i.ad}{i.not ? <><br /><span className="muted small">{i.not}</span></> : null}</span>
                  </label>
                ))}
              </div>
            ))}
          </div>
          <div className="muted small" style={{ marginTop: 8 }}>Ürün ve raf sorgusu herkese açıktır. Bir şablon yalnız kutuları doldurur; sonra tek tek değiştirebilirsiniz.</div>
        </div>
        <div>
          <div className="field"><span>Hangi depolarda çalışabilir?</span></div>
          <label className="check" style={{ marginTop: 6 }}>
            <input type="checkbox" checked={tumDepolar} onChange={(e) => setTumDepolar(e.target.checked)} />
            <span><b>Tüm depolar</b></span>
          </label>
          {!tumDepolar && (
            <div className="row wrap" style={{ gap: '6px 18px', margin: '8px 0 0 26px' }}>
              {katalog.depolar.map((d) => (
                <label key={d.ind} className="check"><input type="checkbox" checked={depolar.has(d.ind)} onChange={() => depoDegis(d.ind)} /><span>{d.ad}</span></label>
              ))}
            </div>
          )}
          <div className="muted small" style={{ marginTop: 6 }}>
            Seçilen depolar dışında bu kullanıcı işlem yapamaz: o depodan mal çıkaramaz, gönderim ve kabul yapamaz. Toybelen personeli için yalnızca Toybelen deposunu seçin.
          </div>
        </div>

        <div>
          <div className="field"><span>Hangi raflarda çalışabilir?</span></div>
          <label className="check" style={{ marginTop: 6 }}>
            <input type="checkbox" checked={tumRaflar} onChange={(e) => setTumRaflar(e.target.checked)} />
            <span><b>Tüm raflar</b></span>
          </label>
          <div className="stack" style={{ margin: '8px 0 0 26px', gap: 8 }}>
            {!tumRaflar && <input className="inp mono" value={rafOnek} placeholder="TK*" onChange={(e) => setRafOnek(e.target.value.toLocaleUpperCase('tr-TR'))} />}
            <label className="small" style={{ display: 'grid', gap: 4 }}>
              <span><b>Hariç tutulan raflar</b> <span className="muted">(görmesin, işlem yapamasın)</span></span>
              <input className="inp mono" value={rafHaric} placeholder="örnek: TK*" onChange={(e) => setRafHaric(e.target.value.toLocaleUpperCase('tr-TR'))} />
              <span><a href="#" onClick={(e) => { e.preventDefault(); setRafHaric((x) => (x.split(',').map((y) => y.trim()).includes('TK*') ? x : [x.trim(), 'TK*'].filter(Boolean).join(', '))); }}>TK* ekle</a> <span className="muted">(Toybelen rafları; Merkez personeli için)</span></span>
            </label>
            {rafOnizleme.map((o) => (
              <div key={o.d} className="small" style={o.hata ? { color: 'var(--err, #b42318)' } : undefined}>
                <b>{katalog.depolar.find((x) => x.ind === o.d)?.ad || o.d}</b>:{' '}
                {o.hata ? o.hata : o.adet === 0 ? 'bu kurala uyan raf yok' : <>{o.adet} raf <span className="muted mono">({o.ornek.slice(0, 6).join(', ')}{o.adet > 6 ? ' …' : ''})</span></>}
                {!tumRaflar && o.oneri && <> · <a href="#" onClick={(e) => { e.preventDefault(); setRafOnek(o.oneri.kapsam); }}><b>{o.oneri.kapsam}</b></a> yazarsanız {o.oneri.adet} raf</>}
              </div>
            ))}
          </div>
          <div className="muted small" style={{ marginTop: 6 }}>
            Kullanıcı yalnız bu rafları görür ve yalnız bu raflarda işlem yapar: terminal diğer rafları göstermez, sunucu da reddeder (Hareketler › işlem günlüğünde "Reddedilen").
            Önek raf kodunun başıyla eşleşir; virgülle birden çok yazılır. <b>TK*</b> TK ile başlayan her rafı kapsar (TK-1-2, TK2-HY, TKB-3). Yıldızsız <b>TK</b> harfle süren TKB-3'ü kapsamaz.
            Toybelen personeli için depo olarak Toybelen'i, raf olarak TK* seçin. Merkez personeli için "Tüm raflar"ı işaretleyip hariç tutulanlara TK* yazın: yeni açılan raflar da kendiliğinden görünür.
          </div>
        </div>

        <button type="submit" hidden />
      </form>
      </div>
      <div className="panel-alt">
        <span className="muted small">Değişiklik kaydedilince terminalde bir sonraki eşitlemede geçerli olur.</span>
        <div className="grow" />
        {yeni && <Btn onClick={kapat}>Vazgeç</Btn>}
        <Btn kind="primary" icon="check" kisayol="S" onClick={kaydet}>Kaydet</Btn>
      </div>
    </>
  );
}

export default function Kullanicilar() {
  const { toast } = useApp();
  const { veri, hata, yukleniyor, yukle } = useVeri('/kullanicilar');
  const katalog = useVeri('/izinler').veri;
  // null: ilk kullanıcı seçili · '': yeni kullanıcı formu · ad: o kullanıcı
  const [secili, setSecili] = useState(null);
  const [sor, onay] = useOnay();
  const liste = veri || [];
  const yeniMi = secili === '';
  const aktifAd = secili === null ? liste[0]?.username : secili;
  const aktif = yeniMi ? null : liste.find((u) => u.username === aktifAd) || null;
  const depoAd = (id) => katalog?.depolar.find((d) => d.ind === id)?.ad || String(id);
  const aktiflik = async (u) => {
    try {
      await api(`/kullanici/${encodeURIComponent(u.username)}`, { method: 'PUT', body: { active: !u.active } });
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  const sil = async (u) => {
    if (!(await sor('Kullanıcı silinsin mi?', `${u.username} terminallerde giriş yapamaz. Geçmiş hareketlerdeki adı kalır.`, { tamam: 'Sil', tehlike: true }))) return;
    try {
      await api(`/kullanici/${encodeURIComponent(u.username)}`, { method: 'DELETE' });
      setSecili(null);
      yukle();
    } catch (e) {
      toast(e.message, true);
    }
  };
  return (
    <>
      <SayfaBaslik baslik="Kullanıcılar" alt="Terminalde giriş yapan depo personeli ve yetkileri">
        <Btn kind="accent" icon="plus" kisayol="N" disabled={!katalog} onClick={() => setSecili('')}>Yeni kullanıcı</Btn>
      </SayfaBaslik>
      <div className="bolme">
        <div className="card bolme-liste">
          <Durum yukleniyor={yukleniyor && !veri} hata={hata} bos={veri && veri.length === 0 && 'Henüz kullanıcı yok.'}>
            {liste.map((u) => {
              const [rol] = rolAdi(u, katalog?.sablonlar || []);
              return (
                <div
                  key={u.username}
                  role="button"
                  tabIndex={0}
                  className={`liste-oge kisi ${u.username === aktifAd && !yeniMi ? 'on' : ''} ${u.active ? '' : 'kapali'}`}
                  onClick={() => setSecili(u.username)}
                  onKeyDown={(e) => e.key === 'Enter' && setSecili(u.username)}
                >
                  <span className="avatar">{(u.name || u.username).slice(0, 1).toLocaleUpperCase('tr')}</span>
                  <div>
                    <div className="u"><b>{u.name || u.username}</b></div>
                    <div className="alt">{rol}{u.depots !== null ? ` · yalnız ${u.depots.map(depoAd).join(', ')}` : ''}{u.active ? '' : ' · kapalı'}</div>
                  </div>
                </div>
              );
            })}
          </Durum>
        </div>
        <div className="card panel">
          {katalog && (yeniMi || aktif) ? (
            <Duzenle
              key={yeniMi ? '+yeni' : aktif.username}
              kullanici={yeniMi ? null : aktif}
              katalog={katalog}
              kapat={() => setSecili(null)}
              tamam={(ad) => { yukle(); setSecili(ad); }}
              eylemler={aktif ? (
                <>
                  <Btn size="sm" onClick={() => aktiflik(aktif)}>{aktif.active ? 'Girişi kapat' : 'Girişi aç'}</Btn>
                  <Btn size="sm" kind="danger" icon="trash" onClick={() => sil(aktif)}>Sil</Btn>
                </>
              ) : null}
            />
          ) : (
            <div className="bos-panel">{yukleniyor ? 'Yükleniyor…' : 'Soldan bir kullanıcı seçin ya da yeni kullanıcı ekleyin.'}</div>
          )}
        </div>
      </div>
      {onay}
    </>
  );
}

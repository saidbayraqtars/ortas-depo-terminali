import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, Icon, Modal, Tus } from './lib.jsx';

/**
 * Yönetici klavye kısayolları. İlke (docs/v3-kisayol-haritasi.md): her kısayol ekranda düğmenin yanında yazılı,
 * gizli kısayol yok; harf kısayolları yalnız bir metin kutusuna yazılmıyorken ve pencere kapalıyken çalışır.
 *
 * Genel tuşlar burada, sayfaya özgü harf tuşları düğmeden gelir: `<Btn kisayol="X">` düğme üstünde "X" gösterir ve
 * X'e basılınca o düğmeyi tıklar (sayfada aynı harfli ikinci düğme yoksa).
 */

const GRUPLAR = [
  ['Her yerde', [
    ['Komut ve arama', ['Ctrl K']],
    ['Bu pencere', ['?']],
    ['Sayfaya git', ['1 – 0']],
    ['Geri / kapat', ['Esc']],
    ['Yenile', ['R']],
  ]],
  ['Listelerde', [
    ['Satır seç (liste + ayrıntıda hemen açılır)', ['↑ ↓']],
    ['Aç', ['Enter']],
    ['Aramaya git', ['/']],
    ['Sekme değiştir', ['← →']],
    ["Excel'e aktar", ['X']],
    ['Yazdır', ['P']],
  ]],
  ['Siparişler', [
    ["Vega'ya işle", ['V']],
    ['Hazırlama fişi', ['P']],
    ['Eksikle kapat', ['E']],
    ['Beklet', ['B']],
  ]],
  ['Kayıt ekranları', [
    ['Kaydet', ['S']],
    ['Yeni', ['N']],
    ['Sayımı onayla', ['Ctrl Enter']],
  ]],
];

export function KisayolListesi({ kapat }) {
  return (
    <Modal baslik="Kısayollar" kapat={kapat} genis>
      <div className="ks-kolonlar">
        {[GRUPLAR.slice(0, 1), GRUPLAR.slice(1, 2), GRUPLAR.slice(2)].map((kolon, i) => (
          <div key={i}>
            {kolon.map(([grup, satirlar]) => (
              <div key={grup}>
                <div className="ks-grup">{grup}</div>
                {satirlar.map(([ad, tuslar]) => (
                  <div className="ks-satir" key={ad}>
                    <span>{ad}</span>
                    <span className="row" style={{ gap: 4 }}>{tuslar.map((t) => <Tus key={t}>{t}</Tus>)}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="muted small" style={{ margin: 0 }}>Harf tuşları bir metin kutusuna yazarken çalışmaz. Düğmelerin yanındaki harf, o düğmenin kısayoludur.</p>
    </Modal>
  );
}

const yaziyor = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
const gorunur = (el) => !!el && el.offsetParent !== null;

/** Liste + ayrıntı sayfalarında yalnız soldaki liste gezilir; ötekilerde tablo satırları. */
function satirlar() {
  const oge = [...document.querySelectorAll('.main .bolme-liste .liste-oge')].filter(gorunur);
  if (oge.length) return oge;
  return [...document.querySelectorAll('.main tr.click')].filter(gorunur);
}

function satirSec(yon) {
  const l = satirlar();
  if (!l.length) return false;
  const i = l.findIndex((r) => r.classList.contains('sec') || r.classList.contains('on'));
  const j = i < 0 ? (yon > 0 ? 0 : l.length - 1) : Math.min(l.length - 1, Math.max(0, i + yon));
  if (l[j].classList.contains('liste-oge')) {
    // liste + ayrıntı: ok tuşu doğrudan açar
    l[j].click();
    l[j].scrollIntoView({ block: 'nearest' });
    return true;
  }
  l.forEach((r) => r.classList.remove('sec'));
  l[j].classList.add('sec');
  l[j].scrollIntoView({ block: 'nearest' });
  return true;
}

function sekmeGec(yon) {
  const kap = [...document.querySelectorAll('.main [data-sekme]')].find(gorunur);
  if (!kap) return false;
  const dugmeler = [...kap.querySelectorAll('button')];
  const i = dugmeler.findIndex((b) => b.classList.contains('on'));
  const j = i + yon;
  if (i < 0 || j < 0 || j >= dugmeler.length) return true;
  dugmeler[j].click();
  return true;
}

/** Genel kısayol dinleyicisi. `sayfalar`: menüdeki görünür sayfa yolları, sırayla 1..9,0. */
export function useKisayollar({ sayfalar, paletAc, yardimAc, yenile, geriAc }) {
  const son = useRef({});
  son.current = { sayfalar, paletAc, yardimAc, yenile, geriAc };
  useEffect(() => {
    const f = (e) => {
      const { sayfalar: sf, paletAc: pa, yardimAc: ya, yenile: ye, geriAc: ga } = son.current;
      if (e.isComposing) return;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && k.toLowerCase() === 'k') {
        e.preventDefault();
        pa();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && k === 'Enter') {
        if (document.querySelector('.modal-bg, .pal-bg')) return;
        const d = [...document.querySelectorAll('[data-kisayol="Ctrl Enter"]')].find((x) => gorunur(x) && !x.disabled);
        if (d) { e.preventDefault(); d.click(); }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.modal-bg, .pal-bg')) return;
      const hedef = e.target;
      if (yaziyor(hedef)) {
        if (k === 'Escape') hedef.blur();
        return;
      }
      if (k === '?') { e.preventDefault(); ya(); return; }
      if (/^[0-9]$/.test(k)) {
        const yol = sf[k === '0' ? 9 : Number(k) - 1];
        if (yol) { e.preventDefault(); window.location.hash = yol; }
        return;
      }
      if (k === '/') {
        const kutu = [...document.querySelectorAll('.main .search input')].find(gorunur);
        if (kutu) { e.preventDefault(); kutu.focus(); }
        return;
      }
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        if (satirSec(k === 'ArrowDown' ? 1 : -1)) e.preventDefault();
        return;
      }
      if (k === 'Enter') {
        if (hedef && (hedef.tagName === 'BUTTON' || hedef.tagName === 'A')) return;
        const s = satirlar().find((r) => r.classList.contains('sec'));
        if (s) { e.preventDefault(); s.click(); }
        return;
      }
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        if (sekmeGec(k === 'ArrowRight' ? 1 : -1)) e.preventDefault();
        return;
      }
      if (k === 'Escape') {
        if (ga()) { e.preventDefault(); window.history.back(); }
        return;
      }
      if (k.length === 1) {
        const harf = k.toUpperCase();
        const d = [...document.querySelectorAll('[data-kisayol]')].find((x) => x.dataset.kisayol.toUpperCase() === harf && gorunur(x) && !x.disabled);
        if (d) { e.preventDefault(); d.click(); return; }
        if (harf === 'R') { e.preventDefault(); ye(); }
      }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);
  // Sayfa değişince eski satır seçimi kalmasın.
  useEffect(() => {
    const t = () => document.querySelectorAll('.main .sec').forEach((r) => r.classList.remove('sec'));
    window.addEventListener('hashchange', t);
    return () => window.removeEventListener('hashchange', t);
  }, []);
}

const kucuk = (s) => String(s || '').toLocaleLowerCase('tr');
const SERBEST_RAF = /^[A-Za-z0-9]{1,4}[-.][A-Za-z0-9.-]{1,}$/;

/**
 * Komut paleti (Ctrl K): sayfalar, eylemler, ürünler, kullanıcılar; raf koduna benzeyen yazı için "rafa git".
 * ↑ ↓ ile seçilir, Enter açar, Esc kapatır. Ürün araması sunucuda yapılır (en çok 6 sonuç), geri kalanı yereldir.
 */
export function Palet({ kapat, sayfalar, eylemler, varsayilanDepo }) {
  const [q, setQ] = useState('');
  const [sec, setSec] = useState(0);
  const [urunler, setUrunler] = useState([]);
  const [kullanicilar, setKullanicilar] = useState([]);
  const liste = useRef(null);

  useEffect(() => {
    api('/kullanicilar').then((d) => setKullanicilar(Array.isArray(d) ? d : [])).catch(() => {});
  }, []);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) {
      setUrunler([]);
      return undefined;
    }
    let iptal = false;
    const z = setTimeout(() => {
      api(`/urunler?q=${encodeURIComponent(t)}&limit=6`).then((d) => !iptal && setUrunler((d.liste || []).slice(0, 6))).catch(() => !iptal && setUrunler([]));
    }, 180);
    return () => {
      iptal = true;
      clearTimeout(z);
    };
  }, [q]);

  const gruplar = useMemo(() => {
    const t = kucuk(q.trim());
    const eslesir = (...alanlar) => !t || alanlar.some((a) => kucuk(a).includes(t));
    const g = [];
    const urunOge = urunler.map((u) => ({ ad: `${u.code} · ${u.name}`, ip: u.raf ? `${u.raf} rafta` : '', yol: `/urun/${u.id}`, ikon: 'box' }));
    if (urunOge.length) g.push(['Ürünler', urunOge]);
    const t2 = q.trim();
    if (t2 && SERBEST_RAF.test(t2) && varsayilanDepo) {
      g.push(['Raf', [{ ad: `Rafa git: ${t2.toLocaleUpperCase('tr')}`, ip: '', yol: `/raf/${varsayilanDepo}/${encodeURIComponent(t2.toLocaleUpperCase('tr'))}`, ikon: 'layers' }]]);
    }
    const kul = t ? kullanicilar.filter((u) => eslesir(u.username, u.name)).slice(0, 4).map((u) => ({ ad: `${u.name} (${u.username})`, ip: 'Kullanıcı', yol: '/kullanicilar', ikon: 'users' })) : [];
    if (kul.length) g.push(['Kullanıcılar', kul]);
    const sf = sayfalar.filter((s) => eslesir(s.ad, ...(s.anahtar || []))).map((s) => ({ ad: s.ad, ip: s.tus, yol: s.yol, ikon: s.ikon, tus: s.tus }));
    if (sf.length) g.push(['Sayfalar', sf]);
    const ey = eylemler.filter((x) => eslesir(x.ad)).map((x) => ({ ad: x.ad, ip: x.ip || '', ikon: x.ikon || 'refresh', calistir: x.calistir }));
    if (ey.length) g.push(['Eylemler', ey]);
    return g;
  }, [q, urunler, kullanicilar, sayfalar, eylemler, varsayilanDepo]);

  const duz = gruplar.flatMap(([, o]) => o);
  useEffect(() => setSec(0), [q, duz.length]);
  useEffect(() => {
    liste.current?.querySelector('.pal-oge.sec')?.scrollIntoView({ block: 'nearest' });
  }, [sec]);

  const ac = (o) => {
    if (!o) return;
    kapat();
    if (o.calistir) o.calistir();
    else if (o.yol) window.location.hash = o.yol;
  };
  const tus = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); kapat(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSec((s) => Math.min(duz.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSec((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); ac(duz[sec]); }
  };

  let sira = -1;
  return (
    <div className="pal-bg" onMouseDown={(e) => e.target === e.currentTarget && kapat()}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Komut paleti">
        <div className="pal-in">
          <Icon name="search" size={22} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={tus} placeholder="Ürün, raf, kullanıcı, sayfa ya da komut yazın" />
          <Tus>Esc</Tus>
        </div>
        <div className="pal-list" ref={liste}>
          {duz.length === 0 && <div className="pal-bos">Sonuç yok.</div>}
          {gruplar.map(([ad, ogeler]) => (
            <div key={ad}>
              <div className="pal-grup">{ad}</div>
              {ogeler.map((o) => {
                sira += 1;
                const i = sira;
                return (
                  <div key={ad + o.ad} className={`pal-oge ${i === sec ? 'sec' : ''}`} onMouseMove={() => setSec(i)} onClick={() => ac(o)}>
                    <Icon name={o.ikon || 'search'} size={19} />
                    <span className="ad">{o.ad}</span>
                    {o.tus ? <Tus>{o.tus}</Tus> : o.ip ? <span className="ip">{o.ip}</span> : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

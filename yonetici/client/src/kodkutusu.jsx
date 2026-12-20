import React, { useEffect, useState } from 'react';
import { Alan, api } from './lib.jsx';

/**
 * Stok kodu girişi (Sayım › Ürüne göre ve Tek rafa düşür aynı kutuyu kullanır): kodlar satır satır yapıştırılır (Excel sütunu
 * olduğu gibi) ya da ürün adı/koduyla aranıp tıklanarak eklenir. `depo` verilirse arama o depoda rafta stoğu olanlarla sınırlıdır.
 */
export function KodKutusu({ depo = '', kodlar, degis, etiket = 'Stok kodları', ipucu = 'Her satıra bir kod (barkod da olur). Excel sütununu kopyalayıp yapıştırabilirsiniz.', satir = 6 }) {
  const [q, setQ] = useState('');
  const [sonuc, setSonuc] = useState([]);
  useEffect(() => {
    if (q.trim().length < 2) return setSonuc([]);
    let iptal = false;
    const t = setTimeout(() => {
      api(`/urunler?q=${encodeURIComponent(q)}${depo ? `&filtre=rafta&depo=${encodeURIComponent(depo)}` : ''}&limit=6`).then((d) => !iptal && setSonuc(d.liste || [])).catch(() => {});
    }, 250);
    return () => { iptal = true; clearTimeout(t); };
  }, [q, depo]);
  const ekle = (kod) => { degis((kodlar.trim() ? kodlar.trim() + '\n' : '') + kod); setQ(''); setSonuc([]); };
  return (
    <>
      <Alan etiket="Ürün ara (isteğe bağlı)" ipucu="Adı ya da koduyla arayıp tıklayın; ya da aşağıya stok kodlarını yapıştırın.">
        <input className="inp" value={q} placeholder="Ürün adı ya da kodu" onChange={(e) => setQ(e.target.value)} />
        {sonuc.length > 0 && (
          <div className="chip-list" style={{ marginTop: 6 }}>
            {sonuc.map((u) => <button key={u.id} type="button" className="chip sec-chip" onClick={() => ekle(u.code)} title={u.name}>{u.code}</button>)}
          </div>
        )}
      </Alan>
      <Alan etiket={etiket} ipucu={ipucu}>
        <textarea className="inp mono" rows={satir} value={kodlar} onChange={(e) => degis(e.target.value)} placeholder={'KAP-75311-1A740\nNGK-7938-BKR5E'} spellCheck={false} />
      </Alan>
    </>
  );
}

/** Kutudaki benzersiz kod sayısı. */
export const kodSayisi = (kodlar) => new Set(String(kodlar).split(/[,;\n\r\t]+/).map((x) => x.trim()).filter(Boolean)).size;

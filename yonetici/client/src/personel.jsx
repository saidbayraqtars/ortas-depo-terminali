import React, { useEffect } from 'react';
import { useVeri } from './lib.jsx';

/** Sayımın verileceği terminal kullanıcıları. Boş seçim: sayım herkese gider. Yalnız sayım izni ve deponun yetkisi olanlar listelenir. */
export function PersonelSecici({ depo, secili, degis }) {
  const { veri } = useVeri('/kullanicilar');
  const uygun = (veri || []).filter((u) => u.active && (!u.perms || u.perms.includes('count')) && (!u.depots || u.depots.includes(Number(depo))));
  // Depo değişince o depoda çalışamayan kişi seçili kalmasın.
  useEffect(() => {
    if (veri && secili.some((s) => !uygun.some((u) => u.username === s))) degis(secili.filter((s) => uygun.some((u) => u.username === s)));
  }, [veri, depo]);
  if (!veri) return null;
  const cevir = (ad) => degis(secili.includes(ad) ? secili.filter((x) => x !== ad) : [...secili, ad]);
  return (
    <div className="field">
      <span>Kim sayacak?</span>
      <div className="chip-list">
        <button type="button" className={`chip sec-chip kisi${secili.length ? '' : ' on'}`} onClick={() => degis([])}>Herkes</button>
        {uygun.map((u) => (
          <button type="button" key={u.username} className={`chip sec-chip kisi${secili.includes(u.username) ? ' on' : ''}`} onClick={() => cevir(u.username)}>{u.name || u.username}</button>
        ))}
      </div>
      <small className="muted">{secili.length
        ? 'Sayım yalnız seçilen kişilerin terminalinde görünür (terminal 3.3.0 gerekir). Hepsi terminalden bitirince sayım kapanır ve onaya düşer.'
        : 'Sayım deponun bütün terminallerinde görünür; siz kapatırsınız.'}</small>
    </div>
  );
}

/** "Ali (bitirdi), Ramazan" */
export const personelMetni = (l) => l.map((p) => `${p.name}${p.bittiAt ? ' (bitirdi)' : p.aktif ? '' : ' (kapalı kullanıcı)'}`).join(', ');

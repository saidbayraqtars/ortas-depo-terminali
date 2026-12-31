import React from 'react';
import { GomuluCtx, SayfaBaslik } from '../lib.jsx';
import CalisanRaporu from './Raporlar.jsx';
import SayimSonucu from './SayimSonucu.jsx';
import Hareketler from './Hareketler.jsx';
import VegaYazimlari from './VegaYazimlari.jsx';
import { KabulOzet, kabulYerineGit, KaldirmaDurumu, KaldirilanUrunler } from './Kabul.jsx';

const BekleyenYasi = () => <KabulOzet git={(k, y) => kabulYerineGit(y)} />;

/**
 * Rapor kataloğu: solda gruplanmış rapor listesi, sağda seçilen rapor. Her rapor kendi süzgeç ve dışa aktarma
 * düğmelerini taşır (Excel, Yazdır). Kalan raporlar Faz 6'da (docs/v3-tasarim.md 5.5) bu listeye eklenir.
 */
export const RAPORLAR = [
  ['Stok', [
    ['sayim-sonucu', 'Sayım sonucu (toplam)', SayimSonucu],
    ['kaldirma-durumu', 'Rafa kaldırma durumu (ürün × depo)', KaldirmaDurumu],
    ['kaldirilan', 'Rafa kaldırılan ürünler', KaldirilanUrunler],
    ['bekleyen-yas', 'Bekleyen mal ve yaşı', BekleyenYasi],
  ]],
  ['İşlemler', [
    ['calisan', 'Çalışan performansı', CalisanRaporu],
    ['hareketler', 'Rafa kaldırma günlüğü ve hareketler', Hareketler],
    ['vega-yazimlari', "Vega'ya yazılanlar", VegaYazimlari],
  ]],
];

const DUZ = RAPORLAR.flatMap(([, l]) => l);

export default function RaporKatalog({ anahtar, secim = '' }) {
  const secili = DUZ.find(([k]) => k === anahtar) || DUZ.find(([k]) => k === 'kaldirma-durumu');
  const Rapor = secili[2];
  return (
    <>
      <SayfaBaslik baslik="Raporlar" alt={secili[1]} />
      <div className="rapor-duzen">
        <nav className="card rapor-katalog no-print">
          {RAPORLAR.map(([grup, liste]) => (
            <div key={grup}>
              <div className="grup">{grup}</div>
              {liste.map(([k, ad]) => (
                <a key={k} href={`#/raporlar/${k}`} className={k === secili[0] ? 'on' : ''}>{ad}</a>
              ))}
            </div>
          ))}
        </nav>
        <div>
          <GomuluCtx.Provider value>
            <Rapor secim={secim} />
          </GomuluCtx.Provider>
        </div>
      </div>
    </>
  );
}

import React from 'react';
import { GomuluCtx, SayfaBaslik, Sekmeler } from '../lib.jsx';
import Kullanicilar from './Kullanicilar.jsx';
import Cihazlar from './Cihazlar.jsx';

/** Tek menü satırı, iki sekme: terminal kullanıcıları ve cihazlar. Sekme adresi değiştirir (#/kullanicilar, #/cihazlar). */
export default function KullanicilarCihazlar({ sekme }) {
  return (
    <>
      <SayfaBaslik baslik="Kullanıcılar ve cihazlar" alt="Terminalde kim hangi işi yapabilir, hangi cihaz bağlı" />
      <Sekmeler
        sekmeler={[['kullanicilar', 'Kullanıcılar'], ['cihazlar', 'Cihazlar']]}
        deger={sekme}
        degis={(k) => { window.location.hash = '/' + k; }}
      />
      <GomuluCtx.Provider value>
        {sekme === 'cihazlar' ? <Cihazlar /> : <Kullanicilar />}
      </GomuluCtx.Provider>
    </>
  );
}

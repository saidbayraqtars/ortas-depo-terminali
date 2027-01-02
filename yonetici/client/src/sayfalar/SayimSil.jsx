import React, { useEffect, useState } from 'react';
import { Alan, api, Btn, Icon, Modal, Secim, useApp, useDepo, useVeri } from '../lib.jsx';

/** Sayım kayıtlarını tamamen siler (İsmail, 2027-01-02: "hiç sayım yapılmamış gibi"). Raf stoku ve Vega'daki fişler kalır. */
export function SayimSil({ kapat, tamam }) {
  const { toast } = useApp();
  const { depolar, cok, depo: secili, ad: depoAdi } = useDepo();
  const [depo, setDepo] = useState(String(secili || 'hepsi'));
  const [kalsin, setKalsin] = useState(true);
  const [anladim, setAnladim] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const { veri, hata, yukleniyor, yukle } = useVeri(`/sayim-sil?depo=${encodeURIComponent(depo)}&surenKalsin=${kalsin ? 1 : 0}`, [depo, kalsin]);
  // Seçim değişince onay yeniden istenir: işaret önceki seçime aitti.
  useEffect(() => setAnladim(false), [depo, kalsin]);
  const suren = veri?.acikDonemler || [];
  const bos = veri && !veri.sayim && !veri.donem;
  const gondermeyen = (veri?.gondermeyen || []).map((g) => `${g.user || '?'} (${g.device} · ${g.no})`);
  const sil = async () => {
    setMesgul(true);
    try {
      const r = await api('/sayim-sil', { method: 'POST', body: { depo, surenKalsin: kalsin, beklenen: veri.sayim } });
      toast(`${r.sayim} sayım silindi; öncesinin yedeği: ${r.yedek}`);
      tamam();
    } catch (e) {
      toast(e.message, true);
      setAnladim(false);
      yukle({ sessiz: true });
      setMesgul(false);
    }
  };
  return (
    <Modal baslik="Sayımları sil" kapat={() => !mesgul && kapat()} alt={<><Btn onClick={kapat} disabled={mesgul}>Vazgeç</Btn><Btn kind="danger solid" icon="trash" busy={mesgul} disabled={!veri || yukleniyor || bos || !anladim} onClick={sil}>{veri?.sayim ? `${veri.sayim} sayımı sil` : 'Sil'}</Btn></>}>
      <p style={{ margin: 0 }}>Seçilen sayımlar listelerden, raporlardan ve "sayıldı" işaretlerinden kalkar; ürünler hiç sayılmamış görünür.</p>
      {cok && (
        <Alan etiket="Depo">
          <select className="inp" value={depo} disabled={mesgul} onChange={(e) => setDepo(e.target.value)}>
            <option value="hepsi">Bütün depolar</option>
            {depolar.map((d) => <option key={d.ind} value={d.ind}>{d.ad}</option>)}
          </select>
        </Alan>
      )}
      {suren.length > 0 && (
        <Alan etiket="Hangi sayımlar?" ipucu={`Süren dönem: ${suren.map((d) => `${d.ad} (${d.sayim} sayım)`).join(', ')}`}>
          <Secim deger={kalsin ? 'eski' : 'hepsi'} degis={(x) => setKalsin(x === 'eski')} secenekler={[['eski', 'Eskiler (süren dönem kalsın)'], ['hepsi', 'Hepsi']]} />
        </Alan>
      )}
      {hata && <div className="notice err"><Icon name="alert" /><p>{hata}</p></div>}
      {bos && <div className="notice info"><Icon name="info" /><p>Silinecek sayım yok.</p></div>}
      {veri && !bos && (
        <>
          <div className="notice err">
            <Icon name="warning" />
            <div>
              <p style={{ marginTop: 0 }}><b>{veri.sayim} sayım kalıcı olarak silinecek</b>{veri.depolar.length > 1 || depo === 'hepsi' ? ` (${veri.depolar.map((d) => `${d.depoAd}: ${d.sayim}`).join(', ')})` : ` (${depoAdi(depo)})`}: {veri.suren} süren, {veri.bekleyen} onay bekleyen, {veri.onayli} onaylı, {veri.iptal} iptal.</p>
              <p style={{ margin: 0 }}>Raf miktarları ve Vega stoku değişmez.{veri.fis > 0 && <> Bu sayımlardan Vega'ya yazılmış <b>{veri.fis} fiş Vega'da kalır</b> ve silme sonrası programdan geri alınamaz.</>}</p>
            </div>
          </div>
          {gondermeyen.length > 0 && <div className="notice warn"><Icon name="warning" /><p>Saymış, henüz göndermemiş: <b>{gondermeyen.slice(0, 12).join(', ')}{gondermeyen.length > 12 ? ` ve ${gondermeyen.length - 12} kişi daha` : ''}</b>. Silerseniz saydıkları terminalden de kalkar.</p></div>}
          <div className="notice info"><Icon name="info" /><p>Silmeden önce yedek alınır. Bu yedek öteki yedekler gibi sonradan kendiliğinden silinmez.</p></div>
          <label className="check"><input type="checkbox" checked={anladim} disabled={mesgul} onChange={(e) => setAnladim(e.target.checked)} /><span>Silinen sayımların programdan geri getirilemeyeceğini anladım.</span></label>
        </>
      )}
    </Modal>
  );
}

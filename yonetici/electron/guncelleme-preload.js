// Güncelleme penceresi köprüsü (kart 25): yalnız durum alır ve komut gönderir.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('guncelleme', {
  komut: (k) => ipcRenderer.send('guncelleme:komut', String(k)),
  onDurum: (cb) => ipcRenderer.on('guncelleme:durum', (_e, d) => cb(d)),
});

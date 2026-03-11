const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getSunTimes: (lat, lon, timestamp) =>
    ipcRenderer.invoke('get-sun-times', lat, lon, timestamp),
});

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 700,
    height: 820,
    minWidth: 500,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
    },
    title: 'Temporal Clock',
    backgroundColor: '#080812',
    autoHideMenuBar: true,
  });
  win.loadFile('index.html');
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('get-sun-times', (_event, lat, lon, timestamp) => {
  const suncalc = require('suncalc');
  const date = new Date(timestamp);
  const t = suncalc.getTimes(date, lat, lon);
  return {
    sunrise:   t.sunrise.getTime(),
    sunset:    t.sunset.getTime(),
    solarNoon: t.solarNoon.getTime(),
    nadir:     t.nadir.getTime(),
  };
});

const { app, BrowserWindow, shell, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');

let mainWindow = null;
let serverProc = null;

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    title: 'Kiwa Studio',
    backgroundColor: '#141517',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const targetUrl = process.env.KIWA_START_URL || `http://127.0.0.1:${port}/#/dashboard`;
  mainWindow.loadURL(targetUrl);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function startLocalServer(port) {
  const viteBin = path.join(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
  serverProc = spawn(viteBin, ['--port', String(port), '--host', '127.0.0.1'], {
    cwd: path.join(__dirname, '..'),
    stdio: 'pipe',
    env: { ...process.env, KIWA_DESKTOP: '1' },
  });
}

ipcMain.handle('kiwa:pick-video', async () => {
  const res = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'mkv', 'webm'] }],
  });
  return res.canceled ? null : res.filePaths[0];
});

app.whenReady().then(() => {
  const port = Number(process.env.KIWA_PORT || 3007);
  if (!process.env.KIWA_START_URL) {
    startLocalServer(port);
    setTimeout(() => createWindow(port), 1400);
  } else {
    createWindow(port);
  }
});

app.on('window-all-closed', () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill('SIGTERM');
  }
  if (process.platform !== 'darwin') app.quit();
});

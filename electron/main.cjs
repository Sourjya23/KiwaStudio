const { app, BrowserWindow, shell, ipcMain, dialog } = require('electron');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

let mainWindow = null;
let serverProc = null;

function findAvailablePort(preferredPort) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => {
      const fallback = net.createServer();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const chosen = typeof addr === 'object' && addr ? addr.port : preferredPort;
        fallback.close(() => resolve(chosen));
      });
    });
    tester.listen(preferredPort, '127.0.0.1', () => {
      tester.close(() => resolve(preferredPort));
    });
  });
}

function waitForServerReady(port, timeoutMs = 20000) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const probe = () => {
      const req = http.get(`http://127.0.0.1:${port}/`, (res) => {
        res.resume();
        resolve(true);
      });
      req.setTimeout(1000, () => req.destroy());
      req.on('error', () => {
        if (Date.now() - startedAt >= timeoutMs) {
          resolve(false);
          return;
        }
        setTimeout(probe, 200);
      });
    };
    probe();
  });
}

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
  const rootDir = path.join(__dirname, '..');
  const viteEntry = require.resolve('vite/bin/vite.js', { paths: [rootDir] });
  const args = app.isPackaged
    ? [viteEntry, 'preview', '--port', String(port), '--host', '127.0.0.1']
    : [viteEntry, '--port', String(port), '--host', '127.0.0.1'];

  // Spawn Vite JS entrypoint directly via Electron's bundled Node runtime (`ELECTRON_RUN_AS_NODE=1`)
  // avoiding Windows `.cmd` CVE-2024-27980 EINVAL failures and requiring no system Node install.
  serverProc = spawn(process.execPath, args, {
    cwd: rootDir,
    stdio: 'pipe',
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      KIWA_DESKTOP: '1',
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
}

function stopLocalServer() {
  if (!serverProc || serverProc.killed) return;
  const proc = serverProc;
  serverProc = null;
  try {
    proc.kill('SIGTERM');
    const forceTimer = setTimeout(() => {
      try {
        if (!proc.killed) proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 3000);
    proc.once('exit', () => clearTimeout(forceTimer));
  } catch {
    // ignore
  }
}

ipcMain.handle('kiwa:pick-video', async () => {
  const res = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'mkv', 'webm'] }],
  });
  return res.canceled ? null : res.filePaths[0];
});

app.whenReady().then(async () => {
  const preferredPort = Number(process.env.KIWA_PORT || 3007);
  if (!process.env.KIWA_START_URL) {
    const port = await findAvailablePort(preferredPort);
    startLocalServer(port);
    await waitForServerReady(port, 20000);
    createWindow(port);
  } else {
    createWindow(preferredPort);
  }
});

app.on('before-quit', () => {
  stopLocalServer();
});

app.on('window-all-closed', () => {
  stopLocalServer();
  if (process.platform !== 'darwin') app.quit();
});

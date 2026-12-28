const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

let serverProcess = null;
let mainWindow = null;
let quitting = false;
let batchOutputDir = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

function resourcesRoot() {
  if (app.isPackaged) return process.resourcesPath;
  return path.join(__dirname, "dist");
}

function iconPath() {
  const packaged = path.join(resourcesRoot(), "icons", "icon.png");
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "icons", "icon.png");
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitForServer(url, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (serverProcess && serverProcess.exitCode != null) {
      throw new Error("server-exited");
    }
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (response.ok) return;
    } catch {
      // The local server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("server-timeout");
}

function appendLog(chunk) {
  try {
    const logFile = path.join(app.getPath("userData"), "sakso.log");
    fs.appendFileSync(logFile, chunk);
  } catch {
    // Logging must never block startup.
  }
}

function runtimeToolNames() {
  return process.platform === "win32"
    ? ["yt-dlp.exe", "ffmpeg.exe", "ffprobe.exe", "deno.exe"]
    : ["yt-dlp", "ffmpeg", "ffprobe", "deno"];
}

function inspectRuntime(runtimeDir) {
  const expected = runtimeToolNames();
  appendLog(`[${new Date().toISOString()}] runtime dir: ${runtimeDir}\n`);
  if (!fs.existsSync(runtimeDir)) {
    appendLog(`[${new Date().toISOString()}] runtime dir missing\n`);
    return;
  }
  let listed = [];
  try {
    listed = fs.readdirSync(runtimeDir);
  } catch (error) {
    appendLog(`[${new Date().toISOString()}] runtime dir unreadable: ${error instanceof Error ? error.message : String(error)}\n`);
    return;
  }
  appendLog(`[${new Date().toISOString()}] runtime files: ${listed.join(", ") || "(empty)"}\n`);
  for (const name of expected) {
    const full = path.join(runtimeDir, name);
    if (!fs.existsSync(full)) {
      appendLog(`[${new Date().toISOString()}] missing tool: ${full}\n`);
      continue;
    }
    try {
      const stat = fs.statSync(full);
      appendLog(`[${new Date().toISOString()}] found tool: ${full} (${stat.size} bytes)\n`);
    } catch (error) {
      appendLog(`[${new Date().toISOString()}] unreadable tool: ${full} (${error instanceof Error ? error.message : String(error)})\n`);
    }
  }
}

function ensureServerApp() {
  const root = resourcesRoot();
  const archive = path.join(root, "sakso-server.tar");
  const appDir = app.isPackaged ? path.join(app.getPath("userData"), "server") : path.join(root, "sakso");
  const marker = path.join(appDir, ".sakso-version");
  const version = app.getVersion();
  if (fs.existsSync(path.join(appDir, "server.js")) && fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim() === version) {
    return appDir;
  }
  if (!app.isPackaged) {
    if (!fs.existsSync(path.join(appDir, "server.js"))) throw new Error("missing-server");
    return appDir;
  }
  if (!fs.existsSync(archive)) throw new Error("missing-server");
  fs.rmSync(appDir, { recursive: true, force: true });
  fs.mkdirSync(appDir, { recursive: true });
  const extracted = spawnSync("tar", ["-xf", archive, "-C", appDir], { windowsHide: true, encoding: "utf8" });
  if (extracted.status !== 0 || !fs.existsSync(path.join(appDir, "server.js"))) {
    appendLog(`[${new Date().toISOString()}] extract failed status=${extracted.status} stderr=${extracted.stderr || ""} error=${extracted.error || ""}\n`);
    throw new Error("extract-failed");
  }
  fs.writeFileSync(marker, `${version}\n`);
  return appDir;
}

async function startServer() {
  const root = resourcesRoot();
  const appDir = ensureServerApp();
  const runtimeDir = path.join(root, "runtime");
  const serverJs = path.join(appDir, "server.js");
  if (!fs.existsSync(serverJs)) {
    throw new Error("missing-server");
  }

  inspectRuntime(runtimeDir);

  const port = await freePort();
  const logFile = path.join(app.getPath("userData"), "sakso.log");
  serverProcess = spawn(process.execPath, [serverJs], {
    cwd: appDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      YT_MP3_RUNTIME_DIR: runtimeDir,
      YT_MP3_PREFER_BUNDLED: "1",
      SAKSO_DESKTOP: "1",
      SAKSO_USER_DATA: app.getPath("userData"),
      SAKSO_LOG_FILE: logFile,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  serverProcess.stdout.on("data", appendLog);
  serverProcess.stderr.on("data", appendLog);
  serverProcess.on("exit", (code) => {
    appendLog(`server exited: ${code}\n`);
    if (!quitting && mainWindow) {
      dialog.showErrorBox("Sakso", "Il server locale si è chiuso. Riavvia l'app.");
    }
  });

  await waitForServer(`http://127.0.0.1:${port}/`, 45000);
  return port;
}

function stopServer() {
  if (!serverProcess || serverProcess.killed) return;
  serverProcess.kill();
  serverProcess = null;
}

async function createWindow() {
  const port = await startServer();
  mainWindow = new BrowserWindow({
    width: 980,
    height: 820,
    minWidth: 390,
    minHeight: 640,
    title: "Sakso",
    backgroundColor: "#f3efe6",
    autoHideMenuBar: true,
    icon: iconPath(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) event.preventDefault();
  });

  session.defaultSession.on("will-download", (_event, item) => {
    if (batchOutputDir) {
      item.setSavePath(uniqueDestination(batchOutputDir, item.getFilename()));
      return;
    }
    item.setSaveDialogOptions({
      title: "Salva audio",
      defaultPath: path.join(app.getPath("downloads"), item.getFilename()),
      buttonLabel: "Salva",
    });
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}/`);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function uniqueDestination(folder, filename) {
  const parsed = path.parse(filename || "audio-youtube");
  let candidate = path.join(folder, parsed.base);
  let index = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(folder, `${parsed.name}-${index}${parsed.ext}`);
    index += 1;
  }
  return candidate;
}

ipcMain.handle("sakso:choose-output-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: "Scegli la cartella di destinazione",
    defaultPath: batchOutputDir || app.getPath("downloads"),
    buttonLabel: "Salva qui",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  batchOutputDir = result.filePaths[0];
  return batchOutputDir;
});

ipcMain.handle("sakso:clear-output-folder", async () => {
  batchOutputDir = null;
});

app.setName("Sakso");

app.whenReady().then(async () => {
  if (!gotLock) return;
  try {
    await createWindow();
  } catch (error) {
    appendLog(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
    dialog.showErrorBox(
      "Sakso",
      "Sakso non è riuscito ad avviarsi. Controlla che l'app sia stata estratta per intero e riprova.",
    );
    app.quit();
  }
});

app.on("before-quit", () => {
  quitting = true;
  stopServer();
});

app.on("window-all-closed", () => {
  quitting = true;
  stopServer();
  app.quit();
});

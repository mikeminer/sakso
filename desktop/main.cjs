// SPDX-License-Identifier: AGPL-3.0-only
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

function toolFileName(name) {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  return exe;
}

function resolveTool(runtimeDir, name) {
  const candidates = process.platform === "win32"
    ? [path.join(runtimeDir, `${name}.exe`), path.join(runtimeDir, name)]
    : [path.join(runtimeDir, name), path.join(runtimeDir, `${name}.exe`)];
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

function chmodRuntimeTools(runtimeDir) {
  if (process.platform === "win32") return;
  for (const name of ["yt-dlp", "ffmpeg", "ffprobe", "deno"]) {
    const file = path.join(runtimeDir, name);
    try {
      if (fs.existsSync(file)) fs.chmodSync(file, 0o755);
    } catch (error) {
      appendLog(`chmod failed for ${file}: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
}

function copyRuntimeTools(sourceDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of fs.readdirSync(sourceDir)) {
    const from = path.join(sourceDir, name);
    const to = path.join(destDir, name);
    const stat = fs.statSync(from);
    if (!stat.isFile()) continue;
    fs.copyFileSync(from, to);
  }
  chmodRuntimeTools(destDir);
}

function prepareRuntimeDir() {
  const sourceDir = path.join(resourcesRoot(), "runtime");
  chmodRuntimeTools(sourceDir);
  if (!app.isPackaged) return sourceDir;

  const destDir = path.join(app.getPath("userData"), "runtime");
  const marker = path.join(destDir, ".sakso-runtime-version");
  const version = app.getVersion();
  const ready = fs.existsSync(path.join(destDir, toolFileName("yt-dlp")))
    || fs.existsSync(path.join(destDir, "yt-dlp"))
    || fs.existsSync(path.join(destDir, "yt-dlp.exe"));
  if (ready && fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim() === version) {
    chmodRuntimeTools(destDir);
    return destDir;
  }
  if (!fs.existsSync(sourceDir)) {
    appendToolsLog(`bundled runtime missing: ${sourceDir}`);
    return sourceDir;
  }
  fs.rmSync(destDir, { recursive: true, force: true });
  copyRuntimeTools(sourceDir, destDir);
  fs.writeFileSync(marker, `${version}\n`);
  appendToolsLog(`copied runtime tools from ${sourceDir} to ${destDir}`);
  return destDir;
}

function appendToolsLog(line) {
  try {
    const logFile = path.join(app.getPath("userData"), "sakso-tools.log");
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Diagnostics must never block startup.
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
  const extracted = spawnSync("tar", ["-xf", archive, "-C", appDir], { windowsHide: true });
  if (extracted.status !== 0 || !fs.existsSync(path.join(appDir, "server.js"))) {
    throw new Error("extract-failed");
  }
  fs.writeFileSync(marker, `${version}\n`);
  return appDir;
}

async function startServer() {
  const appDir = ensureServerApp();
  const runtimeDir = prepareRuntimeDir();
  const serverJs = path.join(appDir, "server.js");
  if (!fs.existsSync(serverJs)) {
    throw new Error("missing-server");
  }

  const ytDlp = resolveTool(runtimeDir, "yt-dlp");
  const ffmpeg = resolveTool(runtimeDir, "ffmpeg");
  const ffprobe = resolveTool(runtimeDir, "ffprobe");
  const deno = resolveTool(runtimeDir, "deno");
  appendToolsLog(`runtimeDir=${runtimeDir}`);
  appendToolsLog(`yt-dlp=${ytDlp} exists=${fs.existsSync(ytDlp)}`);
  appendToolsLog(`ffmpeg=${ffmpeg} exists=${fs.existsSync(ffmpeg)}`);
  appendToolsLog(`ffprobe=${ffprobe} exists=${fs.existsSync(ffprobe)}`);
  appendToolsLog(`deno=${deno} exists=${fs.existsSync(deno)}`);

  const port = await freePort();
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
      YTDLP_PATH: ytDlp,
      FFMPEG_PATH: ffmpeg,
      FFPROBE_PATH: ffprobe,
      DENO_PATH: deno,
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

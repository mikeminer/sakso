import { spawnSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const version = pkg.version;
const args = parseArgs(process.argv.slice(2));

const targets = args.all
  ? [
      { platform: "linux", arch: "x64" },
      { platform: "win32", arch: "x64" },
      { platform: "darwin", arch: "arm64" },
      { platform: "darwin", arch: "x64" },
    ]
  : [{ platform: args.platform || hostPlatform(), arch: args.arch || process.arch }];

let builtNext = false;
for (const target of targets) {
  await packageTarget(target.platform, target.arch, !builtNext);
  builtNext = true;
}

function parseArgs(argv) {
  const parsed = { all: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--all") parsed.all = true;
    else if (value === "--platform") parsed.platform = argv[++index];
    else if (value === "--arch") parsed.arch = argv[++index];
  }
  return parsed;
}

function hostPlatform() {
  if (process.platform === "win32") return "win32";
  if (process.platform === "darwin") return "darwin";
  return "linux";
}

async function packageTarget(platform, arch, buildNext) {
  run(process.execPath, [
    path.join(root, "scripts", "prepare-desktop.mjs"),
    "--platform",
    platform,
    "--arch",
    arch,
    ...(buildNext ? [] : ["--skip-next"]),
  ]);
  await assertRuntimeTools(platform);

  if (platform === "darwin" && process.platform !== "darwin") {
    await packageMacFromLinux(arch);
    return;
  }

  const builderArgs = ["electron-builder", "--config", "electron-builder.yml"];
  if (platform === "linux") builderArgs.push("--linux", "AppImage", "deb", `--${arch}`);
  else if (platform === "win32") builderArgs.push("--win", "portable", `--${arch}`);
  else builderArgs.push("--mac", "zip", "dmg", `--${arch}`);

  run("npx", builderArgs, {
    env: {
      ...process.env,
      CSC_IDENTITY_AUTO_DISCOVERY: "false",
    },
  });
}

async function packageMacFromLinux(arch) {
  const stage = path.join(root, "desktop", "stage-mac");
  const outDir = path.join(root, "desktop", "out", `mac-${arch}`);
  await rm(stage, { recursive: true, force: true });
  await rm(outDir, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  await cp(path.join(root, "desktop", "main.cjs"), path.join(stage, "main.cjs"));
  await cp(path.join(root, "desktop", "preload.cjs"), path.join(stage, "preload.cjs"));
  await writeFile(
    path.join(stage, "package.json"),
    `${JSON.stringify({ name: "sakso", productName: "Sakso", version, main: "main.cjs" }, null, 2)}\n`,
  );

  run("npx", [
    "electron-packager",
    stage,
    "Sakso",
    "--platform=darwin",
    `--arch=${arch}`,
    "--electron-version=45.8.2",
    `--out=${outDir}`,
    "--overwrite",
    "--asar",
    `--icon=${path.join(root, "desktop", "icons", "icon.icns")}`,
    "--app-bundle-id=it.industriecibernetiche.sakso",
    "--app-category-type=public.app-category.music",
    `--app-version=${version}`,
    `--extra-resource=${path.join(root, "desktop", "dist", "sakso-server.tar")}`,
    `--extra-resource=${path.join(root, "desktop", "dist", "runtime")}`,
    `--extra-resource=${path.join(root, "desktop", "icons")}`,
  ]);

  const appBundle = await findApp(outDir);
  if (!appBundle) throw new Error(`Bundle macOS ${arch} non trovato`);

  const zipName = `Sakso-${version}-macos-${arch}.zip`;
  const zipPath = path.join(root, "desktop", "out", zipName);
  await rm(zipPath, { force: true });
  run("zip", ["-r", "-y", zipPath, path.basename(appBundle)], { cwd: path.dirname(appBundle) });
  console.log(`Creato ${zipPath}`);
}

async function findApp(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name.endsWith(".app")) return full;
    if (entry.isDirectory()) {
      const nested = await findApp(full);
      if (nested) return nested;
    }
  }
  return null;
}

async function assertRuntimeTools(platform) {
  const runtimeDir = path.join(root, "desktop", "dist", "runtime");
  const exe = platform === "win32" ? ".exe" : "";
  const required = [`yt-dlp${exe}`, `ffmpeg${exe}`, `ffprobe${exe}`, `deno${exe}`];
  for (const name of required) {
    const full = path.join(runtimeDir, name);
    const info = await stat(full);
    if (!info.isFile() || info.size < 1000) {
      throw new Error(`Strumento desktop mancante o incompleto: ${full}`);
    }
  }
}

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: options.cwd || root,
    stdio: "inherit",
    env: options.env || process.env,
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(" ")} non riuscito`);
  }
}

await stat(path.join(root, "package.json"));

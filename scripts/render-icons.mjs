// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iconDir = path.join(root, "desktop", "icons");
const svg = path.join(iconDir, "icon.svg");
const work = path.join(root, "desktop", "cache", "icons");

mkdirSync(work, { recursive: true });

const html = path.join(work, "icon.html");
writeFileSync(
  html,
  `<!doctype html><html><body style="margin:0;background:transparent"><img src="${svg}" width="1024" height="1024"></body></html>`,
);

const chrome = process.env.CHROME_PATH || "google-chrome";
const shot = spawnSync(
  "timeout",
  [
    "25",
    chrome,
    "--headless",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--default-background-color=00000000",
    "--window-size=1024,1024",
    `--screenshot=${path.join(work, "icon-1024.png")}`,
    `file://${html}`,
  ],
  { stdio: "inherit" },
);
if (shot.status !== 0 && shot.status !== 124) {
  throw new Error("Impossibile renderizzare l'icona Sakso");
}
try {
  const rendered = spawnSync("gm", ["identify", path.join(work, "icon-1024.png")], { encoding: "utf8" });
  if (rendered.status !== 0) throw new Error("missing");
} catch {
  throw new Error("Impossibile renderizzare l'icona Sakso");
}

const sizes = [16, 32, 48, 64, 128, 256, 512, 1024];
for (const size of sizes) {
  const target = path.join(iconDir, `icon-${size}.png`);
  const converted = spawnSync("gm", ["convert", path.join(work, "icon-1024.png"), "-resize", `${size}x${size}`, target], {
    stdio: "inherit",
  });
  if (converted.status !== 0) throw new Error(`Icona ${size}px non creata`);
}

copyFileSync(path.join(iconDir, "icon-512.png"), path.join(iconDir, "icon.png"));

const ico = spawnSync(
  process.execPath,
  [
    path.join(root, "node_modules", "png-to-ico", "bin", "cli.js"),
    path.join(iconDir, "icon-256.png"),
  ],
  { encoding: "buffer" },
);
if (ico.status !== 0) {
  throw new Error(ico.stderr?.toString() || "Icona .ico non creata");
}
writeFileSync(path.join(iconDir, "icon.ico"), ico.stdout);

const icns = spawnSync(
  "png2icns",
  [
    path.join(iconDir, "icon.icns"),
    path.join(iconDir, "icon-16.png"),
    path.join(iconDir, "icon-32.png"),
    path.join(iconDir, "icon-48.png"),
    path.join(iconDir, "icon-128.png"),
    path.join(iconDir, "icon-256.png"),
    path.join(iconDir, "icon-512.png"),
    path.join(iconDir, "icon-1024.png"),
  ],
  { stdio: "inherit" },
);
if (icns.status !== 0) throw new Error("Icona .icns non creata");

rmSync(work, { recursive: true, force: true });
console.log("Icone Sakso pronte in desktop/icons");

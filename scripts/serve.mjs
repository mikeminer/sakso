#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = process.env.PORT || "7890";
const host = process.env.HOST || "127.0.0.1";

process.env.PORT = port;
process.env.HOST = host;
process.env.YT_MP3_RUNTIME_DIR ||= path.join(root, ".runtime");

await runNode([path.join(root, "scripts", "fetch-runtime.mjs")]);

if (await needsBuild()) {
  console.log("Compilo Sakso...");
  await runNode([path.join(root, "node_modules", "next", "dist", "bin", "next"), "build"]);
} else {
  console.log("Build già presente, salto next build.");
}

console.log(`Sakso in ascolto su http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
await runNode(
  [
    path.join(root, "node_modules", "next", "dist", "bin", "next"),
    "start",
    "--hostname",
    host,
    "--port",
    port,
  ],
  { inheritEnv: true },
);

async function needsBuild() {
  const buildIdPath = path.join(root, ".next", "BUILD_ID");
  let buildStat;
  try {
    buildStat = await stat(buildIdPath);
  } catch {
    return true;
  }

  const watched = [
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "tsconfig.json",
    "app",
    "lib",
    "public",
  ];

  for (const relative of watched) {
    if (await isNewerThan(path.join(root, relative), buildStat.mtimeMs)) return true;
  }
  return false;
}

async function isNewerThan(target, mtimeMs) {
  let info;
  try {
    info = await stat(target);
  } catch {
    return false;
  }
  if (info.mtimeMs > mtimeMs) return true;
  if (!info.isDirectory()) return false;
  const entries = await readdir(target, { withFileTypes: true });
  for (const entry of entries) {
    if (await isNewerThan(path.join(target, entry.name), mtimeMs)) return true;
  }
  return false;
}

function runNode(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      stdio: "inherit",
      env: options.inheritEnv ? process.env : { ...process.env },
    });
    const forward = (signal) => {
      if (!child.killed) child.kill(signal);
    };
    process.on("SIGINT", forward);
    process.on("SIGTERM", forward);
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      process.off("SIGINT", forward);
      process.off("SIGTERM", forward);
      if (code === 0 || signal === "SIGINT" || signal === "SIGTERM") resolve();
      else reject(new Error(`${args.join(" ")} è uscito con codice ${code ?? 1}`));
    });
  });
}

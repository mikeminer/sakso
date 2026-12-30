// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = process.env.PORT || "43123";
const host = process.env.HOST || "0.0.0.0";
const mode = process.argv[2] === "dev" ? "dev" : "start";

const ensure = spawn(process.execPath, [path.join(root, "scripts", "ensure-runtime.mjs")], {
  cwd: root,
  stdio: "inherit",
});

ensure.on("exit", (code) => {
  if (code !== 0) {
    console.error("Audio tools were not ready at startup. The server will start and API routes will return JSON errors if a tool is missing.");
  }
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, mode, "--hostname", host, "--port", port], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (nextCode) => process.exit(nextCode ?? 1));
});

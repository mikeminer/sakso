// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const fetchRuntime = spawn(process.execPath, [path.join(root, "scripts", "fetch-runtime.mjs")], {
  stdio: "inherit",
  cwd: root,
});

fetchRuntime.on("exit", (fetchCode) => {
  if (fetchCode !== 0) {
    console.error("Download degli strumenti audio non riuscito. Provo comunque a risolverli dal sistema o da .runtime.");
  }

  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", path.join(root, "scripts", "ensure-runtime.ts")],
    { stdio: "inherit", cwd: root },
  );

  child.on("exit", (code) => {
    process.exit(code ?? 1);
  });
});

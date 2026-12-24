import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const child = spawn(
  process.execPath,
  ["--experimental-strip-types", path.join(root, "scripts", "ensure-runtime.ts")],
  { stdio: "inherit", cwd: root },
);

child.on("exit", (code) => {
  process.exit(code ?? 1);
});

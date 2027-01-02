import { mkdirSync } from "node:fs";
mkdirSync(".local", { recursive: true });
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
if (!existsSync(".dev.vars"))
  writeFileSync(
    ".dev.vars",
    "TOKEN_SECRET=" + randomBytes(32).toString("hex") + "\n",
    { mode: 0o600 },
  );
for (const file of ["directory", "auth"])
  execFileSync(
    "wrangler",
    ["d1", "execute", "directory", "--local", "--file=db/" + file + ".sql"],
    { stdio: "inherit" },
  );
execFileSync("vite", ["build", "web"], { stdio: "inherit" });

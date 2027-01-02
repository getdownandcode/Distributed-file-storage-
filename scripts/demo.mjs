import { signLink } from "../shared/token.ts";
import { readFileSync } from "node:fs";
const token = await signLink(
  readFileSync(".dev.vars", "utf8").trim().split("=")[1],
  true,
);
import { spawn } from "node:child_process";
console.log(
  "Open this one-time owner setup link in your browser:\nhttp://localhost:8787/#" +
    encodeURIComponent(token),
);
const child = spawn(
  "wrangler",
  ["dev", "--local", "--ip", "127.0.0.1", "--port", "8787"],
  { stdio: "inherit" },
);
child.on("exit", (code) => (process.exitCode = code ?? 0));

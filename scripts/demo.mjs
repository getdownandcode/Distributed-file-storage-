import { token } from "./server.mjs";
import { spawn } from "node:child_process";
console.log(
  "Open this private one-hour demo link in your browser:\nhttp://127.0.0.1:8787/#" +
    encodeURIComponent(token),
);
const child = spawn(
  "wrangler",
  ["dev", "--local", "--ip", "127.0.0.1", "--port", "8787"],
  { stdio: "inherit" },
);
child.on("exit", (code) => (process.exitCode = code ?? 0));

import { spawn, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { issue, signLink } from "../shared/token.ts";
import { readFileSync } from "node:fs";
const secret = readFileSync(".dev.vars", "utf8").trim().split("=")[1];
export const browserLink = async (owner = false) =>
  "http://localhost:8819/#" + encodeURIComponent(await signLink(secret, owner));
export const token = await issue(secret, "alex", "studio");
export const origin = "http://127.0.0.1:8819";
export async function start(state = ".local/test-state", hosted = false) {
  const config = hosted ? ["-c", "wrangler.hosted.json"] : [];
  execFileSync(
    "node_modules/.bin/wrangler",
    [
      "d1",
      "execute",
      hosted ? "file-lab-directory" : "directory",
      ...config,
      "--local",
      "--persist-to",
      state,
      "--file=db/auth.sql",
    ],
    { stdio: "ignore" },
  );
  const server = spawn(
    "node_modules/.bin/wrangler",
    [
      "dev",
      ...config,
      "--local",
      "--port",
      "8819",
      "--persist-to",
      state,
      "--inspector-port",
      "0",
    ],
    { stdio: "inherit" },
  );
  const exit = once(server, "exit");
  const stop = async () => {
    server.kill();
    await exit;
  };
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error("Wrangler stopped");
    const r = await fetch(origin + "/me").catch(() => null);
    if (r?.status === 401) return stop;
    await delay(100);
  }
  await stop();
  throw Error("Server failed to start");
}

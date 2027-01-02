import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { issue, signLink } from "../shared/token.ts";
import { upload } from "../shared/upload.ts";
import { scan } from "../shared/chunk.ts";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const base = "https://distributed-file-lab.amarkerpala59.workers.dev";
const path = ".local/hosted-secret.json";
const { TOKEN_SECRET } = JSON.parse(readFileSync(path, "utf8"));
const token = await issue(TOKEN_SECRET, "alex", "studio");
const link =
  base +
  "/#" +
  encodeURIComponent(
    await signLink(
      TOKEN_SECRET,
      process.argv[2] === "open",
      process.argv[2] === "viewer" ? "sam" : "alex",
    ),
  );
if (process.argv[2] === "open") {
  execFileSync("/usr/bin/open", [link]);
} else if (["link", "viewer"].includes(process.argv[2])) {
  console.log("Single-use link (open within five minutes)\n" + link);
} else if (process.argv[2] === "check") {
  const headers = { Authorization: "Bearer " + token };
  assert.equal((await fetch(base + "/me")).status, 401);
  const me = await fetch(base + "/me", { headers });
  assert.equal(me.status, 200);
  console.log("Verified private API and authorized editor");
  const blob = new Blob([
    new Uint8Array(550000).map((_, i) => i % 251),
    crypto.randomUUID(),
  ]);
  const manifest = await scan(blob.stream());
  const result = await upload({
    base,
    token,
    name: "check-" + crypto.randomUUID() + ".bin",
    manifest,
    save: () => {},
    read: ({ offset, size }) => blob.slice(offset, offset + size).arrayBuffer(),
  });
  const file = base + "/files/" + result.fileId;
  try {
    const r = await fetch(file + "/content", {
      headers: { ...headers, Range: "bytes=262140-262150" },
    });
    assert.equal(r.status, 206);
    assert.deepEqual(
      await r.arrayBuffer(),
      await blob.slice(262140, 262151).arrayBuffer(),
    );
    const full = await fetch(file + "/content", { headers });
    assert.deepEqual(await full.arrayBuffer(), await blob.arrayBuffer());
    console.log("Uploaded, read range and matched all", blob.size, "bytes");
    for (let i = 0; i < 12; i++) {
      const metrics = await (
        await fetch(base + "/metrics", { headers })
      ).json();
      if (metrics.lag.length >= 3) {
        console.log(
          "Completed jobs",
          metrics.lag.length,
          "dead letters",
          metrics.dead,
        );
        break;
      }
      await wait(1500);
      if (i === 11) throw Error("No queue completions yet");
    }
  } finally {
    assert.equal(
      (await fetch(file, { method: "DELETE", headers })).status,
      204,
    );
    console.log("Removed temporary file");
  }
}

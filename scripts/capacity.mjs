// Generate 256 distinct 8 MiB chunks in memory, then stream every byte back.
// Run against the hosted storage profile in a temporary local Wrangler directory.
import { mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { origin, start, token } from "./server.mjs";
import { upload } from "../shared/upload.ts";

const size = 2 ** 31;
const partSize = 8 * 1024 ** 2;
const part = (offset) => new Uint8Array(partSize).fill(offset / partSize);
const state = mkdtempSync(".local/capacity-");
const headers = { Authorization: "Bearer " + token };
let stop;
try {
  execFileSync("node_modules/.bin/wrangler", [
    "d1",
    "execute",
    "file-lab-directory",
    "-c",
    "wrangler.hosted.json",
    "--local",
    "--persist-to",
    state,
    "--file=db/directory.sql",
  ]);
  stop = await start(state, true);
  const chunks = [];
  const source = createHash("sha256");
  for (let offset = 0; offset < size; offset += partSize) {
    const bytes = part(offset);
    source.update(bytes);
    const hash = createHash("sha256").update(bytes).digest("hex");
    chunks.push({ offset, size: partSize, hash });
  }
  const sha256 = source.digest("hex");
  const result = await upload({
    base: origin,
    token,
    name: "capacity.bin",
    manifest: { size, sha256, chunks },
    read: async ({ offset }) => part(offset).buffer,
    save: () => {},
  });
  assert.equal(result.sent, size);
  const metrics = await (await fetch(origin + "/metrics", { headers })).json();
  assert.deepEqual(
    metrics.shards.map((s) => s.bytes),
    Array(8).fill(size / 8),
  );
  console.log("PASS 2 GiB stored across eight shards");
  const download = createHash("sha256");
  const url = origin + "/files/" + result.fileId + "/content";
  let received = 0;
  while (received < size) {
    const response = await fetch(url, {
      headers: { ...headers, Range: "bytes=" + received + "-" },
    });
    assert.equal(response.status, 206);
    const before = received;
    for await (const bytes of response.body) {
      download.update(bytes);
      received += bytes.length;
    }
    assert(received > before);
  }
  assert.equal(received, size);
  assert.equal(download.digest("hex"), sha256);
  console.log("PASS SHA-256 matched all", received, "bytes");
} finally {
  await stop?.();
  rmSync(state, { recursive: true, force: true });
}

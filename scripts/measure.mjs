import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  openAsBlob,
  createReadStream,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { scan, MiB } from "../shared/chunk.ts";
import { upload } from "../shared/upload.ts";
import { origin, start, token } from "./server.mjs";

const mode = process.argv[2];
const file = mode === "large" ? 1500000000 : 64 * MiB;
const report = [];
async function generate(path) {
  const handle = await open(path, "wx");
  try {
    let seed = 123456;
    const buffer = Buffer.alloc(MiB);
    for (let pos = 0; pos < file; pos += MiB) {
      for (let j = 0; j < buffer.length; j += 4) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        buffer.writeUInt32LE(seed >>> 0, j);
      }
      await handle.writeFile(buffer.subarray(0, Math.min(MiB, file - pos)));
    }
  } finally {
    await handle.close();
  }
}

async function transfer(path, target, concurrency, manifest) {
  const blob = await openAsBlob(path);
  const result = await upload({
    base: origin,
    token,
    name: path.split("/").pop(),
    manifest,
    concurrency,
    read: ({ offset, size }) => blob.slice(offset, offset + size).arrayBuffer(),
    save: () => {},
  });
  const { fileId, sent, totalMs, commitMs, retries } = result;
  const row = {
    target,
    concurrency,
    meanMiB: manifest.size / MiB / manifest.chunks.length,
    sent,
    totalMs,
    commitMs,
    retries,
    mibPerSecond: ((sent / MiB) * 1000) / totalMs,
  };
  console.log("MEASURE", JSON.stringify(row));
  report.push(row);
  return fileId;
}
async function verify(id, manifest) {
  const hash = createHash("sha256");
  let pos = 0;
  while (pos < manifest.size) {
    const response = await fetch(origin + "/files/" + id + "/content", {
      headers: {
        Authorization: "Bearer " + token,
        Range: "bytes=" + pos + "-",
      },
    });
    assert.equal(response.status, 206);
    const start = pos;
    for await (const block of response.body) {
      pos += block.length;
      hash.update(block);
    }
    assert.ok(pos > start);
  }
  assert.equal(pos, manifest.size);
  assert.equal(hash.digest("hex"), manifest.sha256);
  console.log("VERIFIED", pos, "bytes");
}
async function isolated(fn) {
  const dir = mkdtempSync(".local/measure-");
  try {
    execFileSync(
      "node_modules/.bin/wrangler",
      [
        "d1",
        "execute",
        "directory",
        "--local",
        "--persist-to",
        dir,
        "--file=db/directory.sql",
      ],
      { stdio: "ignore" },
    );
    const stop = await start(dir);
    try {
      await fn();
    } finally {
      await stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
execFileSync(
  "node",
  [
    "scripts/disk.mjs",
    String(mode === "movie" ? 950000000 : file * 2 + 450000000),
  ],
  { stdio: "inherit" },
);
if (mode === "movie") {
  await isolated(async () => {
    for (const name of ["movie.mp4", "insert.bin", "append.bin"]) {
      const path = "data/" + name;
      const manifest = await scan(createReadStream(path));
      const id = await transfer(path, 4, 4, manifest);
      if (name === "insert.bin") {
        const percent = (report.at(-1).sent / manifest.size) * 100;
        console.log("INSERT", percent, "%");
        assert.ok(percent < 5);
      }
      await verify(id, manifest);
    }
  });
} else {
  const dir = mkdtempSync(".local/input-");
  try {
    const path = dir + "/seed.bin";
    await generate(path);
    for (const target of mode === "large" ? [4] : [2, 4, 8]) {
      const manifest = await scan(createReadStream(path), target);
      for (const concurrency of mode === "large" ? [4] : [1, 4, 8]) {
        await isolated(async () => {
          const id = await transfer(path, target, concurrency, manifest);
          assert.equal(report.at(-1).sent, file);
          if (mode === "large") await verify(id, manifest);
        });
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
writeFileSync(".local/" + mode + ".json", JSON.stringify(report, null, 2));

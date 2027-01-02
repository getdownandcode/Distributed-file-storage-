import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { it, expect } from "vitest";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
it("rejects oversized files and corrupted bytes, reads across SQLite pages and cleans up", async () => {
  const stub = env.WORKSPACES.getByName("hosted");
  const call = (path: string, body: unknown) =>
    stub.fetch("https://local" + path, {
      method: "POST",
      body: JSON.stringify(body),
    });
  const bytes = Uint8Array.from({ length: 786435 }, (_, i) => i % 251);
  const hash = bytesToHex(sha256(bytes));
  const upload = {
    fileName: "sample",
    baseVersion: 0,
    size: bytes.length,
    sha256: hash,
  };
  expect((await call("/uploads", { ...upload, size: 2 ** 31 })).status).toBe(
    200,
  );
  expect(
    (await call("/uploads", { ...upload, size: 2 ** 31 + 1 })).status,
  ).toBe(413);
  const { fileId, uploadId } = await (
    await call("/uploads", upload)
  ).json<{ fileId: string; uploadId: string }>();
  const root = "/uploads/" + uploadId;
  const put = (body: Uint8Array<ArrayBuffer>) =>
    stub.fetch("https://local" + root + "/chunks/" + hash, {
      method: "PUT",
      body,
    });
  expect((await put(new Uint8Array(3))).status).toBe(422);
  expect((await put(bytes)).status).toBe(204);
  expect(
    (await call(root + "/commit", { chunks: [{ hash, size: bytes.length }] }))
      .status,
  ).toBe(200);
  const url = "https://local/files/" + fileId;
  const read = await stub.fetch(url + "/content", {
    headers: { Range: "bytes=262140-262150" },
  });
  expect(read.status).toBe(206);
  expect(new Uint8Array(await read.arrayBuffer())).toEqual(
    bytes.slice(262140, 262151),
  );
  const full = await stub.fetch(url + "/content");
  expect(bytesToHex(sha256(new Uint8Array(await full.arrayBuffer())))).toBe(
    hash,
  );
  expect((await stub.fetch(url, { method: "DELETE" })).status).toBe(204);
  await stub.collect();
  // Keep the normal grace period during upload. Only age the deleted file.
  await runInDurableObject(stub, (_, state) => {
    const sql = state.storage.sql;
    expect(sql.exec("SELECT hash FROM chunks").one().hash).toBe(hash);
    sql.exec("UPDATE chunks SET last_used_at=0 WHERE hash=?", hash);
  });
  await stub.collect();
  expect(
    await (
      await call(root + "/check", { chunks: [{ hash, size: bytes.length }] })
    ).json(),
  ).toEqual({ missing: [hash] });
});

it("commits a 2 GiB deduplicated manifest and seeks across shards near EOF", async () => {
  const stub = env.WORKSPACES.getByName("large");
  const base = "https://local";
  const post = (path: string, data: unknown) =>
    stub.fetch(base + path, { method: "POST", body: JSON.stringify(data) });
  const size = 2 ** 31;
  const { fileId, uploadId } = await (
    await post("/uploads", {
      fileName: "large.mp4",
      baseVersion: 0,
      sha256: "a".repeat(64),
      size,
    })
  ).json<{ fileId: string; uploadId: string }>();
  const root = "/uploads/" + uploadId;
  const parts: { hash: string; size: number }[] = [];
  for (let i = 0; i < 8; i++) {
    const body = new Uint8Array(2 ** 20).fill(i);
    const hash = bytesToHex(sha256(body));
    expect(
      (
        await stub.fetch(base + root + "/chunks/" + hash, {
          method: "PUT",
          body,
        })
      ).status,
    ).toBe(204);
    parts.push({ hash, size: body.length });
  }
  const chunks = Array.from({ length: 2048 }, (_, i) => parts[i % 8]);
  expect((await post(root + "/commit", { chunks })).status).toBe(200);
  const metrics = await (
    await stub.fetch(base + "/metrics")
  ).json<{ shards: unknown[] }>();
  expect(metrics.shards).toHaveLength(8);
  const boundary = size - 2 ** 20;
  const read = await stub.fetch(base + "/files/" + fileId + "/content", {
    headers: { Range: `bytes=${boundary - 2}-${boundary + 1}` },
  });
  expect(read.headers.get("Content-Range")).toBe(
    `bytes ${boundary - 2}-${boundary + 1}/${size}`,
  );
  expect([...new Uint8Array(await read.arrayBuffer())]).toEqual([6, 6, 7, 7]);
});

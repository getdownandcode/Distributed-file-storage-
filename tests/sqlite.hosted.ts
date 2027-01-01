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
  expect((await call("/uploads", { ...upload, size: 33554433 })).status).toBe(
    413,
  );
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
  expect(
    await (
      await call(root + "/check", { chunks: [{ hash, size: bytes.length }] })
    ).json(),
  ).toEqual({ missing: [hash] });
});

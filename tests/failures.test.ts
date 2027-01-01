import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { it, expect } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { upload } from "../shared/upload";
import type { Session } from "../shared/upload";
const digest = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
const base = "http://localhost";
it("rejects corruption and fences a deleting chunk until the next PUT", async () => {
  const stub = env.WORKSPACES.getByName("race");
  const bytes = new Uint8Array([1, 2, 3]);
  const hash = digest(bytes);
  const { uploadId } = await (
    await stub.fetch(base + "/uploads", {
      method: "POST",
      body: JSON.stringify({
        fileName: "race",
        size: 3,
        sha256: hash,
        baseVersion: 0,
      }),
    })
  ).json<Session>();
  const root = base + "/uploads/" + uploadId;
  const put = (body: Uint8Array<ArrayBuffer>) =>
    stub.fetch(root + "/chunks/" + hash, { method: "PUT", body });
  const commit = () =>
    stub.fetch(root + "/commit", {
      method: "POST",
      body: JSON.stringify({ chunks: [{ hash, size: 3 }] }),
    });
  expect((await put(new Uint8Array([3, 2, 1]))).status).toBe(422);
  expect((await commit()).status).toBe(409);
  expect((await put(bytes)).ok).toBe(true);
  await stub.collect();
  expect((await commit()).status).toBe(409);
  await put(bytes);
  // Freeze the exact state between the reservation and the R2 delete.
  await runInDurableObject(stub, (_, state) => {
    state.storage.sql.exec("UPDATE chunks SET state='deleting'");
  });
  expect((await put(bytes)).status).toBe(409);
  expect((await commit()).status).toBe(409);
  await stub.collect();
  expect((await put(bytes)).status).toBe(204);
  expect((await commit()).status).toBe(200);
  await stub.collect();
  expect(await env.BYTES.head("ws/race/" + hash)).toBeTruthy();
});
it("survives 100 seeded upload failures and repeated commits", async () => {
  let seed = 721;
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  let failed = 0,
    resumed = 0,
    references = 0;
  for (let i = 0; i < 100; i++) {
    const stub = env.WORKSPACES.getByName("random-" + i);
    const width = 1 + (random() % 2000);
    const bytes = Uint8Array.from(
      { length: width * (2 + (random() % 5)) },
      () => random() & 255,
    );
    const chunks: import("../shared/chunk").Chunk[] = [];
    for (let offset = 0; offset < bytes.length; offset += width)
      chunks.push({
        offset,
        size: width,
        hash: digest(bytes.subarray(offset, offset + width)),
      });
    const index = random() % chunks.length;
    const saved = await (
      await stub.fetch(base + "/uploads", {
        method: "POST",
        body: JSON.stringify({
          fileName: "random",
          size: bytes.length,
          sha256: digest(bytes),
          baseVersion: 0,
        }),
      })
    ).json<Session>();
    const path = base + "/uploads/" + saved.uploadId;
    const first = chunks[(index + 1) % chunks.length];
    await stub.fetch(path + "/chunks/" + first.hash, {
      method: "PUT",
      body: bytes.slice(first.offset, first.offset + width),
    });
    let fail = true;
    const result = await upload({
      name: "random",
      base,
      token: "",
      manifest: { chunks, size: bytes.length, sha256: digest(bytes) },
      saved,
      save: () => {},
      read: async (c) => bytes.slice(c.offset, c.offset + c.size).buffer,
      send: async (url, init) => {
        if (fail && String(url).endsWith(chunks[index].hash)) {
          fail = false;
          failed++;
          if (random() % 2) throw Error("Connection lost");
          return new Response(null, { status: 503 });
        }
        return stub.fetch(String(url), init);
      },
    });
    if (result.resumed) resumed++;
    const duplicate = await stub.fetch(path + "/commit", {
      method: "POST",
      body: JSON.stringify({ chunks }),
    });
    expect(await duplicate.json()).toEqual({
      version: 1,
      fileId: saved.fileId,
    });
    const file = base + "/files/" + saved.fileId;
    const download = await stub.fetch(file + "/content");
    expect(digest(new Uint8Array(await download.arrayBuffer()))).toBe(
      digest(bytes),
    );
    const manifest = await (
      await stub.fetch(file + "/manifest")
    ).json<{ chunks: { hash: string }[] }>();
    for (const { hash } of manifest.chunks) {
      expect(await env.BYTES.head("ws/random-" + i + "/" + hash)).toBeTruthy();
      references++;
    }
  }
  expect(failed).toBe(100);
  expect(resumed).toBe(100);
  console.log({ failed, resumed, references });
}, 120000);

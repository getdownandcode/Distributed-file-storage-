import { env } from "cloudflare:workers";
import { it, expect } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
const readText = async (response: Response) =>
  new TextDecoder().decode(await response.arrayBuffer());
const digest = (data: string) =>
  bytesToHex(sha256(new TextEncoder().encode(data)));
const api = (path: string, body?: unknown) =>
  env.WORKSPACES.getByName("studio").fetch(
    "http://localhost" + path,
    body === undefined
      ? {}
      : typeof body === "string"
        ? { method: "PUT", body }
        : { method: "POST", body: JSON.stringify(body) },
  );
const parts = ["abc", "def", "abc"];
const chunks = parts.map((data) => ({ hash: digest(data), size: data.length }));
const metadata = {
  fileName: "example.txt",
  baseVersion: 0,
  size: 9,
  sha256: digest(parts.join("")),
};
it("only exposes a complete version and downloads in order", async () => {
  const { uploadId, fileId } = await (
    await api("/uploads", metadata)
  ).json<any>();
  const root = "/uploads/" + uploadId;
  expect(await (await api(root + "/check", { chunks })).json()).toEqual({
    missing: [chunks[0].hash, chunks[1].hash],
  });
  for (const data of ["abc", "def"]) {
    expect((await api(root + "/chunks/" + digest(data), data)).status).toBe(
      204,
    );
    if (data === "abc") {
      expect((await api(root + "/commit", { chunks })).status).toBe(409);
      expect(await (await api("/files")).json()).toEqual([]);
    }
  }
  expect((await api(root + "/commit", { chunks })).status).toBe(200);
  const result = await readText(await api("/files/" + fileId + "/content"));
  expect(digest(result)).toBe(metadata.sha256);
  expect(await env.BYTES.head("ws/studio/" + chunks[0].hash)).toBeTruthy();
});
it("ranges span chunks, clamp at EOF and reject invalid offsets", async () => {
  const { uploadId, fileId } = await (
    await api("/uploads", metadata)
  ).json<any>();
  for (const data of parts)
    await api("/uploads/" + uploadId + "/chunks/" + digest(data), data);
  await api("/uploads/" + uploadId + "/commit", { chunks });
  for (const [range, expected] of Object.entries({
    "2-5": "cdef",
    "-3": "abc",
    "7-": "bc",
    "8-40": "c",
    "9-": "",
    "4-2": "",
    "0-1,3-4": "",
  })) {
    const response = await env.WORKSPACES.getByName("studio").fetch(
      "http://localhost/files/" + fileId + "/content",
      { headers: { Range: "bytes=" + range } },
    );
    expect(response.status).toBe(expected ? 206 : 416);
    expect(response.headers.get("Content-Range")).toMatch(/\/9$/);
    expect(await readText(response)).toBe(expected);
  }
});
it("preserves concurrent edits and collects only orphaned bytes", async () => {
  const stub = env.WORKSPACES.getByName("studio");
  const data = "version history";
  const hash = digest(data);
  const chunks = [{ size: data.length, hash }];
  async function begin(fileId?: string) {
    const res = await api("/uploads", {
      ...metadata,
      size: data.length,
      sha256: hash,
      fileId,
      baseVersion: fileId ? 1 : 0,
    });
    const { uploadId } = await res.json<{ uploadId: string }>();
    return "/uploads/" + uploadId;
  }
  const commit = async (root: string) =>
    (await api(root + "/commit", { chunks })).json<{
      version: number;
      fileId: string;
    }>();
  const one = await begin();
  await api(one + "/chunks/" + hash, data);
  const { fileId } = await commit(one);
  const left = await begin(fileId),
    right = await begin(fileId);
  expect(await commit(left)).toEqual({ version: 2, fileId });
  const copy = await commit(right);
  expect(copy.fileId).not.toBe(fileId);
  expect(await commit(right)).toEqual(copy);
  async function remove(id: string) {
    await stub.fetch("http://localhost/files/" + id, { method: "DELETE" });
    await stub.collect();
  }
  await remove(fileId);
  expect(await readText(await api("/files/" + copy.fileId + "/content"))).toBe(
    data,
  );
  await remove(copy.fileId);
  expect(await env.BYTES.head("ws/studio/" + hash)).toBeNull();
});
it("publishes committed IDs, ignores stale work and records duplicate jobs once", async () => {
  const { runInDurableObject, runDurableObjectAlarm } =
    await import("cloudflare:test");
  const stub = env.WORKSPACES.getByName("jobs-test");
  async function version(fileId?: string) {
    const create = await stub.fetch("http://local/uploads", {
      method: "POST",
      body: JSON.stringify({
        ...metadata,
        fileId,
        baseVersion: fileId ? 1 : 0,
        size: 0,
        sha256: digest(""),
      }),
    });
    const session = await create.json<{ fileId: string; uploadId: string }>();
    await stub.fetch("http://local/uploads/" + session.uploadId + "/commit", {
      method: "POST",
      body: '{"chunks":[]}',
    });
    return session.fileId;
  }
  const fileId = await version();
  await version(fileId);
  await runDurableObjectAlarm(stub);
  const job = {
    workspace: "jobs-test",
    fileId,
    version: 2,
    type: "metadata" as const,
  };
  expect(await stub.processJob({ ...job, version: 1 })).toBe("outdated");
  await stub.processJob(job);
  expect(await stub.processJob(job)).toBe("duplicate");
  await stub.processJob({ ...job, type: "verify" }, true);
  await runInDurableObject(stub, (_, state) => {
    const sql = state.storage.sql;
    expect(
      sql
        .exec("SELECT id FROM outbox WHERE published_at IS NOT NULL")
        .toArray(),
    ).toHaveLength(6);
    expect(
      sql.exec("SELECT result FROM outbox WHERE result IS NOT NULL").toArray(),
    ).toHaveLength(1);
    expect(
      sql.exec("SELECT id FROM outbox WHERE dead=1").toArray(),
    ).toHaveLength(1);
  });
});
it("requests retry on missing bytes and accepts a dead-letter delivery", async () => {
  const { default: worker } = await import("../src/index");
  const { createMessageBatch, createExecutionContext, getQueueResult } =
    await import("cloudflare:test");
  const data = "lost";
  const hash = digest(data);
  const { uploadId, fileId } = await (
    await api("/uploads", { ...metadata, size: data.length, sha256: hash })
  ).json<{ uploadId: string; fileId: string }>();
  const root = "/uploads/" + uploadId;
  await api(root + "/chunks/" + hash, data);
  await api(root + "/commit", { chunks: [{ hash, size: data.length }] });
  await env.BYTES.delete("ws/studio/" + hash);
  for (let attempts = 1; attempts <= 4; attempts++) {
    const dead = attempts === 4;
    const batch = createMessageBatch(dead ? "failed-jobs" : "jobs", [
      {
        id: "test",
        attempts,
        timestamp: new Date(),
        body: {
          workspace: "studio",
          fileId,
          version: 1,
          type: "verify" as const,
        },
      },
    ]);
    const ctx = createExecutionContext();
    await worker.queue(batch, env);
    const result = await getQueueResult(batch, ctx);
    expect(result.retryMessages.length).toBe(dead ? 0 : 1);
  }
});
it("reports durable job lag and dead letter counts", async () => {
  const res = await api("/metrics");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    lag: expect.any(Array),
    dead: expect.any(Number),
    jobs: expect.any(Array),
    cleanup: { unreferenced: expect.any(Number), deleting: expect.any(Number) },
  });
});

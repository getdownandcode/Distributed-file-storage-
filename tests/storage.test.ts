import { env } from "cloudflare:workers";
import { it, expect } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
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
  const result = await (await api("/files/" + fileId + "/content")).text();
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
    expect(await response.text()).toBe(expected);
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
  expect(await (await api("/files/" + copy.fileId + "/content")).text()).toBe(
    data,
  );
  await remove(copy.fileId);
  expect(await env.BYTES.head("ws/studio/" + hash)).toBeNull();
});

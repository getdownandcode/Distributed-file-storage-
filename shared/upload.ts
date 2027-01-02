import type { Manifest, Chunk } from "./chunk";
export interface Session {
  uploadId: string;
  fileId: string;
}
interface Options {
  base: string;
  token?: string;
  name: string;
  manifest: Manifest;
  read: (part: Chunk) => Promise<ArrayBuffer>;
  saved?: Session;
  save: (session: Session | undefined) => void;
  progress?: (bytes: number) => void;
  fileId?: string;
  baseVersion?: number;
  concurrency?: number;
  send?: typeof fetch;
}

export async function upload(options: Options) {
  const {
    base,
    token,
    name,
    manifest,
    read,
    save,
    progress,
    concurrency = 4,
    send = fetch,
  } = options;
  const { chunks, size, sha256 } = manifest;
  const start = performance.now();
  let retries = 0,
    sent = 0;
  const latencies: number[] = [];
  async function post<T>(path: string, input: unknown): Promise<T> {
    const response = await send(base + path, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
    if (response.status === 410 || response.status === 404) save(undefined);
    if (response.status === 409) throw new Error("recheck");
    if (!response.ok)
      throw Error("Upload " + response.status + ": " + (await response.text()));
    return response.json() as Promise<T>;
  }
  const session =
    options.saved ??
    (await post<Session>("/uploads", {
      fileName: name,
      fileId: options.fileId,
      baseVersion: options.baseVersion ?? 0,
      size,
      sha256,
    }));
  save(session);
  const root = "/uploads/" + session.uploadId;
  for (let round = 0; round < 6; round++) {
    const missing = new Set<string>();
    for (let i = 0; i < chunks.length; i += 128) {
      const result = await post<{ missing: string[] }>(root + "/check", {
        chunks: chunks.slice(i, i + 128),
      });
      for (const hash of result.missing) missing.add(hash);
    }
    const todo = chunks.filter((part) => missing.delete(part.hash));
    let done = size - todo.reduce((sum, part) => sum + part.size, 0);
    progress?.(done);
    async function worker() {
      for (let part = todo.pop(); part; part = todo.pop()) {
        const body = await read(part);
        const before = performance.now();
        const result = await send(base + root + "/chunks/" + part.hash, {
          method: "PUT",
          headers: token ? { Authorization: "Bearer " + token } : undefined,
          body,
        }).catch(() => null);
        latencies.push(performance.now() - before);
        if (!result || [409, 429, 500, 502, 503, 504].includes(result.status)) {
          retries++;
          continue;
        }
        if (result.status === 413)
          throw Error(
            "Storage full. Delete files and wait for cleanup before resuming.",
          );
        if (result.status === 401)
          throw Error("Sign in again and select the same file to resume.");
        if (!result.ok) throw Error("Chunk rejected " + result.status);
        sent += part.size;
        done += part.size;
        progress?.(done);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(concurrency, todo.length) }, worker),
    );
    if (done === size) {
      const before = performance.now();
      const result = await post<{ fileId: string; version: number }>(
        root + "/commit",
        { chunks },
      ).catch((error) => {
        if (error.message === "recheck") return null;
        throw error;
      });
      if (!result) {
        retries++;
        continue;
      }
      save(undefined);
      return {
        ...result,
        sent,
        retries,
        latencies,
        commitMs: performance.now() - before,
        totalMs: performance.now() - start,
        resumed: !!options.saved,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** round));
  }
  throw Error("Connection interrupted. Select the same file to resume.");
}

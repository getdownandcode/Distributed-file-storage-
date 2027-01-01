import type { Chunk } from "../shared/chunk";
const cap = 16 * 1024 * 1024;
export function byteRange(header: string | null, size: number) {
  if (!header) return { start: 0, end: Math.min(size, cap) - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Number(match[2]) : size - 1;
  if (start >= size || end < start) return;
  return { start, end: Math.min(end, size - 1, start + cap - 1) };
}
export function content(
  range: string | null,
  file: { size: number; chunks: Chunk[]; name: string },
  bucket: {
    get(
      key: string,
      options: { range: { offset: number; length: number } },
    ): Promise<{ body: ReadableStream<Uint8Array> } | null>;
  },
  key: (hash: string) => string,
) {
  const bounds = byteRange(range, file.size);
  if (!bounds)
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + file.size },
    });
  const { start, end } = bounds;
  const partial = range !== null || file.size > cap;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Type": /\.mp4$/i.test(file.name)
      ? "video/mp4"
      : "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });
  if (partial)
    headers.set("Content-Range", `bytes ${start}-${end}/${file.size}`);
  if (!file.size) return new Response(null, { headers });
  const { readable, writable } = new FixedLengthStream(end - start + 1);
  async function pump() {
    for (const { hash, size, offset } of file.chunks) {
      if (offset > end) break;
      if (offset + size <= start) continue;
      const first = Math.max(start, offset);
      const length = Math.min(end + 1, offset + size) - first;
      const obj = await bucket.get(key(hash), {
        range: { offset: first - offset, length },
      });
      if (!obj) throw Error("Missing referenced chunk");
      await obj.body.pipeTo(writable, { preventClose: true });
    }
    await writable.close();
  }
  void pump()
    .catch((error) => writable.abort(error))
    .catch(() => {});
  return new Response(readable, { status: partial ? 206 : 200, headers });
}

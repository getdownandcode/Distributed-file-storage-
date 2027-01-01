import { requireInput } from "./store";

const pageSize = 256 * 1024;
export const hostedFileLimit = 32 * 1024 * 1024;
const workspaceLimit = 64 * 1024 * 1024;

// The hosted demo uses the same chunk keys as R2 but stores small SQLite
// rows. There are no Cloudflare object-storage subscriptions in this profile.
export class SQLiteBytes {
  constructor(private storage: DurableObjectStorage) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS chunk_pages(
   key TEXT NOT NULL, page INTEGER NOT NULL, bytes BLOB NOT NULL,
   PRIMARY KEY(key,page))`);
  }
  private size(key?: string) {
    const where = key === undefined ? "" : " WHERE key=?";
    const args = key === undefined ? [] : [key];
    return this.storage.sql
      .exec<{ size: number }>(
        "SELECT coalesce(sum(length(bytes)),0) AS size FROM chunk_pages" +
          where,
        ...args,
      )
      .one().size;
  }
  async put(key: string, body: ReadableStream, options: { sha256: string }) {
    const bytes = await new Response(body).arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const actual = Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    requireInput(actual === options.sha256, "Checksum mismatch", 422);
    this.storage.transactionSync(() => {
      this.storage.sql.exec("DELETE FROM chunk_pages WHERE key=?", key);
      requireInput(
        this.size() + bytes.byteLength <= workspaceLimit,
        "Hosted workspace limit reached (64 MiB). Delete files and wait for cleanup.",
        413,
      );
      for (let offset = 0; offset < bytes.byteLength; offset += pageSize) {
        this.storage.sql.exec(
          "INSERT INTO chunk_pages VALUES(?,?,?)",
          key,
          offset / pageSize,
          bytes.slice(offset, offset + pageSize),
        );
      }
    });
  }
  async get(
    key: string,
    { range }: { range: { offset: number; length: number } },
  ) {
    const { offset, length } = range;
    const end = offset + length;
    const sql = this.storage.sql;
    let page = Math.floor(offset / pageSize);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const { bytes } = sql
          .exec<{ bytes: ArrayBuffer }>(
            "SELECT bytes FROM chunk_pages WHERE key=? AND page=?",
            key,
            page,
          )
          .one();
        const base = page++ * pageSize;
        controller.enqueue(
          new Uint8Array(bytes).subarray(
            Math.max(offset - base, 0),
            end - base,
          ),
        );
        if (base + bytes.byteLength >= end) controller.close();
      },
    });
    return { body };
  }
  async head(key: string) {
    const size = this.size(key);
    return size ? { size } : null;
  }
  async delete(keys: string[]) {
    this.storage.transactionSync(() => {
      for (const key of keys)
        this.storage.sql.exec("DELETE FROM chunk_pages WHERE key=?", key);
    });
  }
}

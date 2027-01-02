import { DurableObject } from "cloudflare:workers";
import { SQLiteBytes } from "./sqlite-bytes";
import { InputError, requireInput } from "./store";

const shardCount = 8;
const capacity = 448 * 1024 * 1024;
type Range = { offset: number; length: number };

// Only the workspace coordinator calls these methods. Each shard owns its pages.
export class ChunkShard extends DurableObject {
  private pages = new SQLiteBytes(this.ctx.storage);

  async write(key: string, body: ReadableStream<Uint8Array>, hash: string) {
    try {
      await this.pages.put(key, body, { sha256: hash });
      return true;
    } catch (error) {
      if (error instanceof InputError && error.status === 422) return false;
      throw error;
    }
  }
  async read(key: string, range: Range) {
    return (await this.pages.get(key, { range })).body;
  }
  async sizes(keys: string[]) {
    return Promise.all(keys.map((key) => this.pages.head(key)));
  }
  remove(keys: string[]) {
    return this.pages.delete(keys);
  }
}

export class ShardedBytes {
  private legacy: SQLiteBytes;
  private sql: SqlStorage;
  constructor(
    storage: DurableObjectStorage,
    private namespace: DurableObjectNamespace<ChunkShard>,
    private workspace: string,
  ) {
    this.sql = storage.sql;
    this.legacy = new SQLiteBytes(storage);
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS placements(key TEXT PRIMARY KEY, shard INTEGER NOT NULL, size INTEGER NOT NULL)",
    );
  }
  private stub(id: number) {
    return this.namespace.getByName(JSON.stringify([this.workspace, id]));
  }
  private location(key: string) {
    return this.sql
      .exec<{ shard: number }>("SELECT shard FROM placements WHERE key=?", key)
      .toArray()[0]?.shard;
  }
  // Reserve before the first network await. A retry always uses the same shard.
  private reserve(key: string, size: number) {
    const loads = Array<number>(shardCount).fill(0);
    for (const row of this.sql.exec<{ shard: number; total: number }>(
      "SELECT shard,sum(size) AS total FROM placements WHERE key<>? GROUP BY shard",
      key,
    ))
      loads[row.shard] = row.total;
    const shard = this.location(key) ?? loads.indexOf(Math.min(...loads));
    requireInput(
      loads[shard] + size <= capacity,
      "Hosted storage full. Delete files and wait for cleanup.",
      413,
    );
    this.sql.exec(
      "INSERT OR REPLACE INTO placements VALUES(?,?,?)",
      key,
      shard,
      size,
    );
    return shard;
  }
  async put(
    key: string,
    body: ReadableStream<Uint8Array>,
    options: { sha256: string; size: number },
  ) {
    const shard = this.reserve(key, options.size);
    const valid = await this.stub(shard).write(key, body, options.sha256);
    requireInput(valid, "Checksum mismatch", 422);
  }
  async get(key: string, options: { range: Range }) {
    const shard = this.location(key);
    // Files created before sharding still live on the coordinator.
    if (shard === undefined) return this.legacy.get(key, options);
    return { body: await this.stub(shard).read(key, options.range) };
  }
  private groups(keys: string[]) {
    const groups = new Map<number | undefined, string[]>();
    for (const key of keys) {
      const shard = this.location(key);
      const group = groups.get(shard) ?? [];
      group.push(key);
      groups.set(shard, group);
    }
    return groups;
  }
  async verify(parts: { key: string; size: number }[]) {
    const expected = new Map(parts.map((p) => [p.key, p.size]));
    for (const [id, keys] of this.groups([...expected.keys()])) {
      const actual =
        id === undefined
          ? await Promise.all(keys.map((key) => this.legacy.head(key)))
          : await this.stub(id).sizes(keys);
      if (keys.some((key, i) => actual[i]?.size !== expected.get(key)))
        return false;
    }
    return true;
  }
  async delete(keys: string[]) {
    for (const [id, group] of this.groups(keys)) {
      if (id === undefined) await this.legacy.delete(group);
      else await this.stub(id).remove(group);
    }
    for (const key of keys)
      this.sql.exec("DELETE FROM placements WHERE key=?", key);
  }
}

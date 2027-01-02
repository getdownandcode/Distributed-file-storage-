import { WorkspaceEvents } from "./live";
import { ShardedBytes, type ChunkShard } from "./shards";
import { background, publish, runJob, type Job } from "./jobs";
import { content } from "./content";
import { DurableObject } from "cloudflare:workers";
import {
  Store,
  InputError,
  requireInput,
  validate,
  validHash,
  maxChunk,
} from "./store";
export class WorkspaceDO extends DurableObject<Env> {
  private events = new WorkspaceEvents(this.ctx, this.env.DIRECTORY);
  webSocketMessage(ws: WebSocket) {
    ws.close(1008, "Read-only connection");
  }
  webSocketClose(ws: WebSocket) {
    ws.close();
  }
  webSocketError(ws: WebSocket) {
    ws.close(1011, "Reconnect");
  }
  private store = new Store(this.ctx.storage.sql);
  private hosted =
    "FILE_STORAGE" in this.env && this.env.FILE_STORAGE === "sqlite";
  private bucket = this.hosted
    ? new ShardedBytes(
        this.ctx.storage,
        (this.env as Env & { SHARDS: DurableObjectNamespace<ChunkShard> })
          .SHARDS,
        this.ctx.id.name!,
      )
    : this.env.BYTES;
  private writing = new Set<string>();
  private key(hash: string) {
    return "ws/" + this.ctx.id.name + "/" + hash;
  }
  async fetch(request: Request) {
    try {
      return await this.route(request);
    } catch (error) {
      if (error instanceof InputError)
        return Response.json(
          { error: error.message },
          { status: error.status },
        );
      if (error instanceof SyntaxError)
        return Response.json({ error: "Invalid JSON" }, { status: 400 });
      throw error;
    }
  }
  private async route(request: Request) {
    const { method } = request;
    const path = new URL(request.url).pathname;
    const { sql } = this.store;
    if (path === "/events") return this.events.subscribe(request);
    if (method === "GET" && path === "/metrics") {
      const lag = sql
        .exec<{ ms: number }>(
          "SELECT done_at-created_at AS ms FROM outbox WHERE done_at IS NOT NULL ORDER BY done_at DESC LIMIT 500",
        )
        .toArray()
        .map((row) => row.ms);
      const { dead } = sql
        .exec("SELECT COUNT(*) AS dead FROM outbox WHERE dead=1")
        .one();
      const shards = this.hosted
        ? sql
            .exec(
              "SELECT shard,sum(size) AS bytes FROM placements GROUP BY shard ORDER BY shard",
            )
            .toArray()
        : undefined;
      return Response.json({ lag, dead, shards, ...background(sql) });
    }
    if (method === "GET" && path === "/files")
      return Response.json(
        sql
          .exec(
            "SELECT id,name,current_version FROM files WHERE deleted_at IS NULL ORDER BY rowid DESC",
          )
          .toArray(),
      );
    const deletion = path.match(/^\/files\/([\w-]+)$/);
    if (method === "DELETE" && deletion) {
      this.ctx.storage.transactionSync(() => this.store.remove(deletion[1]));
      this.events.notify("files");
      await this.schedule();
      return new Response(null, { status: 204 });
    }
    const file = path.match(/^\/files\/([\w-]+)\/(manifest|content)$/);
    if (file && method === "GET") {
      const manifest = this.store.manifest(file[1]);
      if (file[2] === "manifest") return Response.json(manifest);
      return content(request.headers.get("Range"), manifest, this.bucket, (h) =>
        this.key(h),
      );
    }
    if (method === "POST" && path === "/uploads") {
      const body = await request.json<Record<string, unknown>>();
      requireInput(body, "Missing input");
      if (this.hosted)
        requireInput(
          Number(body.size) <= 2 ** 31,
          "Hosted files must be at most 2 GiB",
          413,
        );
      return Response.json(this.store.create(body));
    }
    const match = path.match(
      /^\/uploads\/([\w-]+)\/(check|commit|chunks\/([a-f0-9]{64}))$/,
    );
    requireInput(match, "Unknown route", 404);
    const [, id, action, hash] = match;
    if (method === "PUT" && validHash(hash)) {
      const session = this.store.session(id);
      requireInput(!session.version, "Already committed", 409);
      return this.put(hash, request);
    }
    requireInput(method === "POST" && !hash, "Invalid method", 405);
    const parts = (await request.json<{ chunks: unknown }>())?.chunks;
    validate(parts);
    const session = this.store.session(id);
    if (action === "check") {
      const missing = parts
        .filter((p) => !this.store.ready(p.hash, p.size))
        .map((p) => p.hash);
      return Response.json({ missing: [...new Set(missing)] });
    }
    const result = this.ctx.storage.transactionSync(() =>
      this.store.commit(session, parts),
    );
    if (!session.version) this.events.notify("files");
    await this.ctx.storage.setAlarm(Date.now() + 100);
    return Response.json(result);
  }
  private async schedule() {
    const time = Date.now() + Number(this.env.GC_GRACE_MS) + 100;
    const pending = await this.ctx.storage.getAlarm();
    if (!pending || pending > time) await this.ctx.storage.setAlarm(time);
  }
  async processJob(job: Job, dead = false) {
    const bucket = this.bucket;
    const outcome = await runJob(
      this.store,
      job,
      async (chunks) => {
        if (bucket instanceof ShardedBytes)
          return bucket.verify(
            chunks.map((c) => ({ key: this.key(c.hash), size: c.size })),
          );
        for (const c of chunks)
          if ((await bucket.head(this.key(c.hash)))?.size !== c.size)
            return false;
        return true;
      },
      () => this.collect(),
      dead,
    );
    if (outcome === "done" || outcome === "dead" || outcome === "retry")
      this.events.notify("metrics");
    return outcome;
  }
  async alarm() {
    if (await publish(this.store.sql, this.ctx.id.name!, this.env.JOBS))
      this.events.notify("metrics");
    if (
      this.store.sql
        .exec("SELECT 1 FROM outbox WHERE published_at IS NULL LIMIT 1")
        .toArray().length
    )
      await this.ctx.storage.setAlarm(Date.now() + 100);

    await this.collect();
    const orphan = this.store.sql
      .exec(
        "SELECT 1 FROM chunks c WHERE NOT EXISTS (SELECT 1 FROM version_chunks WHERE hash=c.hash) LIMIT 1",
      )
      .toArray();
    if (orphan.length) {
      const eligible = this.store.sql
        .exec(
          "SELECT 1 FROM chunks c WHERE last_used_at<=? AND NOT EXISTS (SELECT 1 FROM version_chunks WHERE hash=c.hash) LIMIT 1",
          Date.now() - Number(this.env.GC_GRACE_MS),
        )
        .toArray();
      if (eligible.length) await this.ctx.storage.setAlarm(Date.now() + 1000);
      else await this.schedule();
    }
  }
  private collecting = false;
  async collect() {
    if (this.collecting) return;
    this.collecting = true;
    try {
      const { sql } = this.store;
      // Reserve every candidate before yielding. Commit checks ready in the same
      // SQLite turn as inserting references. A deleting row survives a crash.
      const keys = this.ctx.storage.transactionSync(() => {
        const rows = sql
          .exec<{ hash: string }>(
            `SELECT hash FROM chunks c WHERE last_used_at<=?
 AND NOT EXISTS (SELECT 1 FROM version_chunks WHERE hash=c.hash) LIMIT 128`,
            Date.now() - Number(this.env.GC_GRACE_MS),
          )
          .toArray();
        const eligible = rows.filter((row) => !this.writing.has(row.hash));
        for (const { hash } of eligible)
          sql.exec("UPDATE chunks SET state='deleting' WHERE hash=?", hash);
        return eligible.map((row) => row.hash);
      });
      if (keys.length) {
        this.events.notify("metrics");
        await this.bucket.delete(keys.map((hash) => this.key(hash)));
        for (const hash of keys)
          sql.exec(
            "DELETE FROM chunks WHERE hash=? AND state='deleting'",
            hash,
          );
        this.events.notify("metrics");
      }
    } finally {
      this.collecting = false;
    }
  }
  private async put(hash: string, request: Request) {
    const size = Number(request.headers.get("Content-Length"));
    requireInput(
      Number.isInteger(size) && size > 0 && size <= maxChunk && request.body,
      "Invalid size",
    );
    const { sql } = this.store;
    if (this.store.ready(hash, size))
      return new Response(null, { status: 204 });
    requireInput(
      !sql
        .exec("SELECT 1 FROM chunks WHERE hash=? AND state!='pending'", hash)
        .toArray().length,
      "Hash unavailable",
      409,
    );
    requireInput(!this.writing.has(hash), "Retry later", 409);
    this.writing.add(hash);
    try {
      sql.exec(
        "INSERT OR REPLACE INTO chunks VALUES(?,?,'pending',?)",
        hash,
        size,
        Date.now(),
      );
      await this.schedule();
      try {
        await this.bucket.put(this.key(hash), request.body, {
          sha256: hash,
          size,
        });
      } catch (error) {
        if (/checksum|digest|sha256/i.test(String(error)))
          throw new InputError("Checksum mismatch", 422);
        throw error;
      }
      sql.exec(
        "UPDATE chunks SET state='ready',last_used_at=? WHERE hash=?",
        Date.now(),
        hash,
      );
      return new Response(null, { status: 204 });
    } finally {
      this.writing.delete(hash);
      this.events.progress();
    }
  }
}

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
  private store = new Store(this.ctx.storage.sql);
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
    if (method === "GET" && path === "/files")
      return Response.json(
        sql
          .exec(
            "SELECT id,name,current_version FROM files WHERE deleted_at IS NULL ORDER BY rowid DESC",
          )
          .toArray(),
      );
    const file = path.match(/^\/files\/([\w-]+)\/(manifest|content)$/);
    if (file && method === "GET") {
      const manifest = this.store.manifest(file[1]);
      if (file[2] === "manifest") return Response.json(manifest);
      const { readable, writable } = new TransformStream();
      const send = async () => {
        for (const { hash } of manifest.chunks) {
          const obj = await this.env.BYTES.get(this.key(hash));
          if (!obj) throw Error("Missing chunk");
          await obj.body.pipeTo(writable, { preventClose: true });
        }
        await writable.close();
      };
      this.ctx.waitUntil(send().catch((error) => writable.abort(error)));
      return new Response(readable);
    }
    if (method === "POST" && path === "/uploads") {
      const body = await request.json<Record<string, unknown>>();
      requireInput(body, "Missing input");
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
    return Response.json(
      this.ctx.storage.transactionSync(() => this.store.commit(session, parts)),
    );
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
      await this.env.BYTES.put(this.key(hash), request.body, { sha256: hash });
      sql.exec("UPDATE chunks SET state='ready' WHERE hash=?", hash);
      return new Response(null, { status: 204 });
    } finally {
      this.writing.delete(hash);
    }
  }
}

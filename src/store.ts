import { enqueue } from "./jobs";
import type { Chunk } from "../shared/chunk";

export class InputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function requireInput(
  ok: unknown,
  message: string,
  status = 400,
): asserts ok {
  if (!ok) throw new InputError(message, status);
}
export function validHash(hash: unknown): hash is string {
  return typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash);
}
export const maxChunk = 8 * 1024 * 1024;
export function validate(parts: unknown): asserts parts is Chunk[] {
  requireInput(
    Array.isArray(parts) && parts.length <= 4096,
    "Invalid manifest",
  );
  for (const part of parts)
    requireInput(
      validHash(part?.hash) &&
        Number.isInteger(part.size) &&
        part.size > 0 &&
        part.size <= maxChunk,
      "Invalid chunk",
    );
}
export type Session = {
  id: string;
  file_id: string;
  name: string;
  base_version: number;
  size: number;
  sha256: string;
  status: string;
  version: number | null;
  expires_at: number;
};
export class Store {
  constructor(readonly sql: SqlStorage) {
    sql.exec(`
 CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY,type TEXT,payload TEXT,created_at INTEGER,published_at INTEGER,done_at INTEGER,dead INTEGER DEFAULT 0,result TEXT);
 CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, current_version INTEGER, deleted_at INTEGER);
 CREATE TABLE IF NOT EXISTS versions(file_id TEXT, version INTEGER, size INTEGER, sha256 TEXT, created_at INTEGER, PRIMARY KEY(file_id,version));
 CREATE TABLE IF NOT EXISTS version_chunks(file_id TEXT, version INTEGER, idx INTEGER, byte_offset INTEGER, size INTEGER, hash TEXT, PRIMARY KEY(file_id,version,idx));
 CREATE INDEX IF NOT EXISTS refs ON version_chunks(hash);
 CREATE TABLE IF NOT EXISTS chunks(hash TEXT PRIMARY KEY, size INTEGER, state TEXT, last_used_at INTEGER);
 CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY, file_id TEXT, name TEXT, base_version INTEGER, size INTEGER, sha256 TEXT, expires_at INTEGER, status TEXT, version INTEGER);
 `);
  }
  create(input: Record<string, unknown>) {
    const { fileName, baseVersion, size, sha256 } = input;
    requireInput(
      typeof fileName === "string" && fileName.trim() && fileName.length <= 255,
      "Invalid name",
    );
    requireInput(
      typeof size === "number" &&
        Number.isSafeInteger(size) &&
        size >= 0 &&
        size <= 2 ** 31 &&
        validHash(sha256),
      "Invalid file",
    );
    const fileId = input.fileId ?? crypto.randomUUID();
    requireInput(
      typeof fileId === "string" &&
        typeof baseVersion === "number" &&
        Number.isSafeInteger(baseVersion) &&
        baseVersion >= 0,
      "Invalid version",
    );
    if (input.fileId !== undefined) {
      const current = this.manifest(fileId);
      requireInput(
        baseVersion > 0 && baseVersion <= current.version,
        "Unknown base version",
      );
    } else requireInput(baseVersion === 0, "New files start at version zero");
    const uploadId = crypto.randomUUID();
    this.sql.exec(
      "INSERT INTO uploads VALUES(?,?,?,?,?,?,?,'open',NULL)",
      uploadId,
      fileId,
      fileName,
      baseVersion,
      size,
      sha256,
      Date.now() + 86400000,
    );
    return { uploadId, fileId };
  }
  session(id: string) {
    const row = this.sql
      .exec<Session>("SELECT * FROM uploads WHERE id=?", id)
      .toArray()[0];
    requireInput(row, "Unknown upload", 404);
    requireInput(
      row.version || row.expires_at > Date.now(),
      "Upload expired",
      410,
    );
    return row;
  }
  ready(hash: string, size: number) {
    return !!this.sql
      .exec(
        "SELECT 1 FROM chunks WHERE hash=? AND size=? AND state='ready'",
        hash,
        size,
      )
      .toArray().length;
  }
  commit(session: Session, parts: Chunk[]) {
    let { file_id: fileId, name } = session;
    const { size, sha256, id } = session;
    if (session.version) return { version: session.version, fileId };
    let version = 1;
    if (session.base_version) {
      const current = this.sql
        .exec(
          "SELECT current_version FROM files WHERE id=? AND deleted_at IS NULL",
          fileId,
        )
        .toArray()[0];
      if (current?.current_version === session.base_version)
        version = session.base_version + 1;
      else {
        fileId = crypto.randomUUID();
        name = "Conflict - " + name;
      }
    }
    let offset = 0;
    for (const [idx, part] of parts.entries()) {
      requireInput(
        this.ready(part.hash, part.size),
        "Recheck missing chunks",
        409,
      );
      this.sql.exec(
        "INSERT INTO version_chunks VALUES(?,?,?,?,?,?)",
        fileId,
        version,
        idx,
        offset,
        part.size,
        part.hash,
      );
      offset += part.size;
    }
    requireInput(offset === size, "Size mismatch");
    this.sql.exec(
      "INSERT INTO versions VALUES(?,?,?,?,?)",
      fileId,
      version,
      size,
      sha256,
      Date.now(),
    );
    this.sql.exec(
      "INSERT INTO files VALUES(?,?,?,NULL) ON CONFLICT(id) DO UPDATE SET current_version=excluded.current_version,name=excluded.name",
      fileId,
      name,
      version,
    );
    this.sql.exec(
      "UPDATE uploads SET status='committed',version=?,file_id=? WHERE id=?",
      version,
      fileId,
      id,
    );
    enqueue(this.sql, fileId, version);
    return { version, fileId };
  }
  remove(id: string) {
    this.manifest(id);
    const time = Date.now();
    this.sql.exec("UPDATE files SET deleted_at=? WHERE id=?", time, id);
    this.sql.exec(
      "UPDATE chunks SET last_used_at=? WHERE hash IN (SELECT hash FROM version_chunks WHERE file_id=?)",
      time,
      id,
    );
    this.sql.exec("DELETE FROM version_chunks WHERE file_id=?", id);
    this.sql.exec("DELETE FROM versions WHERE file_id=?", id);
  }
  manifest(id: string) {
    const file = this.sql
      .exec<{ name: string; version: number; size: number; sha256: string }>(
        "SELECT name,version,size,sha256 FROM files JOIN versions ON id=file_id AND version=current_version WHERE id=? AND deleted_at IS NULL",
        id,
      )
      .toArray()[0];
    requireInput(file, "File not found", 404);
    const chunks = this.sql
      .exec<Chunk & Record<string, SqlStorageValue>>(
        "SELECT hash,size,byte_offset AS offset FROM version_chunks WHERE file_id=? AND version=? ORDER BY idx",
        id,
        file.version,
      )
      .toArray();
    return { ...file, chunks };
  }
}

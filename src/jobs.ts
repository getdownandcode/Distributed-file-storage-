import type { Store } from "./store";
export const jobTypes = ["verify", "metadata", "cleanup"] as const;
type JobType = (typeof jobTypes)[number];
export type Job = {
  workspace: string;
  fileId: string;
  version: number;
  type: JobType;
};
type Event = { id: string; type: JobType; payload: string; created_at: number };
export function enqueue(sql: SqlStorage, fileId: string, version: number) {
  for (const type of jobTypes) {
    const id = [fileId, version, type].join("/");
    sql.exec(
      "INSERT INTO outbox(id,type,payload,created_at) VALUES(?,?,?,?)",
      id,
      type,
      JSON.stringify({ fileId, version }),
      Date.now(),
    );
  }
}
export async function publish(
  sql: SqlStorage,
  workspace: string,
  queue: Queue<Job>,
) {
  const events = sql
    .exec<Event>("SELECT * FROM outbox WHERE published_at IS NULL LIMIT 50")
    .toArray();
  if (!events.length) return;
  await queue.sendBatch(
    events.map(({ payload, type }) => ({
      body: { ...JSON.parse(payload), type, workspace },
    })),
  );
  // A crash before this mark may publish twice. Consumers use the same key.
  for (const event of events)
    sql.exec(
      "UPDATE outbox SET published_at=? WHERE id=?",
      Date.now(),
      event.id,
    );
}
export async function runJob(
  store: Store,
  job: Job,
  head: (hash: string) => Promise<R2Object | null>,
  cleanup: () => Promise<void>,
  dead = false,
) {
  const { fileId, version, type } = job;
  const { sql } = store;
  const id = [fileId, version, type].join("/");
  const current = () =>
    sql
      .exec(
        "SELECT 1 FROM files WHERE id=? AND current_version=? AND deleted_at IS NULL",
        fileId,
        version,
      )
      .toArray().length > 0;
  const event = sql
    .exec<Event>("SELECT * FROM outbox WHERE id=? AND done_at IS NULL", id)
    .toArray()[0];
  if (!event) return "duplicate";
  if (dead) {
    sql.exec("UPDATE outbox SET dead=1 WHERE id=?", id);
    return "dead";
  }
  if (!current()) return "outdated";
  const file = store.manifest(fileId);
  if (type === "verify") {
    for (const chunk of file.chunks) {
      const object = await head(chunk.hash);
      if (!current()) return "outdated";
      if (!object || object.size !== chunk.size)
        throw Error("Missing or truncated chunk");
    }
  }
  if (type === "cleanup") await cleanup();
  if (!current()) return "outdated";
  const metadata =
    type === "metadata"
      ? JSON.stringify({
          name: file.name,
          size: file.size,
          sha256: file.sha256,
          parts: file.chunks.length,
        })
      : null;
  const update = sql.exec(
    "UPDATE outbox SET done_at=?,result=? WHERE id=? AND done_at IS NULL",
    Date.now(),
    metadata,
    id,
  );
  return update.rowsWritten ? "done" : "duplicate";
}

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
  return events.length;
}
export async function runJob(
  store: Store,
  job: Job,
  verify: (parts: { hash: string; size: number }[]) => Promise<boolean>,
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
    const valid = await verify(file.chunks);
    if (!current()) return "outdated";
    if (!valid) return "retry";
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

// Join only the visible version so superseded and deleted jobs cannot look stuck.
export function background(sql: SqlStorage) {
  const jobs = sql
    .exec(
      `SELECT f.name, f.current_version AS version, o.type,
    CASE WHEN o.done_at IS NOT NULL THEN 'Complete' WHEN o.dead=1 THEN 'Failed'
    WHEN o.published_at IS NULL THEN 'Pending' ELSE 'Queued' END AS status
    FROM files f JOIN outbox o ON o.id=f.id||'/'||f.current_version||'/'||o.type
    WHERE f.deleted_at IS NULL ORDER BY o.created_at DESC, o.id LIMIT 30`,
    )
    .toArray();
  const cleanup = sql
    .exec(
      `SELECT count(*) AS unreferenced,
    count(CASE WHEN state='deleting' THEN 1 END) AS deleting FROM chunks c
    WHERE NOT EXISTS (SELECT 1 FROM version_chunks WHERE hash=c.hash)`,
    )
    .one();
  return { jobs, cleanup };
}

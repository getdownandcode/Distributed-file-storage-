import { snapshot } from "./live";
import type { upload } from "../shared/upload";
type Result = Awaited<ReturnType<typeof upload>>;
const firstBytes: number[] = [],
  seeks: number[] = [];
let last: Result | undefined,
  total = 0,
  saved = 0,
  resumeAttempts = 0,
  resumed = 0;
const panel = document.querySelector("#metrics")!;
function percentiles(values: number[], levels = [50, 95]) {
  if (!values.length) return "—";
  const sorted = [...values].sort((a, b) => a - b);
  return (
    levels
      .map((p) => sorted[Math.ceil((p / 100) * sorted.length) - 1].toFixed(1))
      .join(" / ") + " ms"
  );
}
export function attemptingResume() {
  resumeAttempts++;
}
export function recorded(result: Result, size: number, elapsed: number) {
  last = result;
  total = elapsed;
  saved = result.resumed ? 0 : size - result.sent;
  if (result.resumed) resumed++;
  void dashboard();
}
export async function probe(url: string) {
  const start = performance.now();
  const r = await fetch(url, { headers: { Range: "bytes=0-0" } });
  if (r.status !== 206) return;
  await r.arrayBuffer();
  firstBytes.push(performance.now() - start);
  void dashboard();
}
export function track(video: HTMLVideoElement) {
  let start = 0;
  video.onseeking = () => {
    start = performance.now();
  };
  video.onseeked = () => {
    if (start) seeks.push(performance.now() - start);
    start = 0;
    void dashboard();
  };
}
type Metrics = {
  jobs: {
    name: string;
    version: number;
    type: "verify" | "metadata" | "cleanup";
    status: string;
  }[];
  cleanup: { unreferenced: number; deleting: number };
  lag: number[];
  dead: number;
  shards?: { shard: number; bytes: number }[];
};
export const dashboard = snapshot<Metrics>("/metrics", (queue) => {
  const { unreferenced, deleting } = queue.cleanup;
  document.querySelector("#cleanup")!.textContent =
    "Unreferenced chunks · " + unreferenced + "   /   Deleting · " + deleting;
  const jobs = document.querySelector("#jobs")!;
  jobs.textContent = queue.jobs.length ? "" : "No background jobs yet";
  const labels = {
    verify: "Verification",
    cleanup: "Cleanup sweep",
    metadata: "Metadata",
  };
  for (const job of queue.jobs) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = "<strong></strong><span></span><small></small>";
    row.children[0].textContent = job.name + " · v" + job.version;
    row.children[1].textContent = labels[job.type];
    row.children[2].textContent = job.status;
    row.setAttribute("data-status", job.status);
    jobs.append(row);
  }
  const rows = [
    [
      "Upload rate",
      last
        ? (((last.sent / 1048576) * 1000) / last.totalMs).toFixed(2) + " MiB/s"
        : "—",
    ],
    ["Total with hashing", last ? (total / 1000).toFixed(2) + " s" : "—"],
    ["PUT · p50 / p95 / p99", percentiles(last?.latencies ?? [], [50, 95, 99])],
    ["Commit", last ? last.commitMs.toFixed(1) + " ms" : "—"],
    ["First byte · p50 / p95", percentiles(firstBytes)],
    ["Seek · p50 / p95", percentiles(seeks)],
    ["PUT retries", String(last?.retries ?? 0)],
    ["Resumes completed", resumed + " / " + resumeAttempts],
    [
      "Deduplication savings",
      last?.resumed ? "—" : saved.toLocaleString() + " bytes",
    ],
    ["Queue lag · p50 / p95", percentiles(queue.lag)],
    ["Dead letters", String(queue.dead)],
  ];
  if (queue.shards) {
    for (let i = 0; i < 8; i++) {
      const bytes = queue.shards.find((row) => row.shard === i)?.bytes ?? 0;
      rows.push([
        "Shard " + (i + 1) + " · reserved",
        (bytes / 1048576).toFixed(1) + " / 448 MiB",
      ]);
    }
  }
  panel.replaceChildren();
  for (const [key, value] of rows) {
    const row = document.createElement("div");
    row.innerHTML = "<dt></dt><dd></dd>";
    row.children[0].textContent = key;
    row.children[1].textContent = value;
    panel.append(row);
  }
  document.querySelector("#latencies")!.textContent =
    last?.latencies
      .map((n, i) => "#" + (i + 1) + " · " + n.toFixed(1) + " ms")
      .join("   ") || "No PUT requests yet";
});

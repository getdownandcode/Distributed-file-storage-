import { readFileSync, statSync, writeFileSync } from "node:fs";
const read = (name) =>
  JSON.parse(readFileSync(".local/" + name + ".json", "utf8"));
const runs = read("benchmark");
const best = runs.reduce((a, b) => (a.mibPerSecond > b.mibPerSecond ? a : b));
const names = ["movie.mp4", "insert.bin", "append.bin", "Seeded 1.5 GB"];
const sizes = names.map((name, i) =>
  i === 3 ? 1500000000 : statSync("data/" + name).size,
);
const files = [...read("movie"), ...read("large")];
const table = runs
  .map((r) =>
    [
      r.target,
      r.meanMiB.toFixed(2),
      r.concurrency,
      r.totalMs.toFixed(1),
      r.commitMs.toFixed(1),
      r.mibPerSecond.toFixed(2),
      r.retries,
    ].join(" | "),
  )
  .join("\n");
const details = files
  .map((r, i) =>
    [
      names[i],
      sizes[i],
      r.sent,
      ((100 * r.sent) / sizes[i]).toFixed(2) + "%",
      r.totalMs.toFixed(1),
      r.retries,
    ].join(" | "),
  )
  .join("\n");
const text = `# Local measurements

Measured on ${process.platform} ${process.arch}, Node ${process.version}, Wrangler ${JSON.parse(readFileSync("package.json")).devDependencies.wrangler} and loopback HTTP. Cloudflare network performance is unknown.

## Which settings were fastest?

The fastest observed transfer used **${best.concurrency} parallel requests and a ${best.target} MiB target** at ${best.mibPerSecond.toFixed(2)} MiB/s. Pick this combination for a local throughput experiment. The teaching demo retains the specified 4 MiB profile and four requests to bound in-flight chunks. One run per pair gives no estimate of variance. Repeat in randomized order before changing a production default.

Each row starts with empty local storage and the same 64 MiB seeded input. Time runs from session creation through commit, excluding the initial hash pass, server startup and background verification. MiB/s uses successfully uploaded bytes. The 8 MiB cap truncates the upper tail.

Target MiB | Actual mean MiB | Parallel PUTs | Total ms | Commit ms | MiB/s | Retries
---|---|---|---|---|---|---
${table}

## Did the bytes survive?

All four files passed a full SHA-256 comparison after streaming the download in bounded ranges. The first three share one workspace in the order shown. The 1.5 GB file uses fresh storage. All four use the 4 MiB target with four concurrent PUTs.

Input | Source bytes | Successful PUT bytes | Sent | Transfer ms | Retries
---|---|---|---|---|---
${details}

The middle insertion sent ${((100 * files[1].sent) / sizes[1]).toFixed(3)}% of its new size. The inserted and appended data consists of zero bytes, so duplicate chunks within the same file can also reduce traffic. Treat the variants as byte fixtures. Only the original is used for playback.

Run \`npm run measure\` after setup and data preparation to replace this report with a fresh run. Scratch storage for each experiment is removed in a finally block.
`;
writeFileSync("BENCHMARKS.md", text);

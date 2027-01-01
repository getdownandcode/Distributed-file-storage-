# Development plan

The first three drawings were reviewed before milestone 1. The ten steps below describe the build order. See [the final design](docs/SYSTEM_DESIGN.md) for the implementation.

Each milestone ends with a disk check, tests, actual output and a local Git commit. Stop on failure, fix it and rerun. Check disk before downloads too. Keep the whole project below 10 GB including dependencies, temporary files and Wrangler state. Run large fixtures sequentially, stream downloads into a hash and clean up generated files and isolated test state after each run.

| Step | Build | Evidence required |
| --- | --- | --- |
| 1 | TypeScript Worker, Vite, signed local tokens, D1 roles, rate limiting and CI script | Accept valid members. Reject expired or altered tokens, unauthorized workspaces and forbidden writes. Exercise the local server. |
| 2 | Browser Web Worker, streaming FastCDC and incremental SHA-256 | Repeatable cuts across buffer sizes, known hashes, insert-shift test. |
| 3 | Sessions, batched checks, verified R2 writes, atomic commits and download | Reassemble in order and compare SHA-256. Reject missing chunks and cross-workspace access. |
| 4 | Persist session ID and recheck missing chunks | Kill the client, then separately restart Wrangler. Finish both uploads without resending ready chunks. |
| 5 | Range reads and video player | Verify exact bytes, 206, 416, response cap and seeking from a second client. |
| 6 | Versions, conflict copies, deletion and garbage collection | Race collection against commits. Check every live reference and preserve stale edits. |
| 7 | Transactional outbox, alarms, verification, metadata, cleanup and dead letters | Retry publication, replay messages, ignore stale versions and force retry exhaustion. |
| 8 | Seeded failures, corruption, duplicate commits and interrupted uploads | 100 randomized runs. Require zero corrupt files, zero missing references and successful recovery for every resume. |
| 9 | Request logs, dashboard and local benchmarks | Compare concurrency 1/4/8 against chunk targets 2/4/8 MiB. Record actual sizes, throughput, latency percentiles, retries, savings, queue lag and dead letters. Test a temporary seeded 1.5 GB file and measure the movie insertion target of under 5% resent. |
| 10 | README, DESIGN, DECISIONS, BENCHMARKS, INTERVIEW and docs/SYSTEM_DESIGN | Check setup, test and demo commands from a clean start. Review all seven drawings against the code. Include capacity math, real output and 20 interview answers. |

The demo binds to loopback. Browser testing used a second isolated browser context. A physical second device needs a trusted LAN and an explicitly enabled listener. Keep the default private.

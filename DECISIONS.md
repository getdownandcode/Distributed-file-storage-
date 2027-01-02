# Design decisions

## Local development and tests

Use [Wrangler local mode](https://developers.cloudflare.com/workers/local-development/) with `wrangler dev --local` and local bindings only. No cloud resources, deployment or payment. Local persistence can demonstrate restart recovery. It cannot measure geographic replication or cloud durability.

The [Workers testing guide](https://developers.cloudflare.com/workers/testing/vitest-integration/) now directs pool users to migrate to `@cloudflare/vitest-plugin`. Use that integration for runtime tests and Node processes for restart and load tests. [Local Queues](https://developers.cloudflare.com/queues/configuration/local-development/) lack consumer concurrency. Inject duplicate deliveries explicitly and report that limitation alongside results.

## Separate permission checks, file state and bytes

Check the authenticated identity against [D1](https://developers.cloudflare.com/d1/platform/limits/) on every file request. Derive the storage prefix and [Durable Object](https://developers.cloudflare.com/durable-objects/) from the authorized workspace. Sharing one SQLite transaction boundary per workspace makes it easy to change the visible version and insert the outbox event together. A busy workspace may become a bottleneck. Keep file bytes outside [object storage limits for SQLite](https://developers.cloudflare.com/durable-objects/platform/limits/).

Use the [R2 checksum option](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) on each PUT. [R2 limits](https://developers.cloudflare.com/r2/platform/limits/) allow one concurrent write per second to the same key. Reserve a hash before writing, let contenders recheck and back off on 429. A ready chunk can be reused within its workspace. During deletion block reuse until the delete completes, then require a fresh PUT. Commit must validate readiness and add references in one transaction. A check alone never guarantees a future commit.

Stream byte ranges and bound each response to control memory and [Worker subrequests](https://developers.cloudflare.com/workers/platform/limits/). Publish IDs only to [Queues](https://developers.cloudflare.com/queues/). A crash after sending but before marking publication can cause a second delivery. Track completed jobs by file, version and type within each workspace.

## Test data and chunk sizes

The supplied MOV returned HTTP 404. The [official directory](https://download.blender.org/demo/movies/ToS/) lists a [1080p MOV archive](https://download.blender.org/demo/movies/ToS/tears_of_steel_1080p.mov.zip) that returned HTTP 200 for HEAD. The extracted MOV was remuxed with faststart and played in Chrome. Also accept a user-supplied local path. Preserve the credits and follow the [film attribution instructions](https://mango.blender.org/sharing/) linked from the [download page](https://mango.blender.org/download/).

Interpret chunk settings as binary MiB. [FastCDC](https://www.usenix.org/conference/atc16/technical-sessions/presentation/xia) selects boundaries based on content so later chunks can match after an insertion. Use a 1 MiB minimum except for the tail, a 4 MiB target and an 8 MiB hard cap. An 8 MiB target with this cap cannot average 8 MiB if some cuts are shorter. Keep the cap and report measured means separately. Hash the file incrementally before creating the session, then reread only missing slices. This costs a first pass but bounds memory and supplies the required whole-file hash up front.

## Keep the demo small

The default client uses four parallel PUTs, a 4 MiB target and batches of 128 entries. This keeps at most 32 MiB of raw upload slices in those four slots, plus hashing, browser and network buffers. The fastest single local result used a different profile. Keeping a stable chunking profile lets users compare versions fairly.

Application limits in this project are choices. A file can be up to 2 GiB with at most 4,096 parts. Each content response covers at most 16 MiB. The rate limiter uses 300 requests per signed user per ten seconds. Upload sessions expire in 24 hours. Single-use links expire in five minutes and browser sessions in one hour. These values are separate from Cloudflare service limits.

The browser saves the upload ID locally and asks the user to reselect the file. This avoids keeping a second copy. For sign-in we use passkeys and a server-managed HttpOnly cookie. The browser sends it with native video range requests. D1 lets the owner revoke active sessions. The trade-off is an extra lookup per request. Separate JWTs let command-line tests authenticate without a browser. See the [authentication walkthrough](docs/SYSTEM_DESIGN.md#17-authentication-walkthrough).

## Keep a recovery path

A commit stores three outbox entries. The metadata job records a summary in the outbox result. The verifier checks object existence and length. The cleanup job runs a bounded sweep. A single alarm handles publishing and later garbage collection. The one-hour grace period allows interrupted uploads to finish. The test override is zero. A failed send can lead to redelivery, so completion is conditional on a unique job key.

The film archive, source, MP4 and two variants take space. Benchmark runs use fresh temporary local bindings and delete their own generated state in a finally block. The 1.5 GB generator writes a MiB at a time. The measurement script streams responses into Node's SHA-256 implementation to check the independent browser-compatible hash.

## What the local tests establish

The randomized runs use a fixed seed and synthetic small parts to keep each experiment quick. They start with a saved session, fail one randomly selected PUT per run and verify all stored references. The separate recovery script actually kills a child process with SIGKILL after one confirmed PUT and then restarts Wrangler. The browser test uses two isolated Chrome contexts on one Mac. A simulated dead-letter batch tests the handler after three failed attempts. Automatic forwarding on the hosted network and physical multi-device performance remain untested.

Wrangler 4.177.0 prints a recommendation for the newer Cloudflare CLI. Wrangler still supports the requested local workflow. This project pins Wrangler and uses its local bindings. No global Cloudflare CLI installation is needed.

## Why the demo defaults stayed the same

Two passes through the same local benchmark selected different winners. The first recorded run peaked at 72.98 MiB/s with a 2 MiB target and eight uploads. The subsequent full-suite run peaked at 87.38 MiB/s with a 4 MiB target and eight uploads. The latter is the best measured setting for this machine across these trials. The UI keeps four in flight to limit memory. A stable 4 MiB profile also lets the sample data share matching boundaries across runs. Inspect the first report locally with `git show dac3efb:BENCHMARKS.md`.

## Separate free hosting profile

The local system remains the R2 reference implementation. [R2 setup](https://developers.cloudflare.com/r2/get-started/) requires activation and [usage above the allowance](https://developers.cloudflare.com/r2/pricing/) can cost money. The separate hosted configuration uses [SQLite Durable Objects on Workers Free](https://developers.cloudflare.com/durable-objects/platform/pricing/) with the same 2 GiB file limit. This keeps the storage experiment online without enabling R2 billing. The [hosting guide](HOSTING.md) explains access and deployment.

## Why eight storage objects?

[Cloudflare’s Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/) give Free accounts 5 GB across the account and 1 GB per SQLite object. A single object cannot hold a 2 GiB video. Eight 448 MiB allocations give the demo 3.5 GiB of chunk capacity with room for SQLite overhead and metadata. Other projects and daily usage can reduce the effective capacity. A 5 GB video exceeds this design.

The coordinator assigns chunks by reserved bytes so uneven chunk sizes stay balanced. Keeping the placement beside the manifest makes retries deterministic. Local R2 keeps its original path. [The diagram and example](docs/SYSTEM_DESIGN.md#18-hosted-storage) trace a read across shard boundaries.

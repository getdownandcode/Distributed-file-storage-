# Design decisions for review

## Local development and tests

Use [Wrangler local mode](https://developers.cloudflare.com/workers/local-development/) with `wrangler dev --local` and local bindings only. No cloud resources, deployment or payment. Local persistence can demonstrate restart recovery. It cannot measure geographic replication or cloud durability.

The [Workers testing guide](https://developers.cloudflare.com/workers/testing/vitest-integration/) now directs pool users to migrate to `@cloudflare/vitest-plugin`. Use that integration for runtime tests and Node processes for restart and load tests. [Local Queues](https://developers.cloudflare.com/queues/configuration/local-development/) lack consumer concurrency. Inject duplicate deliveries explicitly and report that limitation alongside results.

## Separate permission checks, file state and bytes

Check the signed identity against [D1](https://developers.cloudflare.com/d1/platform/limits/) on every request. Derive the storage prefix and [Durable Object](https://developers.cloudflare.com/durable-objects/) from the authorized workspace. Sharing one SQLite transaction boundary per workspace makes it easy to change the visible version and insert the outbox event together. A busy workspace may become a bottleneck. Keep file bytes outside [object storage limits for SQLite](https://developers.cloudflare.com/durable-objects/platform/limits/).

Use the [R2 checksum option](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) on each PUT. [R2 limits](https://developers.cloudflare.com/r2/platform/limits/) allow one concurrent write per second to the same key. Reserve a hash before writing, let contenders recheck and back off on 429. A ready chunk can be reused within its workspace. During deletion block reuse until the delete completes, then require a fresh PUT. Commit must validate readiness and add references in one transaction. A check alone never guarantees a future commit.

Stream byte ranges and bound each response to control memory and [Worker subrequests](https://developers.cloudflare.com/workers/platform/limits/). Publish IDs only to [Queues](https://developers.cloudflare.com/queues/). A crash after sending but before marking publication can cause a second delivery. Track completed jobs by file, version and type within each workspace.

## Test data and chunk sizes

The supplied MOV returned HTTP 404. The [official directory](https://download.blender.org/demo/movies/ToS/) lists a [1080p MOV archive](https://download.blender.org/demo/movies/ToS/tears_of_steel_1080p.mov.zip) that returned HTTP 200 for HEAD. The contents still need verification. Extract the movie once and remux with faststart. Also accept a user-supplied local path. Preserve the credits and follow the [film attribution instructions](https://mango.blender.org/sharing/) linked from the [download page](https://mango.blender.org/download/).

Interpret chunk settings as binary MiB. [FastCDC](https://www.usenix.org/conference/atc16/technical-sessions/presentation/xia) selects boundaries based on content so later chunks can match after an insertion. Use a 1 MiB minimum except for the tail, a 4 MiB target and an 8 MiB hard cap. An 8 MiB target with this cap cannot average 8 MiB if some cuts are shorter. Keep the cap and report measured means separately. Hash the file incrementally before creating the session, then reread only missing slices. This costs a first pass but bounds memory and supplies the required whole-file hash up front.

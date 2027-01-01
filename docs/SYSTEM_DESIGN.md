# Distributed file storage

These diagrams describe the full local R2 implementation. The [limited hosted profile](../HOSTING.md) uses SQLite pages for chunk bytes.

## 1. Problem

A connection drops near the end of an upload. How can the browser finish without sending the entire movie again? Break it into stable pieces. Give each piece a name derived from its bytes. Ask the server which names it already has.

![System context](diagrams/01-context.svg)

## 2. Functional requirements

Members can upload, resume, list and read files. Editors can create versions or delete a file. Two writers who start with the same version must both retain their work. A player can seek without downloading the prefix of the movie. Background jobs verify, summarize and clean up.

## 3. Non-functional requirements

Bound memory by streaming. Keep data isolated by workspace. Publish each version atomically and tolerate duplicate requests. Keep the project under 10 GB and run locally. The experiment targets 100 successful recoveries, zero corrupted downloads, zero missing referenced chunks and under 5% transferred after a middle insertion. Local persistence only covers process restarts on this machine.

## 4. Capacity estimates

These are planning assumptions. Use 1 MiB = 1,048,576 bytes.

| Question | Calculation |
| --- | --- |
| How many parts for 512 MiB? | 512 / 4 = 128 at an assumed 4 MiB mean |
| What is the upload request count? | 1 create + 1 check + 128 PUTs + 1 commit = 131 before retries |
| What if 75% of those parts already exist? | 128 × 0.25 = 32 PUTs, or 35 upload requests total |
| How much version metadata? | 100 such files × 3 versions × 128 = 38,400 manifest entries |
| What if each entry costs 160 bytes? | 38,400 × 160 = 6,144,000 bytes, about 5.86 MiB before indexes |
| What if all those versions are unique? | 300 × 512 MiB = 150 GiB of chunk data. This is a hypothetical workload outside the local budget. |
| How many reads for a full 512 MiB download? | At least 512 / 16 = 32 HTTP responses at the application cap |

The metadata estimate ignores page layout, indexes, upload rows and job records. The real mean chunk size varies with the file.

## 5. API

Use a signed bearer token or the demo cookie. Every API request verifies the identity and checks D1 membership. Viewers can read. Editors can also write. The API derives the workspace and object prefix. Static UI files are public.

| Method and path | Input or result |
| --- | --- |
| GET /me | User, workspace and role |
| POST /uploads | Send fileName, baseVersion, size and sha256. Supply fileId for a new version. Receive uploadId and fileId. |
| POST /uploads/:id/check | Send chunks containing hash and size. Receive missing hashes. |
| PUT /uploads/:id/chunks/:hash | Send raw bytes with a known length. Success returns 204. |
| POST /uploads/:id/commit | Send ordered chunks. Receive the actual fileId and version, including a conflict copy if applicable. |
| GET /files | Live file names, IDs and current versions |
| GET /files/:id/manifest | Current version, whole-file hash and ordered offsets |
| GET /files/:id/content | Single byte range, bounded to 16 MiB |
| DELETE /files/:id | Hide the file and drop references for all its versions |
| GET /metrics | Last 500 completed job latencies in milliseconds and cumulative dead-letter count |

A new upload starts at base version zero. An update requires a known file and a positive base version. A 401 requires a fresh token, 403 denies access, 409 asks the uploader to recheck, 410 ends an expired session, 422 signals a checksum failure and 429 indicates throttling.

## 6. Data model

![Data model](diagrams/05-data-model.svg)

[D1](../db/directory.sql) maps a user to a role within a workspace. The [workspace schema](../src/store.ts) keeps the file head, version history and ordered references together. The same hash may appear at several indexes. The hash index lets cleanup check references without scanning every file. R2 uses `ws/{workspaceId}/{sha256}`. Relationships in the diagram include links enforced by application logic.

## 7. High-level design

![System architecture](diagrams/02-containers.svg)

The browser talks to one Worker. The Worker authorizes the request, chooses the named Durable Object and forwards it. That object owns both chunk lifecycle and manifest changes. A second entry point on the Worker consumes jobs from the local queues. Each message has a workspace ID, file ID, version and job type. Movie bytes stay out of the queue.

## 8. Upload deep dive

![Upload sequence](diagrams/03-upload-sequence.svg)

1. A Web Worker streams the file. A fixed Gear table makes content-defined boundaries repeatable. The chunker skips the first MiB, tests a stricter mask before the target and a looser mask afterward. At 8 MiB it cuts unconditionally. The last part may be short.
2. Incremental SHA-256 runs over each chunk and the original byte stream. The browser keeps the manifest in memory. To upload it reads only missing slices from the selected file.
3. The client asks about up to 128 entries at once. A set removes repeated hashes within the transfer. Four workers take slices from a shared list.
4. A PUT reserves the hash. R2 checks the bytes against the expected digest. Only a successful write changes the row to ready.
5. Commit validates the ready states and sizes, calculates byte offsets, stores each reference and advances the head. A rollback discards all those changes. The stored session result makes a lost commit reply recoverable.
6. The same transaction writes the three jobs. The alarm publishes pending rows and marks them sent afterward. An interruption between sending and marking can produce duplicates.

The server stores the client-declared whole-file hash. It checks each new chunk and the total length. The independent round-trip tests check the ordered file digest. An untrusted client could declare a false full-file digest. A trusted background rehash would close that gap at the cost of rereading the entire file.

## 9. Download and seek

![Download and seek](diagrams/04-download-seek.svg)

Take `abcdefabc` stored as `abc`, `def`, `abc`. The inclusive range 2–5 starts at the last byte of the first chunk. It ends at the last byte of the second. The server reads one byte plus three bytes, then responds with `Content-Range: bytes 2-5/9`.

The [streamer](../src/content.ts) accepts a single closed, open-ended or suffix range. It rejects empty, reversed, unsatisfiable and multipart ranges with 416. For a file larger than the response cap, even a plain GET returns the first bounded 206 response. A complete downloader must request the next offset until it reaches the manifest size. See [the measurement client](../scripts/measure.mjs). Each response uses a single manifest snapshot. A sequence of requests across a concurrent replacement could mix versions. A production client should pin a version or use an ETag.

## 10. Consistency

The synchronization point is the SQLite transaction inside one WorkspaceDO. There is no network wait between checking readiness and recording references. An update compares the current version with the session base. A mismatch allocates a new ID. A successful retry returns the stored ID and version.

**Why cleanup cannot delete a referenced chunk in this design**

- If commit runs first, its reference makes the collector's absence check fail.
- If collection runs first, it checks for zero references and marks the row deleting in one transaction. Commit requires ready and therefore fails. PUT also refuses the reservation until deletion finishes.
- R2 deletion happens after reservation. Only afterward does the object remove the row. The uploader can now PUT again. A crash leaves a deleting row that a later sweep can retry. A guard prevents overlapping sweeps inside the object.
- A check response is advisory. It never creates a reference. An active PUT has an in-memory reservation and is skipped by that object's collector.

This argument assumes all writes pass through the object and the bucket is private. A manual bucket deletion can still destroy data. The queue detects a missing object but cannot reconstruct it.

## 11. Failure handling

![Failure recovery](diagrams/06-failures.svg)

| Failure | Recovery |
| --- | --- |
| Browser closes | Reselect the source. Recover the saved session and check again. |
| Request times out during PUT | Recheck missing hashes with bounded exponential backoff. |
| Wrangler restarts | Reopen the same persistence directory and reuse the session. |
| Duplicate queue message | Check the completion row keyed by file, version and type. Repeated verification reads are harmless. |
| Version changes during verification | Check the current head again after each asynchronous read. |
| Job repeatedly fails | The configured queue allows two retries. Its dead-letter consumer records the failed ID. |
| Collector runs too early | The grace period defers recent chunks. Later alarms retry orphaned rows. |

Verification checks existence and size. Metadata stores a summary. Cleanup considers at most 128 hashes per sweep. Dead letters require investigation. Expired session rows, deleted file markers and completed outbox history have no retention policy in this lab.

## 12. Scaling

![Scaling by workspace](diagrams/07-scaling.svg)

One workspace maps to one object. Adding workspaces distributes independent writes. One busy workspace still concentrates metadata work, storage calls and streaming. Watch per-workspace request latency and queue delay before redesigning.

At 100 times the traffic, first separate heavy reads from metadata updates and paginate file lists. If writes still dominate, route by file ID within that workspace. A shared chunk registry would need durable reservations before manifest publication and reconciliation after a crash. This proposal sacrifices the current single-transaction proof. It is excluded from the demo.

## 13. Security

The local setup generates a signing secret. HMAC binds the user, workspace and expiry. D1 checks current membership even for a valid token. Hashes are validated and never accepted as full bucket paths. Workspace prefixes keep matching content separate across tenants. File names render as text.

Use trusted files on loopback. The script-readable token and cookie, local demo identity, unencrypted HTTP and local state are learning conveniences. Real deployment needs secure sessions, origin checks, quotas, TLS, monitoring and a recovery plan. The disk scripts check test budgets. They do not enforce a continuous storage quota on interactive uploads.

## 14. Observability

Each API response gets an X-Request-ID. Structured logs include method, path and status. The Metrics tab reports the latest successful upload in that tab, including total time with hashing, successful PUT bytes per transfer second, individual PUT timings, nearest-rank percentiles, commit latency and retries. Resume counts are per tab. Savings exclude resumed runs because a previously transferred chunk could otherwise look like deduplication.

The player measures a one-byte range probe and the time between seeking and seeked events. These samples describe that browser. Queue lag measures commit to job completion in the workspace. Refresh after jobs finish. An empty sample set displays a dash.

## 15. Measured results

The seeded failure test recovered 100 uploads and checked 415 references. No download digest differed and no referenced object was missing. This uses small synthetic chunks and injected request failures. A separate process test killed one client, restarted Wrangler and sent 74 of the original 111 bytes. The browser decoded a frame at 480 seconds in a second isolated session on the same Mac.

The movie insertion sent 7,131,790 of 584,819,157 bytes. The 1,500,000,000-byte seeded transfer passed the full download check. [Benchmark details](../BENCHMARKS.md) include all nine combinations. These are local observations.

## 16. Alternatives considered

- Fixed-size cuts simplify offsets but an insertion shifts later boundaries. Content-defined cuts can resynchronize.
- A single global coordinator makes transactions simple but couples unrelated workspaces.
- Sending a job only after commit leaves a window where a crash loses the notification. The outbox keeps a durable record.
- Direct client writes to the bucket require a second authorization and lifecycle protocol. Proxying through the object keeps the learning example small and costs an extra hop.
- Transcoding and adaptive playlists would broaden device support. Range playback lets the project focus on storage.

## 17. Authentication walkthrough

1. The owner's Mac signs a one-hour JWT using the private hosted key. Local development uses a separate secret. A JWT is a signed identity statement. Its contents are readable, so it must never contain the signing key or personal secrets.
2. The browser receives the token in the link fragment and clears the fragment. It uses a bearer header for API calls and a same-site cookie for video requests.
3. The Worker uses [jose](../shared/token.ts) to verify HS256, issuer, audience, token type, issuance time and expiration. Missing or invalid credentials return 401.
4. The Worker checks the signed user and workspace against D1 on every request. It looks up the current role there. Removing membership blocks a previously valid token with 403. Only editors can write.
5. The authorized workspace selects the Durable Object. A client cannot choose a different workspace by changing the request path.

This is owner-issued authentication. It does not provide public registration or identity-provider login. A copied link grants access until expiry. There is no per-token revocation list. Removing membership blocks all sessions for that workspace user. Cloudflare Access was left inactive because its checkout required authorization for potential overages.

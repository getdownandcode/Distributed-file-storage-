# 20 interview questions

### 1. What is the core idea?

Store the bytes once per distinct chunk in a workspace. Store each file version as an ordered list of references. A reader can reconstruct the file or just a requested range.

### 2. Why use a Durable Object?

One object per workspace puts related metadata changes in the same SQLite transaction. The cost is a busy workspace can concentrate requests on one object.

### 3. Why have D1 as well?

D1 maps people to workspaces. The Worker can reject an unauthorized request before contacting the workspace object. This adds one membership query per API request.

### 4. Why use FastCDC?

A small insertion can shift every later fixed boundary. A rolling fingerprint can find the same content boundary again. The measured insertion sent 1.219% of the new movie.

### 5. What makes chunking deterministic?

The Gear table starts from a fixed seed. The scanner tracks its state across stream reads and resets it at each cut. Changing the chunk profile can change the boundaries.

### 6. Why hash twice?

Per-chunk SHA-256 names an object and checks a write. Whole-file SHA-256 identifies the exact byte order. The client calculates both in one streaming pass.

### 7. How much memory does upload use?

Four concurrent slices of at most 8 MiB account for up to 32 MiB of raw slice data. Stream buffers, browser copies and manifest entries add overhead. Actual peak memory needs separate measurement.

### 8. Can matching files in two workspaces share bytes?

No. The authorized workspace determines both the Durable Object and the bucket prefix. This avoids exposing another tenant's chunk inventory.

### 9. How does resume work?

The browser stores the session ID. After reselecting the file it hashes it again, checks batches against the server and sends missing chunks. A server restart test reused one of three chunks.

### 10. When can a reader see a new version?

After the transaction that stores references, advances the file head, records the session result and writes outbox entries commits. A failed validation rolls back every one of those changes.

### 11. What if the commit reply disappears?

A retry with the same upload ID finds the stored version and file ID. It returns those values even if the first attempt created a conflict copy.

### 12. How are conflicting edits handled?

An editor starts from a base version. At commit, a stale base causes a new file called Conflict - followed by the submitted name. The original keeps the first editor's change.

### 13. Can cleanup race with a new reference?

Cleanup reserves a hash by marking it deleting only while no references exist. Commit accepts only ready rows. Whichever transaction runs first excludes the other until the state changes.

### 14. Why include an outbox?

SQLite and a queue do not share a transaction. A durable job record allows later publication. Recording success after sending creates a duplicate window that the consumer must tolerate.

### 15. How are duplicate jobs handled?

Each workspace uses the same file ID, version and type to find its job row. Reads can repeat. The conditional completion update records a single result.

### 16. What happens after repeated job failures?

The jobs queue retries twice and then forwards to failed-jobs. The handler marks the failed row. The dashboard counts it. There is no automatic repair of lost data.

### 17. How do you implement seeking?

Convert inclusive byte bounds to overlaps with the manifest. Read each overlap with an R2 range and stream them in order. For bytes 2–5 of abcdefabc the answer is cdef.

### 18. How did you benchmark fairly?

Each pair of settings used fresh storage with the same seeded input. Timing excluded hashing. One sample per configuration is noisy. More runs in random order would improve confidence.

### 19. What would you do about a hot workspace?

First measure latency by workspace. If writes dominate, split by file ID and use a chunk registry with durable reservations. That adds cross-shard recovery work.

### 20. What does the demo leave unproved?

Local recovery cannot prove cloud replication, disaster recovery, production performance or simultaneous behavior across physical devices. A real deployment would also need secure authentication, quotas and independent verification of the full-file digest.

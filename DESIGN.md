# Design in five minutes

A file has a name and a current version. That version has an ordered list of chunk hashes, sizes and byte offsets. The list is called a **manifest**. The local lab stores raw chunks in R2. On Cloudflare the [hosted storage layer](docs/SYSTEM_DESIGN.md#18-hosted-storage) distributes them across eight SQLite Durable Objects.

Imagine a file made of `abc`, `def`, `abc`. Its manifest has three entries but it needs two stored objects. Seeking to bytes 2 through 5 returns `cdef`. The same idea works when each chunk is several MiB.

![System context](docs/diagrams/01-context.svg)

## Requirements and sizing

Support interrupted uploads, safe concurrent edits, workspace isolation and video seeking. One hypothetical 512 MiB movie at a 4 MiB mean needs about 128 manifest rows. Ten independent movies need about 1,280 rows and 5 GiB before reuse. Reserve disk for local test data separately. These are estimates.

## What keeps the data safe?

- One SQLite Durable Object coordinates metadata for each workspace. Readers see a complete committed manifest. D1 controls membership.
- Verified chunks become ready. A commit can reference only ready chunks. Cleanup marks unreferenced chunks as deleting before asking storage to remove the bytes.
- A stale edit creates another file. A repeated commit returns the saved result.
- A transactional outbox keeps background work discoverable even if queue delivery fails. Jobs can run again safely.

## Trade-offs

A busy workspace concentrates metadata requests in one object. First measure per-workspace latency, then split by file ID only if justified. A split would require coordinated reservations for shared chunks. Verification uses one R2 HEAD per manifest entry locally. On Cloudflare it batches the checks by shard. Two client passes cost time but bound memory. A lost local disk loses all data.

See [the full walkthrough](docs/SYSTEM_DESIGN.md) for failure cases, API details and the proposed hot-workspace design.

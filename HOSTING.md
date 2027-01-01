# Hosted demo

[Open File lab](https://distributed-file-lab.amarkerpala59.workers.dev) · [GitHub checks](https://github.com/getdownandcode/Distributed-file-storage-/actions)

## Open your private workspace

On the original Mac, double-click **Open hosted demo.command**. It generates a one-hour editor link and opens it in your default browser. You can also run `npm run hosted:link` to print the link for a second trusted device. Anyone with that link can edit and delete workspace files until it expires. Do not publish it.

The public URL only opens the interface. A clone of the public repository cannot sign in. The signing key is a Worker secret and a private file on the owner's Mac at `.local/hosted-secret.json`. Keep that file out of Git and do not remove it when cleaning up test data. Local development uses a separate key.

## What runs on Cloudflare?

The [hosted config](wrangler.hosted.json) publishes the Vite assets and API Worker. D1 holds the membership directory. Each workspace stores both manifests and chunks in a SQLite Durable Object. The job and dead-letter queues deliver IDs. There is no R2 binding in the hosted configuration.

The [SQLite adapter](src/sqlite-bytes.ts) checks each chunk's SHA-256, splits it into 256 KiB pages, and writes those pages in one transaction. Range requests read only the needed pages. The 32 MiB file cap and 64 MiB unique chunk budget are application choices. Metadata is additional. Unreferenced chunks remain until garbage collection after a one-hour grace period. Deleting an upload may take time to recover space.

Use small disposable files. The hosted app shares the account's [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/). Free quotas can stop requests. No R2 subscription was activated. Run the movie, load and failure tests locally.

## Verify or update

- `npm run hosted:test` tests the hosted configuration locally.
- `npm run hosted:check` uses the private key to upload a temporary file to the live app, compare a range and full download, check queue metrics and remove the file.
- `npm run hosted:deploy` runs the test suite and publishes the current working tree with Wrangler on the authorized Mac. Use it from a clean, reviewed checkout of main. It preserves the deployed secret.

GitHub Actions checks both profiles and bundles the hosted Worker with a dry run. Releases are manual. GitHub has no Cloudflare deployment credentials. The initial deployment used a dedicated D1 database, the [directory schema](db/directory.sql), two project-specific queues and a random signing key. The IDs in the hosted configuration belong to this deployment. Use your own account resources, hostname and fresh secret for another deployment.

# Hosted demo

[Open File lab](https://distributed-file-lab.amarkerpala59.workers.dev) · [GitHub checks](https://github.com/getdownandcode/Distributed-file-storage-/actions)

## Open your private workspace

1. On the original Mac, double-click **Open hosted demo.command**. This opens a private owner link in the default browser.
2. Choose **Manage sign-in → Add passkey** and approve the device prompt. Sign out.
3. Return to [File lab](https://distributed-file-lab.amarkerpala59.workers.dev) and choose **Sign in with a passkey**. You can work for one hour per sign-in.

Only the Mac shortcut opens sign-in management. To recover from a lost device, reopen the shortcut and choose **Revoke all passkeys and sessions**. This signs Alex out everywhere in this workspace. Reopen the shortcut to register another passkey. The reset leaves unused links and separate API tokens valid until they expire.

### Give a guest access

Run one command in the project folder on the original Mac. Send the printed link privately. The first person to open it within five minutes gets a one-hour session. Guests cannot manage passkeys.

| Command | Shared identity | Access |
| --- | --- | --- |
| `npm run hosted:viewer` | Sam | Read and download |
| `npm run hosted:link` | Alex | Read, upload, update and delete |

Guests share demo identities. Use disposable data and choose viewer access unless the guest needs to edit.

The public URL only opens the interface. A clone of the public repository cannot sign in. The signing key is a Worker secret and a private file on the owner's Mac at `.local/hosted-secret.json`. Keep that file out of Git and do not remove it when cleaning up test data. Local development uses a separate key.

## What runs on Cloudflare?

The [hosted config](wrangler.hosted.json) publishes the Vite assets and API Worker. D1 holds membership, passkey public keys and session records. Each workspace has one metadata coordinator and eight SQLite Durable Objects for file bytes. The job and dead-letter queues deliver IDs. There is no R2 binding in the hosted configuration.

The [SQLite adapter](src/sqlite-bytes.ts) checks each chunk's SHA-256, splits it into 256 KiB pages, and writes those pages in one transaction. Range requests read only the needed pages. Each file can reach **2 GiB**. Eight shards reserve up to 448 MiB each for a total of **3.5 GiB**. Earlier versions and incomplete uploads also consume space. A chunk must fit on one shard, so the last few MiB can be unusable. Check **Metrics** for per-shard reservations. Unreferenced chunks remain until garbage collection after a one-hour grace period. Deleting an upload may take time to recover space.

Use disposable test videos. A second full 2 GiB upload may exceed capacity if it shares no chunks with the first. The hosted app shares the account's [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/). Free quotas can stop requests. No R2 subscription was activated. Run bulk benchmarks and failure tests locally. See the [storage diagram](docs/SYSTEM_DESIGN.md#18-hosted-storage).

## Verify or update

- `npm run hosted:test` tests the hosted configuration locally.
- `npm run hosted:check` uses the private key to upload a temporary file to the live app, compare a range and full download, check queue metrics and remove the file.
- `npm run hosted:deploy` runs the test suite and publishes the current working tree with Wrangler on the authorized Mac. Use it from a clean, reviewed checkout of main. It preserves the deployed secret.

GitHub Actions checks both profiles and bundles the hosted Worker with a dry run. Releases are manual. GitHub has no Cloudflare deployment credentials. The initial deployment used a dedicated D1 database, the [directory schema](db/directory.sql) followed by the [authentication tables](db/auth.sql), two project-specific queues and a random signing key. The IDs in the hosted configuration belong to this deployment. Use your own account resources, hostname and fresh secret for another deployment.

## Large-file checks

| Environment | Input | Observed result |
| --- | --- | --- |
| Cloudflare Workers Free | 1,150,171,268-byte synthetic H.264 MP4 | Interrupted at 4%, reselected the same file and completed the upload. All eight shards held data. An isolated viewer session decoded a frame at 350 seconds. |
| Local Wrangler using the hosted config | 2,147,483,648 bytes in 256 distinct chunks | Each shard held 256 MiB. Downloaded the entire file in ranges and matched the source SHA-256. |

The live check compared 8 KiB at the beginning, at offset 1 GiB and at the end. Both Chrome contexts ran on the same Mac. The test file was deleted after playback. The full digest comparison ran locally.

Run `npm run capacity` after setup to repeat the 2 GiB check without cloud traffic. The script creates temporary storage, generates each chunk in memory and removes its test directory on exit.

To generate a similar disposable video for the browser test, use FFmpeg from the project folder. The second command runs only if the disk check succeeds.

```sh
node scripts/disk.mjs 1500000000 && \
  ffmpeg -f lavfi -i testsrc2=size=1920x1080:rate=30 -c:v libx264 \
    -preset ultrafast -crf 13 -pix_fmt yuv420p -fs 1150M \
    -movflags +faststart data/shard-test.mp4
```

Select the MP4 in the hosted app. Reload after transfer begins, select the same file again and check **Metrics** for the shard sizes. Open a separate browser with a viewer link and seek near the end. Delete the test file in the editor when finished.

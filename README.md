# Distributed file storage

Upload a movie, close the tab halfway through, and finish it later. Open a second browser to jump to a scene. Change a small part of the movie and watch how few bytes the browser sends again.

## Choose a demo

- **[Cloudflare demo](https://distributed-file-lab.amarkerpala59.workers.dev)** runs on Workers Free. Access is private. On the owner's Mac, double-click **Open hosted demo.command** in the project folder. Choose **Manage sign-in → Add passkey**. Next time use **Sign in with a passkey** at the public URL. Upload up to **2 GiB per file**. Eight SQLite Durable Objects share a 3.5 GiB budget for unique chunks. Open **Metrics** to see how the bytes are distributed. See [hosted setup](HOSTING.md).
- **Local lab** runs the full R2 version, including the movie and 1.5 GB tests. Wrangler simulates all services locally. No cloud account is required. Use this mode for the steps below.

[GitHub Actions](https://github.com/getdownandcode/Distributed-file-storage-/actions) checks both storage profiles on pushes to main and on pull requests.

## Try a large video on Cloudflare

Choose a 1–2 GB MP4. Wait for the first scan to finish, then reload during the upload. Select the same file in the same browser profile. The app scans it again and transfers only missing chunks. Click **Play** after the file appears and jump near the end. For a second device, create a [viewer link](HOSTING.md#give-a-guest-access).

![Hosted storage](docs/diagrams/09-hosted-storage.svg)

## Watch another browser update

Open the same workspace in two browsers. Leave **Metrics** open in one and upload a file in the other. Watch verification, metadata and cleanup finish. Switch back to **Files**, then create a new version or delete the file in the editor. The second browser updates automatically.

**Live** indicates a WebSocket connection. **HTTP · 15s** means visible tabs refresh every 15 seconds while the socket reconnects. Both views also have a manual Refresh button. See the [sequence diagram](docs/SYSTEM_DESIGN.md#19-live-workspace-updates).

## Start the local lab

Use Node.js 24, npm and a recent Chrome browser. The full movie tests also use FFmpeg, Python 3, curl and unzip. The scripts were tested on macOS.

```sh
cd "$HOME/Desktop/Distributed file storage"
npm run setup
npm run demo
```

Once Wrangler is ready, open the **one-time link** from the terminal within five minutes. You’ll enter Studio as Alex, an editor. Choose **Manage sign-in → Add passkey** to return later at `http://localhost:8787`. Use localhost consistently. Your hosted passkey is separate.

A browser session lasts one hour. Stop the server with Control-C and run `npm run demo` again for a fresh owner link. Keep the link and `.dev.vars` private. See the [authentication diagram](docs/SYSTEM_DESIGN.md#17-authentication-walkthrough).

## Try it

1. Choose a file. For the sample film, run `scripts/prepare-data` in another terminal and choose `data/movie.mp4`. The first pass hashes the file.
2. Close the tab during transfer. Reopen `http://localhost:8787` in the same browser profile and select the same file. The browser checks the stored chunks again.
3. In another browser on this Mac, sign in with your passkey or restart the demo for a new link. Click **Play**, then jump to 8:00. **Metrics** shows playback timings. Refresh metrics after background jobs finish.
4. Upload the identical file again. The transfer should send zero new chunk bytes. Use **New version** to update an existing file. To try a conflict, open two tabs before updating the same row in each.
5. **Delete** removes every version of that file. Other files that reuse its chunks stay readable.

![System architecture](docs/diagrams/02-containers.svg)

## Tests

| Command | What it runs |
| --- | --- |
| `npm test` | Type checks, Node tests, Workers tests including 100 interrupted uploads, and the UI build |
| `npm run ci` | The above plus real local HTTP and process restart tests |
| `npm run all` | CI, movie preparation, browser playback, all nine benchmarks, both variants and a temporary 1.5 GB file |
| `npm run events` | Test live updates, background jobs, blocked sockets and reconnection in three isolated Chrome sessions |
| `npm run capacity` | Locally store 2 GiB across eight SQLite objects, stream it back, compare SHA-256 and discard the temporary state |
| `npm run measure` | Regenerate [BENCHMARKS.md](BENCHMARKS.md) from prepared data |

Run the full suite with the demo stopped. It needs Chrome and port 8819. The demo uses port 8787. The first full run fetches the movie archive. It rewrites generated data and the benchmark report. Use `scripts/prepare-data "/absolute/path/to/movie.mov"` to prepare your own MP4-compatible source. The automated seek test expects a film longer than eight minutes.

Actual sample output from a clean checkout

```text
ℹ pass 2
Tests  14 passed (14)
Authenticated: { user: 'alex', workspace: 'studio', role: 'editor' }
Restart recovery passed. Sent 74 of 111 bytes
```

The local movie experiment sent **1.219%** after a 1 MiB middle insertion. See [the measurements](BENCHMARKS.md) for the input sizes and limitations.

## Read the code

| Start with | What to look for |
| --- | --- |
| [Chunker](shared/chunk.ts) and [upload client](shared/upload.ts) | Reproducible cuts, batching and retries |
| [Worker](src/index.ts) and [auth](src/auth.ts) | Token, workspace role and routing |
| [Workspace](src/workspace.ts) and [store](src/store.ts) | Why files only appear after commit |
| [Hosted storage](src/shards.ts) | Chunk placement, retries and reads across eight storage objects |
| [Streaming](src/content.ts) and [jobs](src/jobs.ts) | Byte offsets, outbox and duplicate delivery |
| [Browser](web/main.ts) and [metrics](web/metrics.ts) | Resume state, playback and percentiles |

Read the [short design](DESIGN.md), [illustrated system design](docs/SYSTEM_DESIGN.md), [decisions](DECISIONS.md), [20 interview questions](INTERVIEW.md) or [development plan](PLAN.md). Open any [editable diagram](docs/diagrams/) in the free Excalidraw editor. SVG previews are included.

## Local data

Demo state lives in `.wrangler/`. Tests use `.local/` and fixtures use `data/`. Git ignores these directories. Disk checks reserve space before the large tests, with a 10 GB project budget. User uploads also consume space. Check `du -sh .` before adding more movies. Deleting local state loses local files. There is no remote backup.

Demo film — [Tears of Steel](https://mango.blender.org/download/), (CC) Blender Foundation | [mango.blender.org](https://mango.blender.org/), [CC BY 3.0](https://mango.blender.org/sharing/). The script remuxes the video and makes two edited binary fixtures. Keep the original credits. Media is excluded from Git.

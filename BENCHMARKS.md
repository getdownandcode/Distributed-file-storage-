# Local measurements

Measured on darwin arm64, Node v24.17.0, Wrangler 4.177.0 and loopback HTTP. Cloudflare network performance is unknown.

## Which settings were fastest?

The fastest observed transfer used **8 parallel requests and a 2 MiB target** at 72.98 MiB/s. Pick this combination for a local throughput experiment. The teaching demo retains the specified 4 MiB profile and four requests to bound in-flight chunks. One run per pair gives no estimate of variance. Repeat in randomized order before changing a production default.

Each row starts with empty local storage and the same 64 MiB seeded input. Time runs from session creation through commit, excluding the initial hash pass, server startup and background verification. MiB/s uses successfully uploaded bytes. The 8 MiB cap truncates the upper tail.

Target MiB | Actual mean MiB | Parallel PUTs | Total ms | Commit ms | MiB/s | Retries
---|---|---|---|---|---|---
2 | 3.05 | 1 | 1425.1 | 10.6 | 44.91 | 0
2 | 3.05 | 4 | 952.7 | 11.9 | 67.18 | 0
2 | 3.05 | 8 | 877.0 | 10.7 | 72.98 | 0
4 | 5.33 | 1 | 934.1 | 11.8 | 68.52 | 0
4 | 5.33 | 4 | 1311.4 | 11.3 | 48.80 | 0
4 | 5.33 | 8 | 1362.4 | 10.8 | 46.98 | 0
8 | 6.40 | 1 | 1166.9 | 10.8 | 54.84 | 0
8 | 6.40 | 4 | 931.7 | 9.1 | 68.69 | 0
8 | 6.40 | 8 | 1149.6 | 11.2 | 55.67 | 0

## Did the bytes survive?

All four files passed a full SHA-256 comparison after streaming the download in bounded ranges. The first three share one workspace in the order shown. The 1.5 GB file uses fresh storage. All four use the 4 MiB target with four concurrent PUTs.

Input | Source bytes | Successful PUT bytes | Sent | Transfer ms | Retries
---|---|---|---|---|---
movie.mp4 | 583770581 | 583770581 | 100.00% | 8786.2 | 0
insert.bin | 584819157 | 7131790 | 1.22% | 130.5 | 0
append.bin | 594256341 | 13624729 | 2.29% | 257.4 | 0
Seeded 1.5 GB | 1500000000 | 1500000000 | 100.00% | 18153.7 | 4

The middle insertion sent 1.219% of its new size. The inserted and appended data consists of zero bytes, so duplicate chunks within the same file can also reduce traffic. Treat the variants as byte fixtures. Only the original is used for playback.

Run `npm run measure` after setup and data preparation to replace this report with a fresh run. Scratch storage for each experiment is removed in a finally block.

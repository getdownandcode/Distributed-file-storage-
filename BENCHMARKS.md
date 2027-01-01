# Local measurements

Measured on darwin arm64, Node v24.17.0, Wrangler 4.177.0 and loopback HTTP. Cloudflare network performance is unknown.

## Which settings were fastest?

The fastest observed transfer used **8 parallel requests and a 4 MiB target** at 87.38 MiB/s. Pick this combination for a local throughput experiment. The teaching demo retains the specified 4 MiB profile and four requests to bound in-flight chunks. One run per pair gives no estimate of variance. Repeat in randomized order before changing a production default.

Each row starts with empty local storage and the same 64 MiB seeded input. Time runs from session creation through commit, excluding the initial hash pass, server startup and background verification. MiB/s uses successfully uploaded bytes. The 8 MiB cap truncates the upper tail.

Target MiB | Actual mean MiB | Parallel PUTs | Total ms | Commit ms | MiB/s | Retries
---|---|---|---|---|---|---
2 | 3.05 | 1 | 899.5 | 9.1 | 71.15 | 0
2 | 3.05 | 4 | 796.3 | 8.9 | 80.37 | 0
2 | 3.05 | 8 | 828.5 | 9.9 | 77.25 | 0
4 | 5.33 | 1 | 788.8 | 8.5 | 81.14 | 0
4 | 5.33 | 4 | 775.5 | 9.1 | 82.53 | 0
4 | 5.33 | 8 | 732.4 | 8.1 | 87.38 | 0
8 | 6.40 | 1 | 807.3 | 8.2 | 79.28 | 0
8 | 6.40 | 4 | 763.4 | 8.3 | 83.83 | 0
8 | 6.40 | 8 | 879.2 | 7.5 | 72.79 | 0

## Did the bytes survive?

All four files passed a full SHA-256 comparison after streaming the download in bounded ranges. The first three share one workspace in the order shown. The 1.5 GB file uses fresh storage. All four use the 4 MiB target with four concurrent PUTs.

Input | Source bytes | Successful PUT bytes | Sent | Transfer ms | Retries
---|---|---|---|---|---
movie.mp4 | 583770581 | 583770581 | 100.00% | 7522.4 | 0
insert.bin | 584819157 | 7131790 | 1.22% | 337.0 | 0
append.bin | 594256341 | 13624729 | 2.29% | 228.8 | 0
Seeded 1.5 GB | 1500000000 | 1500000000 | 100.00% | 16807.2 | 0

The middle insertion sent 1.219% of its new size. The inserted and appended data consists of zero bytes, so duplicate chunks within the same file can also reduce traffic. Treat the variants as byte fixtures. Only the original is used for playback.

Run `npm run measure` after setup and data preparation to replace this report with a fresh run. Scratch storage for each experiment is removed in a finally block.

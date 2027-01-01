import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { scan, MiB } from "../shared/chunk.ts";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function* blocks(bytes, step) {
  for (let i = 0; i < bytes.length; i += step)
    yield bytes.subarray(i, i + step);
}
test("cuts and digests are independent of stream boundaries", async () => {
  const data = Buffer.alloc(24 * MiB + 1);
  const result = await scan(blocks(data, 6863));
  assert.deepEqual(result, await scan(blocks(data, MiB)));
  assert.equal(result.sha256, digest(data));
  for (const { hash, size, offset } of result.chunks) {
    assert.ok(size <= 8 * MiB);
    assert.equal(hash, digest(data.subarray(offset, offset + size)));
  }
  assert.deepEqual(await scan(blocks(Buffer.alloc(0), 10)), {
    chunks: [],
    size: 0,
    sha256: digest(""),
  });
});
test("a middle insertion resynchronizes with the original suffix", async () => {
  const data = Buffer.alloc(48 * MiB);
  let x = 47;
  for (let i = 0; i < data.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    data[i] = x;
  }
  const before = await scan(blocks(data, 32000));
  const after = await scan(
    blocks(
      Buffer.concat([
        data.subarray(0, 24 * MiB),
        Buffer.alloc(MiB),
        data.subarray(24 * MiB),
      ]),
      58000,
    ),
  );
  assert.ok(
    before.chunks
      .filter((c) => c.offset > 24 * MiB)
      .some((c) =>
        after.chunks.some(
          (d) => d.hash === c.hash && d.offset === c.offset + MiB,
        ),
      ),
  );
});

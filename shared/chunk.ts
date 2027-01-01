import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
export const MiB = 1024 * 1024;
export interface Chunk {
  hash: string;
  size: number;
  offset: number;
}
export interface Manifest {
  size: number;
  sha256: string;
  chunks: Chunk[];
}

// A fixed seed makes the Gear lookup table part of the file format.
let seed = 0x9e3779b9;
const gear = Uint32Array.from({ length: 256 }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
});

// FastCDC skips the first MiB. A stricter mask before the target
// discourages tiny chunks, then a looser mask encourages a cut.
export async function scan(
  source: AsyncIterable<Uint8Array>,
  target = 4,
): Promise<Manifest> {
  if (![2, 4, 8].includes(target)) throw Error("Invalid chunk target");
  const average = target * MiB;
  const strict = average * 2 - 1,
    loose = average / 2 - 1;
  const file = sha256.create();
  const chunks: Chunk[] = [];
  let offset = 0,
    size = 0,
    fingerprint = 0;
  function cut() {
    chunks.push({ hash: bytesToHex(current.digest()), size, offset });
    current = sha256.create();
    offset += size;
    size = 0;
    fingerprint = 0;
  }
  let current = sha256.create();
  for await (const buffer of source) {
    file.update(buffer);
    let start = 0;
    for (let i = 0; i < buffer.length; i++) {
      size++;
      if (size < MiB) continue;
      fingerprint = (fingerprint << 1) + gear[buffer[i]];
      if (
        size === 8 * MiB ||
        (fingerprint & (size < average ? strict : loose)) === 0
      ) {
        current.update(buffer.subarray(start, i + 1));
        cut();
        start = i + 1;
      }
    }
    current.update(buffer.subarray(start));
  }
  if (size) cut();
  return { chunks, size: offset, sha256: bytesToHex(file.digest()) };
}

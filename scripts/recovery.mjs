import { start, token, origin } from "./server.mjs";
import { upload } from "../shared/upload.ts";
import { fork } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const key = process.argv[2] ?? randomUUID();
const data = [key + "a", key + "b", key + "c"];
const chunks = data.map((s, i) => ({
  hash: hash(s),
  size: s.length,
  offset: i * s.length,
}));
const config = {
  base: origin,
  token,
  name: key,
  manifest: { sha256: hash(data.join("")), size: data.join("").length, chunks },
  read: async (part) =>
    new TextEncoder().encode(data[part.offset / part.size]).buffer,
  concurrency: 1,
};
if (process.send) {
  let session;
  await upload({
    ...config,
    save: (s) => (session = s),
    progress: (bytes) => {
      if (bytes > 0) process.send(session);
    },
    read: async (part) => {
      if (part !== chunks.at(-1))
        await new Promise((resolve) => setTimeout(resolve, 30000));
      return config.read(part);
    },
  });
} else {
  let stop = await start();
  try {
    const client = fork(import.meta.filename, [key]);
    const [saved] = await Promise.race([
      once(client, "message"),
      once(client, "exit").then(() => {
        throw Error("Client exited early");
      }),
    ]);
    client.kill("SIGKILL");
    await once(client, "exit");
    console.log("Client killed after one PUT");
    await stop();
    stop = await start();
    const result = await upload({ ...config, saved, save: () => {} });
    assert.equal(result.sent, 2 * data[0].length);
    const content = await fetch(
      origin + "/files/" + result.fileId + "/content",
      { headers: { Authorization: "Bearer " + token } },
    );
    assert.equal(hash(await content.text()), config.manifest.sha256);
    console.log(
      "Restart recovery passed. Sent",
      result.sent,
      "of",
      config.manifest.size,
      "bytes",
    );
  } finally {
    await stop();
  }
}

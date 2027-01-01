import { start, origin, token } from "./server.mjs";
import assert from "node:assert/strict";
const stop = await start();
try {
  const response = await fetch(origin + "/me", {
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(response.status, 200);
  console.log("Authenticated:", await response.json());
} finally {
  await stop();
}

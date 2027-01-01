import { env } from "cloudflare:workers";
import { beforeAll, it, expect } from "vitest";
import schema from "../db/directory.sql?raw";
import worker from "../src";
import { issue } from "../shared/token";
beforeAll(async () => {
  await env.DIRECTORY.exec(
    schema.replaceAll("\n", " ").replaceAll(";", ";\n").trim(),
  );
});
function call(token: string, method = "GET") {
  return worker.fetch(
    new Request("http://localhost/me", {
      method,
      headers: { Authorization: "Bearer " + token },
    }),
    { ...env, TOKEN_SECRET: "test-only" },
  );
}
it("trusts only a signed, current identity", async () => {
  const token = await issue("test-only", "alex", "studio");
  expect(await (await call(token)).json()).toEqual({
    workspace: "studio",
    user: "alex",
    role: "editor",
  });
  for (const invalid of [
    "",
    token.split(".").slice(0, 2).join(".") + ".invalid",
    await issue("different-key", "alex", "studio"),
    await issue("test-only", "alex", "studio", 1),
  ])
    expect((await call(invalid)).status).toBe(401);
});
it("blocks nonmembers and viewer writes", async () => {
  expect((await call(await issue("test-only", "alex", "private"))).status).toBe(
    403,
  );
  expect(
    (await call(await issue("test-only", "sam", "studio"), "POST")).status,
  ).toBe(403);
});

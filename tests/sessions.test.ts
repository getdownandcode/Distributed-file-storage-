import { env } from "cloudflare:workers";
import { it, expect, beforeAll } from "vitest";
import directory from "../db/directory.sql?raw";
import auth from "../db/auth.sql?raw";
import worker from "../src";
import { issue, signLink } from "../shared/token";
const secret = "session-test-only";
const site = "https://lab.example";
beforeAll(async () => {
  await env.DIRECTORY.exec(
    (directory + auth).replaceAll("\n", " ").replaceAll(";", ";\n").trim(),
  );
});
function call(
  path: string,
  body?: unknown,
  cookie = "",
  origin = site,
  token = "",
) {
  const json = JSON.stringify(body);
  return worker.fetch(
    new Request(site + path, {
      method: json ? "POST" : "GET",
      body: json,
      headers: {
        Origin: origin,
        Cookie: cookie,
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(json
          ? {
              "Content-Type": "application/json",
              "Content-Length": String(json.length),
            }
          : {}),
      },
    }),
    { ...env, TOKEN_SECRET: secret },
  );
}
const sessionCookie = (res: Response) =>
  res.headers.get("Set-Cookie")!.split(";")[0];
it("redeems a link once, keeps the cookie HttpOnly and invalidates it on logout", async () => {
  const token = await signLink(secret);
  const responses = await Promise.all([
    call("/auth/exchange", { token }),
    call("/auth/exchange", { token }),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
  const response = responses.find((r) => r.ok)!;
  for (const flag of [
    "Secure",
    "HttpOnly",
    "SameSite=Strict",
    "__Host-lab-session=",
  ])
    expect(response.headers.get("Set-Cookie")).toContain(flag);
  const cookie = sessionCookie(response);
  expect(await (await call("/me", undefined, cookie)).json()).toEqual({
    user: "alex",
    workspace: "studio",
    role: "editor",
  });
  expect((await call("/auth/register/options", {}, cookie)).status).toBe(401);
  expect((await call("/auth/reset", {}, cookie)).status).toBe(401);
  expect((await call("/auth/logout", {}, cookie)).ok).toBe(true);
  expect((await call("/me", undefined, cookie)).status).toBe(401);
});
it("separates link and API audiences and rejects cross-origin exchanges", async () => {
  const token = await signLink(secret, true);
  expect((await call("/me", undefined, "", site, token)).status).toBe(401);
  expect(
    (await call("/auth/exchange", { token }, "", "https://other.example"))
      .status,
  ).toBe(403);
  expect(
    (
      await call("/auth/exchange", {
        token: await issue(secret, "alex", "studio"),
      })
    ).status,
  ).toBe(401);
  const cookie = sessionCookie(await call("/auth/exchange", { token }));
  expect((await call("/auth/register/options", {}, cookie)).status).toBe(200);
  expect((await call("/auth/reset", {}, cookie)).ok).toBe(true);
  expect((await call("/me", undefined, cookie)).status).toBe(401);
});
it("enforces viewer permissions and expiration on every request", async () => {
  const token = await signLink(secret, false, "sam");
  const cookie = sessionCookie(await call("/auth/exchange", { token }));
  expect((await call("/files", undefined, cookie)).ok).toBe(true);
  expect((await call("/uploads", {}, cookie)).status).toBe(403);
  await env.DIRECTORY.exec(
    "UPDATE browser_sessions SET expires_at=0 WHERE user_id='sam'",
  );
  expect((await call("/me", undefined, cookie)).status).toBe(401);
});
it("requires a same-origin browser session and an upgrade for live events", async () => {
  const cookie = sessionCookie(
    await call("/auth/exchange", { token: await signLink(secret) }),
  );
  expect((await call("/events", undefined, cookie)).status).toBe(426);
  for (const [origin, value, status] of [
    [site, "", 401],
    ["https://other.example", cookie, 403],
    ["", cookie, 403],
  ] as const) {
    const res = await worker.fetch(
      new Request(site + "/events", {
        headers: { Origin: origin, Cookie: value, Upgrade: "websocket" },
      }),
      { ...env, TOKEN_SECRET: secret },
    );
    expect(res.status).toBe(status);
  }
});

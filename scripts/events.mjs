import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { signLink } from "../shared/token.ts";
import { start } from "./server.mjs";
import assert from "node:assert/strict";

const hosted = process.argv.includes("--hosted");
const base = hosted
  ? "https://distributed-file-lab.amarkerpala59.workers.dev"
  : "http://localhost:8819";
const secret = hosted
  ? JSON.parse(readFileSync(".local/hosted-secret.json")).TOKEN_SECRET
  : readFileSync(".dev.vars", "utf8").trim().split("=")[1];
const name = "events-" + crypto.randomUUID() + ".txt";
const file = (version) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(name + version),
});
const stop = hosted ? undefined : await start();
const browser = await chromium.launch({ channel: "chrome" });
let editor;
async function login(user, block = false) {
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  if (block)
    await page.addInitScript(() => {
      const original = window.WebSocket;
      window.WebSocket = class {
        constructor() {
          throw Error("Simulated blocked socket");
        }
      };
      window.restoreSocket = () => {
        window.WebSocket = original;
        window.dispatchEvent(new Event("online"));
      };
    });
  const token = await signLink(secret, false, user);
  await page.goto(base + "/#" + encodeURIComponent(token)).catch(() => {
    throw Error("Could not open lab");
  });
  await page
    .locator("#connection")
    .filter({ hasText: block ? /HTTP/ : /^Live$/ })
    .waitFor();
  return page;
}
const row = (page) => page.locator("#files .row").filter({ hasText: name });
async function remove() {
  const files = await editor.evaluate(async () =>
    (await fetch("/files")).json(),
  );
  const test = files.find((f) => f.name === name);
  if (test)
    assert.equal(
      await editor.evaluate(
        async (id) =>
          (await fetch("/files/" + id, { method: "DELETE" })).status,
        test.id,
      ),
      204,
    );
}
try {
  editor = await login("alex");
  const viewer = await login("sam");
  const fallback = await login("sam", true);
  await viewer.getByRole("button", { name: "Metrics" }).click();
  await fallback.locator("#files .row").first().waitFor();
  await editor.locator("input").setInputFiles(file(1));
  await row(viewer)
    .getByText("v1")
    .waitFor({ state: "attached", timeout: 7000 });
  await viewer.waitForFunction(
    (n) =>
      [...document.querySelectorAll("#jobs .row")].filter(
        (r) => r.textContent.includes(n) && r.dataset.status === "Complete",
      ).length === 3,
    name,
    { timeout: 45000 },
  );
  console.log("PASS upload and all three background jobs");
  await row(fallback).getByText("v1").waitFor();
  await fallback.evaluate(() => window.restoreSocket());
  await fallback.locator("#connection").filter({ hasText: "Live" }).waitFor();
  console.log("PASS HTTP fallback and reconnect");
  await viewer.getByText("Files", { exact: true }).first().click();
  const picker = editor.waitForEvent("filechooser");
  await row(editor).getByText("New version").click();
  await (await picker).setFiles(file(2));
  await row(viewer).getByText("v2").waitFor({ timeout: 7000 });
  await row(fallback).getByText("v2").waitFor({ timeout: 7000 });
  await remove();
  await row(viewer).waitFor({ state: "detached", timeout: 7000 });
  await row(fallback).waitFor({ state: "detached", timeout: 7000 });
  console.log("PASS version update and deletion in both viewers");
} finally {
  try {
    if (editor) await remove();
  } finally {
    await browser.close();
    await stop?.();
  }
}

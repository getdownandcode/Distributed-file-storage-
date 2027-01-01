import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { origin, start, token } from "./server.mjs";
const stop = await start();
try {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") console.error(msg.text());
    });
    const login = origin + "/#" + encodeURIComponent(token);
    await page.goto(login);
    await page.locator("#choose:enabled").waitFor({ timeout: 8000 });
    await page.locator("input").setInputFiles("data/movie.mp4");
    await page.waitForFunction(
      () =>
        document.querySelector("output").textContent.startsWith("Saved") ||
        /error|reject|interrupt/i.test(
          document.querySelector("output").textContent,
        ),
      null,
      { timeout: 120000 },
    );
    const message = await page.locator("output").innerText();
    console.log(message);
    assert.match(message, /^Saved/);
    const viewer = await browser.newPage();
    await viewer.goto(login);
    await viewer
      .locator(".row")
      .filter({ hasText: "movie.mp4" })
      .first()
      .getByText("Play")
      .click();
    await viewer.waitForFunction(
      () => document.querySelector("video").readyState >= 2,
    );
    await viewer.locator("video").evaluate((video) => {
      video.pause();
      video.currentTime = 480;
    });
    await viewer.waitForFunction(() => {
      const v = document.querySelector("video");
      return !v.seeking && v.readyState >= 2 && v.currentTime === 480;
    });
    console.log("Second browser context decoded a frame at 480 seconds");
    await viewer.getByRole("button", { name: "Metrics" }).click();
    await viewer.waitForFunction(() =>
      document.querySelector("#metrics").textContent.includes("Queue lag"),
    );
    await viewer.getByRole("button", { name: "Refresh", exact: true }).click();
    await viewer.screenshot({ path: ".local/player.png", fullPage: true });
  } finally {
    await browser.close();
  }
} finally {
  await stop();
}

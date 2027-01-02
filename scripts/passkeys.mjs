// An isolated Chromium authenticator exercises WebAuthn without using real keys.
import { chromium } from "playwright-core";
import { start, browserLink } from "./server.mjs";
import assert from "node:assert/strict";

const stop = await start();
try {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    const click = (selector) => page.locator(selector).click();
    const ready = () => page.locator("#choose:enabled").waitFor();
    await page.goto("http://localhost:8819");
    await page.locator("#signin").waitFor();
    await page.screenshot({ path: ".local/login.png" });
    await page.goto(await browserLink(true));
    await page.reload();
    await ready();
    await click("#security summary");
    await click("#register");
    await page.getByText(/Passkey saved/).waitFor();
    assert.equal(
      await page.evaluate(() => document.cookie.includes("lab-session")),
      false,
    );
    console.log("PASS registration and HttpOnly session");
    await click("#logout");
    await click("#signin");
    await ready();
    assert.equal(await page.locator("#security").isVisible(), false);
    console.log("PASS passkey sign-in after logout");
    const owner = await browser.newPage();
    await owner.goto(await browserLink(true));
    await owner.click("#security summary");
    owner.once("dialog", (d) => d.accept());
    await owner.click("#reset");
    await owner.locator("#signin").waitFor();
    await page.reload();
    await page.locator("#signin").waitFor();
    await click("#signin");
    await page.getByText(/Could not finish/).waitFor();
    console.log("PASS revoked all sessions and rejected removed passkey");
  } finally {
    await browser.close();
  }
} finally {
  await stop();
}

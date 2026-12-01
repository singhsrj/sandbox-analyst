// Real-browser check of the data sources panel while signed out (no model, no Clerk account).
//   node e2e/mock-api.mjs 8010   and   NEXT_PUBLIC_API_BASE_URL=http://localhost:8010 npx next dev -p 3100
//   node e2e/sources.mjs          (WEB_URL defaults to http://localhost:3100)
// Checks: opens beside the chat in the profile's slot, swaps with the data profile, asks to sign in,
// light and dark themes, phone width opens it full screen with no horizontal scroll, the cross
// closes it. The signed-in screens (form, checks, recycle bin, picker) are covered by
// src/components/app/__tests__/data-sources.test.tsx, since a headless browser cannot sign in to Clerk.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const WEB_URL = process.env.WEB_URL ?? "http://localhost:3100";
const SHOTS = path.join(import.meta.dirname, "screenshots");
mkdirSync(SHOTS, { recursive: true });

const problems = [];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text().slice(0, 200)}`));
page.on("pageerror", (e) => problems.push(`pageerror: ${String(e).slice(0, 200)}`));
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

try {
  await page.goto(`${WEB_URL}/app`);
  await page.getByRole("heading", { name: /ask a question about the shop/i }).waitFor({ timeout: 60_000 });

  const sources = page.getByRole("region", { name: /data sources/i });
  const profile = page.getByRole("region", { name: /data profile/i });
  await page.getByRole("button", { name: /data sources/i }).click();
  await sources.getByText(/to connect your own database/i).waitFor({ timeout: 15_000 });
  if ((await page.locator('[data-slot="resizable-handle"]').count()) !== 2)
    problems.push("the panel did not open in the resizable slot beside the chat");
  await shot("s01-sources-light");

  // the profile and the sources share one slot: opening one replaces the other
  await page.getByRole("button", { name: /data profile/i }).click();
  await profile.getByText(/written by/i).waitFor({ timeout: 15_000 });
  if (await sources.count()) problems.push("data sources stayed open next to the profile");
  await page.getByRole("button", { name: /data sources/i }).click();
  await sources.waitFor();

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForTimeout(300);
  await shot("s02-sources-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await sources.getByRole("button", { name: /close data sources/i }).click();
  if (await sources.count()) problems.push("the cross did not close the panel");

  // phone: full screen, no horizontal scroll
  await page.setViewportSize({ width: 360, height: 780 });
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /open menu/i }).click();
  await page.getByRole("button", { name: /data sources/i }).click();
  await sources.getByText(/to connect your own database/i).waitFor({ timeout: 15_000 });
  await shot("s03-mobile");
  const o = await overflow();
  if (o > 1) problems.push(`phone layout overflows by ${o}px`);
  await sources.getByRole("button", { name: /close data sources/i }).click();
  await page.getByRole("heading", { name: /ask a question about the shop/i }).waitFor();
} catch (error) {
  await shot("sz-failure").catch(() => {});
  problems.push(`FAILED: ${String(error).slice(0, 400)}`);
} finally {
  await browser.close();
}

console.log(problems.length ? `PROBLEMS:\n- ${problems.join("\n- ")}` : "OK: data sources panel works in a real browser");
process.exit(problems.length ? 1 : 0);

/**
 * Captures the docs walkthrough screenshots from the public, sample-data pages
 * (/demo/first-deploy and /demo/sandbox). Nothing signs in; every image shows sample data.
 *
 *   BASE_URL=http://localhost:3000 node scripts/capture-docs-walkthrough.mjs
 *
 * Playwright is not a project dependency; point PLAYWRIGHT_MODULE at an installed copy
 * (for example "$(npm root -g)/playwright/index.mjs") if it is not resolvable from here.
 *
 * Writes public/docs/walkthrough/*.webp (1600 px wide). Re-run after a visual change to
 * the walkthrough so the docs keep matching the product.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = join(process.cwd(), "public/docs/walkthrough");
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1500 }, deviceScaleFactor: 2, reducedMotion: "reduce" });

async function open(path) {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.evaluate(() => window.sessionStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  const essential = page.getByRole("button", { name: "Essential only" });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

async function save(locator, name) {
  await page.waitForTimeout(300);
  // Keep fixed site chrome (the top bar, the dev-tools badge) out of element shots that scroll.
  await page.evaluate(() => { for (const el of document.querySelectorAll("body *")) if (getComputedStyle(el).position === "fixed") el.style.visibility = "hidden"; document.querySelector("nextjs-portal")?.remove(); });
  const png = await locator.screenshot({ animations: "disabled" });
  await sharp(png).resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 86 }).toFile(join(OUT, `${name}.webp`));
  console.log("wrote", name);
}

const button = (name) => page.getByRole("button", { name });

// Sample first deploy, approved release: six steps.
await open("/demo/first-deploy");
const guide = page.locator("main > div.mt-10");
const step = (n, total = 6) => page.getByText(new RegExp(`Step ${n} of ${total}$`));
await step(1).waitFor();
await save(guide, "first-deploy-1-staging");
await button(/Deploy v2\.4\.0 to staging/).click();
await step(2).waitFor({ timeout: 30_000 });
await save(guide, "first-deploy-2-request");
await button(/Request production/).click();
await step(3).waitFor();
await save(guide, "first-deploy-3-self-approval");
await button(/Approve my own request/).click();
await step(4).waitFor();
await save(guide, "first-deploy-4-refused");
await button(/Approve as Priya/).click();
await step(6).waitFor({ timeout: 30_000 });
await button(/Verify the chain/).click();
await page.getByText(/Verified: all/).waitFor();
await save(guide, "first-deploy-6-receipt");
await button(/Tamper with the record/).click();
await button(/Verify the chain/).click();
await page.getByText(/Caught: the chain does not verify/).waitFor();
await save(page.locator("section[aria-labelledby='sample-receipt-title']"), "first-deploy-7-tampered");

// Bad release, caught: the production health check fails and the previous version comes back.
await button(/^Next scenario: Bad release/).click();
await step(1).waitFor();
const next = () => page.keyboard.press("n");
await next(); await step(2).waitFor({ timeout: 30_000 });
await next(); await step(3).waitFor();
await next(); await step(4).waitFor();
await next(); await page.getByText("Caught and rolled back").waitFor({ timeout: 30_000 });
await save(guide, "first-deploy-bad-release");

// Change freeze: production refused while frozen.
await button(/^Next scenario: Change freeze/).click();
await step(1, 7).waitFor();
await next(); await step(2, 7).waitFor();
await next(); await step(3, 7).waitFor({ timeout: 30_000 });
await next(); await step(4, 7).waitFor();
await save(guide, "first-deploy-freeze-refused");

// Sandbox: automatic rollback after a failed health check.
await open("/demo/sandbox");
const sandbox = page.locator("main > div.mt-10");
await sandbox.waitFor();
await page.getByLabel("Make the next health check fail").check();
await page.locator("#v-payments-api").selectOption("v2.4.0");
await button("Deploy to staging").first().click();
await page.getByText(/Rolled back automatically/).first().waitFor({ timeout: 30_000 });
await save(sandbox, "sandbox-auto-rollback");

await browser.close();

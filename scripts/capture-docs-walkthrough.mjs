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
  const png = await locator.screenshot({ animations: "disabled" });
  await sharp(png).resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 86 }).toFile(join(OUT, `${name}.webp`));
  console.log("wrote", name);
}

const button = (name) => page.getByRole("button", { name });

// Sample first deploy: six steps.
await open("/demo/first-deploy");
const guide = page.locator("main > div.mt-10");
await page.getByText("Step 1 of 6").waitFor();
await save(guide, "first-deploy-1-staging");
await button(/Deploy v2\.4\.0 to staging/).click();
await page.getByText("Step 2 of 6").waitFor({ timeout: 30_000 });
await save(guide, "first-deploy-2-request");
await button(/Request production/).click();
await page.getByText("Step 3 of 6").waitFor();
await save(guide, "first-deploy-3-self-approval");
await button(/Approve my own request/).click();
await page.getByText("Step 4 of 6").waitFor();
await save(guide, "first-deploy-4-refused");
await button(/Approve as Priya/).click();
await page.getByText("Step 6 of 6").waitFor({ timeout: 30_000 });
await button(/Verify the chain/).click();
await page.getByText(/Verified: all/).waitFor();
await save(guide, "first-deploy-6-receipt");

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

// Renders public/og/v19-share.jpg, the 1200x630 image shown when a link to the
// site is shared. Run: node scripts/generate-share-image.mjs (needs Playwright).
import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pub = (p) => pathToFileURL(fileURLToPath(new URL("../public/" + p, import.meta.url))).href;
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:"Inter V";src:url("${pub("fonts/e4af272ccee01ff0-s.p.woff2")}") format("woff2");font-weight:100 900}
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#0a0908;font-family:"Inter V",Inter,system-ui,sans-serif;position:relative;overflow:hidden}
.art{position:absolute;inset:0;background:url("${pub("images/marketing/axiom-painted-basin-v1.webp")}") center 30%/cover}
.panel{position:absolute;left:36px;top:36px;bottom:36px;width:760px;border-radius:20px;background:linear-gradient(180deg,#1a1917,#0f0e0d);border:1px solid rgba(255,255,255,.12);box-shadow:0 30px 80px rgba(0,0,0,.55);padding:56px 60px;display:flex;flex-direction:column}
.mark{height:44px;width:auto;align-self:flex-start}
h1{margin-top:auto;font-size:68px;line-height:1.02;letter-spacing:-.04em;font-weight:500;color:#f6f4ef}
h1 span{color:#8f8b83}
p{margin-top:22px;font-size:25px;line-height:1.35;color:#b9b5ac;letter-spacing:-.01em}
.foot{margin-top:34px;display:flex;justify-content:space-between;font-size:20px;color:#8f8b83}
.foot b{font-weight:500;color:#e8e5de}
</style><div class="art"></div><div class="panel"><img class="mark" src="${pub("brand/v19-mark.svg")}">
<h1>See the changes<br><span>nobody approved.</span></h1>
<p>Change safety for regulated teams, with evidence your auditor can check.</p>
<div class="foot"><b>visionxixlabs.com</b><span>Free to start</span></div></div>`;

const file = join(mkdtempSync(join(tmpdir(), "v19-share-")), "share.html");
writeFileSync(file, html);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(file).href);
await page.waitForTimeout(800);
await page.screenshot({ path: fileURLToPath(new URL("../public/og/v19-share.jpg", import.meta.url)), type: "jpeg", quality: 86 });
await browser.close();

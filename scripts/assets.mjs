// Renders the extension icons (public/icon/*.png) and Chrome Web Store
// assets (store/*.png) with headless Chromium. `npm run assets`
// Screenshots need a build first (npm run build) — they show the real UI
// running against a fixture with the mock model.
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFixtures } from "../test/fixtures/serve.mjs";
import { startMockLLM } from "../test/fixtures/mock-llm.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = fs.readFileSync(path.join(ROOT, "scripts/icon.svg"), "utf8");
const svgUrl = "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");

const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 96, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="${svgUrl}" width="${size}" height="${size}"></body></html>`);
  await page.screenshot({ path: path.join(ROOT, `public/icon/${size}.png`), omitBackground: true });
}
fs.copyFileSync(path.join(ROOT, "public/icon/128.png"), path.join(ROOT, "store/icon-128.png"));

// Small promo tile 440x280 and marquee 1400x560
const promo = (w, h, big) => `<html><body style="margin:0;width:${w}px;height:${h}px;display:flex;align-items:center;gap:${big ? 48 : 20}px;padding:0 ${big ? 90 : 28}px;box-sizing:border-box;font-family:system-ui;background:linear-gradient(135deg,#1f1e1c,#3a2a22);color:#faf9f5">
  <img src="${svgUrl}" width="${big ? 220 : 110}"><div><div style="font-size:${big ? 72 : 38}px;font-weight:800">FastAgent</div>
  <div style="font-size:${big ? 30 : 16}px;color:#ecd9cf;margin-top:6px">Fast AI browser agent · your own model</div>
  <div style="font-size:${big ? 24 : 13}px;color:#e3a589;margin-top:${big ? 20 : 10}px">Forms & quizzes in 1 model call per page · 9router, OpenAI, Claude, Gemini…</div></div></body></html>`;
for (const [w, h, name] of [[440, 280, "promo-small-440x280.png"], [1400, 560, "promo-marquee-1400x560.png"]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(promo(w, h, w > 1000));
  await page.screenshot({ path: path.join(ROOT, "store", name) });
}
await browser.close();

// Screenshot 1280x800: a fixture quiz + the real side panel after a run.
const EXT = path.join(ROOT, ".output/chrome-mv3");
if (fs.existsSync(path.join(EXT, "manifest.json"))) {
  const fx = startFixtures();
  const mock = startMockLLM();
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "fa-assets-")), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const id = new URL(sw.url()).host;
  const ui = await ctx.newPage();
  await ui.setViewportSize({ width: 400, height: 800 });
  await ui.goto(`chrome-extension://${id}/sidepanel.html`);
  await ui.evaluate(() =>
    chrome.storage.local.set({
      fa_settings: {
        providers: [{ id: "p", name: "9router", preset: "custom", protocol: "openai", baseUrl: "http://localhost:5199/v1", apiKey: "" }],
        models: [{ id: "m1", label: "9Router Turbo", providerId: "p", model: "9Router_Turbo" }, { id: "m2", label: "9Router Normal", providerId: "p", model: "9Router_Normal" }],
        activeModelId: "m1",
        theme: "dark",
        language: "vi",
      },
    }),
  );
  const site = await ctx.newPage();
  await site.setViewportSize({ width: 880, height: 800 });
  await site.goto("http://localhost:5173/forms-aria.html");
  const tabId = await ui.evaluate(async () => (await chrome.tabs.query({ url: "http://localhost:5173/*" }))[0].id);
  await ui.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
  await ui.fill("textarea", "Làm bài khảo sát này giúp tôi. Tên tôi là Nguyen Van A.");
  await ui.click("button.primary");
  await ui.waitForSelector(".confirm button.primary", { timeout: 30000 });
  await site.evaluate(() => window.scrollTo(0, 260));
  const a = await site.screenshot();
  const b = await ui.screenshot();
  const comp = await ctx.newPage();
  await comp.setViewportSize({ width: 1280, height: 800 });
  await comp.setContent(`<body style="margin:0;display:flex"><img src="data:image/png;base64,${a.toString("base64")}" width="880"><img style="border-left:1px solid #333" src="data:image/png;base64,${b.toString("base64")}" width="400"></body>`);
  await comp.screenshot({ path: path.join(ROOT, "store/screenshot-1280x800.png") });
  await ui.click(".confirm button:not(.primary)");
  await ctx.close();
  fx.close();
  mock.close();
}
console.log("icons → public/icon/, store assets → store/");

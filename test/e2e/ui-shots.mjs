// Screenshots of the side panel views (chat, history, settings) in dark and light, for UI review.
// Usage: npm run build && node test/e2e/ui-shots.mjs [outDir]
import { chromium } from "playwright";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { startFixtures } from "../fixtures/serve.mjs";
import { startMockLLM } from "../fixtures/mock-llm.mjs";
import { makeFiles } from "../fixtures/files.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EXT = path.join(ROOT, ".output/chrome-mv3");
const OUT = path.resolve(process.argv[2] || path.join(ROOT, "test-results-ui"));
fs.mkdirSync(OUT, { recursive: true });
const fixtures = startFixtures();
const mock = startMockLLM();
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "fa-ui-")), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const id = new URL(sw.url()).host;
const site = await ctx.newPage();
await site.goto("http://localhost:5173/forms-aria.html");
const ui = await ctx.newPage();
await ui.setViewportSize({ width: 400, height: 720 });
await ui.goto(`chrome-extension://${id}/sidepanel.html`);
const tabId = await ui.evaluate(async () => (await chrome.tabs.query({ url: "http://localhost:5173/*" }))[0].id);
// Fresh install: nothing configured yet.
await ui.waitForSelector("textarea");
await ui.screenshot({ path: path.join(OUT, "fresh-1-chat.png") });
await ui.click("[data-nav=settings]");
await ui.waitForSelector(".set");
await ui.screenshot({ path: path.join(OUT, "fresh-2-settings.png") });
await ui.evaluate(() =>
  chrome.storage.local.set({
    fa_settings: {
      providers: [
        { id: "p", name: "9router", preset: "custom", protocol: "openai", baseUrl: "http://localhost:5199/v1", apiKey: "" },
        // Local stand-ins (no real network): p2 refuses the key (401).
        { id: "p2", name: "Anthropic", preset: "anthropic", protocol: "anthropic", baseUrl: "http://localhost:5199/denied/v1", apiKey: "sk-ant-x" },
        { id: "p3", name: "OpenRouter", preset: "openrouter", protocol: "openai", baseUrl: "http://localhost:5199/v1", apiKey: "" },
      ],
      models: [
        { id: "m1", label: "9Router Turbo", providerId: "p", model: "mock" },
        { id: "m2", label: "Claude Sonnet", providerId: "p2", model: "claude-sonnet-5-5" },
        { id: "m3", label: "Gemini Flash", providerId: "p3", model: "mock-bad" },
      ],
      activeModelId: "m1",
      language: "vi",
    },
  }),
);
for (const theme of ["dark", "light"]) {
  await ui.evaluate(async (t) => { const s = (await chrome.storage.local.get("fa_settings")).fa_settings; await chrome.storage.local.set({ fa_settings: { ...s, theme: t } }); }, theme);
  await ui.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
  await ui.waitForSelector("textarea");
  await ui.screenshot({ path: path.join(OUT, `${theme}-1-empty.png`) });
  if (theme === "dark") {
    await ui.click("[data-dd=mode]");
    await ui.waitForTimeout(250);
    await ui.screenshot({ path: path.join(OUT, `${theme}-1b-mode-menu.png`) });
    await ui.click(".dd-menu [data-value=agent]");
    await ui.click("[data-dd=model]");
    await ui.waitForTimeout(250);
    await ui.screenshot({ path: path.join(OUT, `${theme}-1c-model-menu.png`) });
    await ui.keyboard.press("Escape");
    await ui.click("textarea");
    await ui.fill("textarea", "Làm bài khảo sát này rồi nộp. Tên tôi là Nguyen Van A.");
    await ui.click("button.primary");
    // Extension pages forbid eval, so poll from Node instead of waitForFunction.
    for (const end = Date.now() + 30000; Date.now() < end && !(await ui.evaluate(() => document.documentElement.dataset.metrics)); ) await ui.waitForTimeout(150);
  } else {
    await ui.click("[data-nav=history]");
    await ui.click(".hrow");
  }
  await ui.waitForTimeout(300);
  await ui.screenshot({ path: path.join(OUT, `${theme}-2-chat.png`) });
  await ui.click("[data-nav=history]");
  await ui.waitForSelector(".hrow");
  await ui.screenshot({ path: path.join(OUT, `${theme}-3-history.png`) });
  await ui.click("[data-nav=settings]");
  await ui.waitForSelector(".set");
  await ui.screenshot({ path: path.join(OUT, `${theme}-4-settings.png`) });
  for (const sum of await ui.$$("details:not([open]) > summary")) {
    if (/Providers|Models/.test(await sum.textContent())) await sum.click();
  }
  const MODELS = "details:has(> summary:has-text('Models'))";
  await ui.click(`${MODELS} .li >> nth=0`);
  await ui.fill(`${MODELS} .edit input >> nth=0`, theme === "dark" ? "9Router Turbo ⚡" : "9Router Turbo");
  await ui.waitForSelector(".saved.show", { timeout: 3000 });
  await ui.screenshot({ path: path.join(OUT, `${theme}-4b-autosaved.png`) });
  // While typing, the row keeps its old name; it updates when the field loses focus.
  await ui.click(".set .kv >> nth=0");
  await ui.waitForTimeout(150);
  await ui.screenshot({ path: path.join(OUT, `${theme}-4c-renamed.png`) });
  if (theme === "dark") {
    // Test every provider and model: short green / red badges.
    await ui.evaluate(() => document.querySelectorAll("[data-act=test]").forEach((b) => b.click()));
    for (const end = Date.now() + 15000; Date.now() < end; await ui.waitForTimeout(150)) {
      const st = await ui.evaluate(() => [...document.querySelectorAll("[data-status]")].map((e) => e.dataset.status));
      if (st.length >= 6 && !st.includes("busy")) break;
    }
    await ui.screenshot({ path: path.join(OUT, `${theme}-4d-test-badges.png`) });
  }
  await ui.click(`${MODELS} .edit .dd.field .dd-btn >> nth=1`);
  await ui.waitForTimeout(250);
  await ui.screenshot({ path: path.join(OUT, `${theme}-5-settings-model-open.png`) });
  await ui.keyboard.press("Escape");
  await ui.click(`${MODELS} .edit .dd.field .dd-btn >> nth=0`);
  await ui.waitForTimeout(250);
  await ui.screenshot({ path: path.join(OUT, `${theme}-5b-settings-model-provider.png`) });
  await ui.keyboard.press("Escape");
  // Model id suggestions (from the provider's /models), styled like the other menus.
  await ui.click(`${MODELS} [data-combo=model-id]`);
  await ui.waitForSelector(`${MODELS} .combo .dd-menu`, { timeout: 5000 });
  await ui.waitForTimeout(250);
  await ui.screenshot({ path: path.join(OUT, `${theme}-5d-model-id-combo.png`) });
  await ui.keyboard.press("Escape");
  await ui.click("[data-dd=add-provider]");
  await ui.waitForTimeout(250);
  await ui.screenshot({ path: path.join(OUT, `${theme}-5c-add-provider.png`) });
  await ui.keyboard.press("Escape");
  await ui.click(`${MODELS} .li >> nth=0`);
  for (const sum of await ui.$$("details > summary")) await sum.click();
  await ui.waitForTimeout(250);
  await ui.evaluate(() => document.querySelector(".set").scrollTo(0, 1e6));
  await ui.screenshot({ path: path.join(OUT, `${theme}-6-settings-advanced.png`) });
  await ui.click("[data-transfer=export]");
  await ui.fill(".set input[type=password]", "mat-khau-123");
  await ui.click("[data-transfer=create]");
  await ui.waitForSelector("textarea.code", { timeout: 15000 });
  await ui.evaluate(() => document.querySelector(".set").scrollTo(0, 1e6));
  await ui.screenshot({ path: path.join(OUT, `${theme}-9-transfer-export.png`) });
}
// The agent's options card (ask_user with options), open and answered, in both themes.
await site.goto("http://localhost:5173/choose-plan.html");
for (const theme of ["dark", "light"]) {
  await ui.evaluate(async (t) => { const s = (await chrome.storage.local.get("fa_settings")).fa_settings; await chrome.storage.local.set({ fa_settings: { ...s, theme: t } }); }, theme);
  await ui.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
  await ui.click("[data-dd=mode]");
  await ui.click(".dd-menu [data-value=agent]");
  await ui.fill("textarea", "Đăng ký giúp tôi một gói dịch vụ");
  await ui.click("button.primary");
  await ui.waitForSelector(".choice:not(.done)", { timeout: 20000 });
  await ui.click("[data-opt='Gói Pro']");
  await ui.waitForTimeout(150);
  await ui.screenshot({ path: path.join(OUT, `${theme}-7-choice.png`) });
  await ui.click("[data-choice-submit]");
  await ui.waitForSelector(".choice.done");
  await ui.waitForTimeout(800);
  await ui.screenshot({ path: path.join(OUT, `${theme}-8-choice-answered.png`) });
}
// Attachments: chips in the composer, the drop overlay, and the sent message, in both themes.
await site.goto("http://localhost:5173/dark.html");
const F = makeFiles();
const PNG = path.join(F.dir, "anh-chup.png");
await site.bringToFront();
await site.screenshot({ path: PNG });
await site.goto("http://localhost:5173/hello.html");
await ui.bringToFront();
for (const theme of ["dark", "light"]) {
  await ui.evaluate(async (t) => { const s = (await chrome.storage.local.get("fa_settings")).fa_settings; await chrome.storage.local.set({ fa_settings: { ...s, theme: t } }); }, theme);
  await ui.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
  await ui.waitForSelector("textarea");
  await ui.click("[data-dd=mode]");
  await ui.click(".dd-menu [data-value=agent]");
  await ui.setInputFiles("[data-attach-input]", [PNG, F.pdf, F.docx, F.xlsx, F.bin]);
  await ui.fill("textarea", "Tóm tắt giúp tôi các file này");
  for (const end = Date.now() + 15000; Date.now() < end && (await ui.$(".composer .att.reading")); ) await ui.waitForTimeout(150);
  await ui.screenshot({ path: path.join(OUT, `${theme}-10-attach-composer.png`) });
  await ui.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], "x.txt"));
    document.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await ui.waitForTimeout(150);
  await ui.screenshot({ path: path.join(OUT, `${theme}-11-attach-drop.png`) });
  await ui.evaluate(() => document.dispatchEvent(new DragEvent("dragleave", { bubbles: true })));
  await ui.click(".composer .att.bad .x");
  await ui.evaluate(() => document.querySelector("button.primary.round").click());
  await ui.waitForSelector(".msg.assistant", { timeout: 15000 });
  await ui.waitForTimeout(300);
  await ui.screenshot({ path: path.join(OUT, `${theme}-12-attach-sent.png`) });
}

// A long message is cut with "Xem thêm", then expanded.
await ui.evaluate(async () => { const s = (await chrome.storage.local.get("fa_settings")).fa_settings; await chrome.storage.local.set({ fa_settings: { ...s, theme: "dark" } }); });
await ui.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
await ui.waitForSelector("textarea");
await ui.click("[data-dd=mode]");
await ui.click(".dd-menu [data-value=agent]");
await ui.fill("textarea", Array.from({ length: 18 }, (_, i) => `Dòng ${i + 1}: yêu cầu rất dài để thử nút xem thêm trong khung chat.`).join("\n"));
await ui.evaluate(() => document.querySelector("button.primary.round").click());
await ui.waitForSelector(".msg.user [data-more]", { timeout: 10000 });
await ui.waitForTimeout(800);
await ui.screenshot({ path: path.join(OUT, "dark-13-long-collapsed.png") });
await ui.click(".msg.user [data-more]");
await ui.waitForTimeout(200);
await ui.screenshot({ path: path.join(OUT, "dark-14-long-expanded.png") });

// Quiz mode: the how-to card, then the line after a solve and after a press with no question.
for (const theme of ["dark", "light"]) {
  await ui.evaluate(async (t) => { const s = (await chrome.storage.local.get("fa_settings")).fa_settings; await chrome.storage.local.set({ fa_settings: { ...s, theme: t, language: "vi", quizGuideSeen: false } }); }, theme);
  await site.goto("http://localhost:5173/forms-aria.html");
  await ui.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
  await ui.waitForSelector("textarea");
  await ui.click("[data-dd=mode]");
  await ui.click(".dd-menu [data-value=quiz]");
  await ui.waitForSelector("[data-quiz-guide]");
  await ui.screenshot({ path: path.join(OUT, `${theme}-15-quiz-guide.png`) });
  await ui.fill("textarea", "Tên tôi là Nguyen Van A");
  await ui.evaluate(() => document.querySelector("[data-solve=go]").click());
  await ui.waitForSelector("[data-quiz-line=ok]", { timeout: 20000 });
  await ui.screenshot({ path: path.join(OUT, `${theme}-16-quiz-solved.png`) });
  await ui.click("[data-quiz-guide] button.primary");
  await site.goto("http://localhost:5173/dark.html");
  await ui.evaluate(() => document.querySelector("[data-solve=go]").click());
  await ui.waitForSelector("[data-quiz-line=empty]", { timeout: 20000 });
  await ui.screenshot({ path: path.join(OUT, `${theme}-17-quiz-empty.png`) });
  // The note asks only to see the answers: they are listed, not filled in.
  await site.goto("http://localhost:5173/forms-aria.html");
  await ui.fill("textarea", "Đừng điền, chỉ cho tôi xem đáp án và giải thích ngắn");
  await ui.evaluate(() => document.querySelector("[data-solve=go]").click());
  await ui.waitForSelector("[data-quiz-line=ok]", { timeout: 20000 });
  await ui.screenshot({ path: path.join(OUT, `${theme}-18-quiz-show-only.png`) });
}
await ui.evaluate(async () => { const s = (await chrome.storage.local.get("fa_settings")).fa_settings; await chrome.storage.local.set({ fa_settings: { ...s, mode: "agent", quizGuideSeen: false } }); });

// English UI: same views with language "en".
await ui.evaluate(async () => { const s = (await chrome.storage.local.get("fa_settings")).fa_settings; await chrome.storage.local.set({ fa_settings: { ...s, theme: "dark", language: "en" } }); });
await site.goto("http://localhost:5173/forms-aria.html");
await ui.goto(`chrome-extension://${id}/sidepanel.html?tabId=${tabId}`);
await ui.waitForSelector("textarea");
await ui.screenshot({ path: path.join(OUT, "en-1-empty.png") });
await ui.click("[data-dd=mode]");
await ui.waitForTimeout(250);
await ui.screenshot({ path: path.join(OUT, "en-2-mode-menu.png") });
await ui.click(".dd-menu [data-value=quiz]");
await ui.waitForSelector("[data-quiz-guide]");
await ui.screenshot({ path: path.join(OUT, "en-2b-quiz.png") });
await ui.click("[data-dd=mode]");
await ui.click(".dd-menu [data-value=agent]");
await ui.click("[data-nav=history]");
await ui.waitForSelector(".hrow");
await ui.screenshot({ path: path.join(OUT, "en-3-history.png") });
await ui.click("[data-nav=settings]");
await ui.waitForSelector(".set");
await ui.screenshot({ path: path.join(OUT, "en-4-settings.png") });
for (const sum of await ui.$$("details > summary")) await sum.click();
await ui.click("details:has(> summary:has-text('Models')) .li >> nth=0");
await ui.waitForTimeout(250);
await ui.evaluate(() => document.querySelector(".set").scrollTo(0, 1e6));
await ui.screenshot({ path: path.join(OUT, "en-5-settings-open.png") });
// Switching the language in Settings takes effect at once.
await ui.evaluate(() => document.querySelector(".set").scrollTo(0, 0));
await ui.click("[data-setting=language] button:has-text('Tiếng Việt')");
await ui.waitForTimeout(700);
await ui.screenshot({ path: path.join(OUT, "en-6-switched-to-vi.png") });
await ctx.close();
fixtures.close();
mock.close();
console.log("screenshots →", OUT);

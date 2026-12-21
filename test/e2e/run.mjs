// End-to-end: loads the built extension in Chromium, drives the side panel
// against every fixture site, and checks the score each site computed.
//   npm run build && npm run test:e2e              (mock LLM, deterministic)
//   LLM=9router npm run test:e2e                   (real models through 9router)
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
const BASE = "http://localhost:5173";
const REAL = process.env.LLM === "9router";

// Quiz mode: the harness plays the user. It brings up each question (Next, Check, Continue… on the
// site), presses "Giải câu này", and the extension only answers what is on screen.
//   flow: "solve" | { wait: ms } | { reload: true } | { scroll: "bottom" } | { expect: quiz line kind } | { click: selector, shadow?: selector inside its shadow root } | { text: button label }
//   calls: model calls in all (one per screen; an empty screen is asked again only if it changed)
const solveEach = (n, ...between) => Array.from({ length: n }, () => ["solve", ...between]).flat();
const CASES = [
  // A long form: Quiz reads what is on screen (and a little around it), so the user scrolls on and solves again.
  { site: "forms-aria.html", task: "Tên tôi là Nguyen Van A.", mode: "quiz", flow: ["solve", { scroll: "bottom" }, { wait: 300 }, "solve"], calls: 2, min: 6 },
  { site: "native-paged.html", task: "", mode: "quiz", flow: ["solve", { click: "#next" }, { wait: 300 }, "solve"], calls: 2, min: 6 },
  // Single choices move on by themselves; the multi-choice and the text question need OK.
  {
    site: "one-per-page.html",
    task: "My name is Nguyen Van A.",
    mode: "quiz",
    flow: ["solve", { wait: 800 }, "solve", { wait: 800 }, "solve", { wait: 800 }, "solve", { click: ".okbtn" }, { wait: 800 }, "solve", { wait: 800 }, "solve"],
    calls: 6,
    min: 6,
  },
  { site: "tiles-timer.html", task: "", mode: "quiz", flow: solveEach(4, { wait: 1000 }), calls: 4, min: 6 },
  // Solve pressed in the lobby: one read, the model says "none" → "no question yet"; then the game starts.
  {
    site: "live-paced.html?lobby=2500&wait=1500",
    name: "live-paced (lobby)",
    task: "",
    mode: "quiz",
    flow: [{ reload: true }, "solve", { expect: "empty" }, { wait: 2400 }, ...solveEach(3, { wait: 1800 })],
    calls: 4,
    min: 6,
  },
  // The note is a request: "don't fill, just show me (and explain)" → answers shown, nothing filled.
  {
    site: "forms-aria.html",
    name: "forms-aria (chỉ xem)",
    task: "Đừng điền, chỉ cho tôi xem đáp án và giải thích ngắn",
    mode: "quiz",
    flow: ["solve", { expect: "ok" }],
    calls: 1,
    check: (r, lines) => r?.score === 0 && /Hà Nội/.test(lines.join()) && /Giải thích/.test(lines.join()),
  },
  // An unusual layout: one model call on the screen finds and picks the answer (and never the
  // site's "Tiếp tục" button).
  { site: "odd-layout.html", task: "", mode: "quiz", flow: ["solve", { expect: "ok" }], calls: 1, check: (r) => r?.picked === "5" && !r.next },
  // Options accept only real clicks: filled with CDP after the first check.
  { site: "check-continue.html", task: "", mode: "quiz", flow: solveEach(4, { click: "#check" }, { text: "Continue" }, { wait: 200 }), calls: 4, min: 6 },
  {
    site: "iframe-shadow.html",
    frame: "shadow-activity",
    task: "Tên: Nguyen Van A",
    mode: "quiz",
    flow: ["solve", { click: "quiz-activity", shadow: "#nx" }, { wait: 300 }, "solve", { click: "quiz-activity", shadow: "#nx" }, { wait: 300 }, "solve"],
    calls: 3,
    min: 6,
  },
  { site: "choose-plan.html", task: "Đăng ký giúp tôi một gói dịch vụ", mode: "agent", choose: { pick: "Gói Pro" }, check: (r) => r?.plan === "Gói Pro" },
  { site: "choose-plan.html", name: "choose-plan (Khác)", task: "Đăng ký giúp tôi một gói dịch vụ", mode: "agent", choose: { other: "lấy gói team" }, check: (r) => r?.plan === "Gói Team" },
  // Attachments: picked (txt, pdf, docx, xlsx, png, and an unsupported .bin) plus one dropped onto the panel.
  {
    site: "hello.html",
    name: "attachments",
    task: "Tóm tắt giúp tôi các file này",
    mode: "agent",
    attach: true,
    check: (_r, _m, log) =>
      ["MARK-TXT-1111", "MARK-PDF-2222", "MARK-DOCX-3333", "MARK-XLSX-4444", "MARK-DROP-5555", "IMG=1", "Đã đọc 6 file"].every((k) => log.includes(k)) && !/data\.bin/.test(log.split("Đã đọc")[1] || ""),
  },
  // Agent mode simulates the whole mouse / keyboard range (right / triple / middle click, hover, drag onto an element or a point,
  // box scroll, ctrl+click, Ctrl + wheel, canvas point, uploads into an input, a script-opened chooser or a drop zone, page dialogs).
  {
    site: "interactions.html",
    task: "Thử hết các thao tác trên trang này, tải ảnh đại diện bằng file tôi gửi",
    mode: "agent",
    attachFile: { name: "anh-dai-dien.txt", text: "UPLOAD-OK-7777" },
    check: (r, _m, log) =>
      r && r.rc && r.rename && r.hover && r.hidden && r.dbl && r.multi.join() === "Dòng 1,Dòng 3" && r.scrolled && r.deep && r.dropped && r.slider >= 95 && r.canvas && r.upload === "anh-dai-dien.txt:UPLOAD-OK-7777" && r.page && r.css && r.trusted &&
      // triple / middle click, a link into a background tab, Ctrl + wheel, a drag onto a point, uploads with no file input, dialogs that don't block
      r.triple && r.tripleSel && r.mid && r.opened && r.zoom === 2 && r.pinned && r.picked === "anh-dai-dien.txt:UPLOAD-OK-7777" && r.dropFile === "anh-dai-dien.txt:UPLOAD-OK-7777" && r.cover === "anh-dai-dien.txt:UPLOAD-OK-7777" &&
      // (Playwright dismisses a dialog that does open: confirm → false, prompt → null. OK and "Nhóm A" come from the hooks only.)
      r.alerted && r.confirmed === false && r.confirmed2 === true && r.prompted === "Nhóm A" && log.includes("SAW-DIALOGS"),
  },
  // Agent mode follows the request's scope on a paged quiz: everything (moving on itself) or this page only.
  { site: "native-paged.html", name: "agent: làm hết", task: "Làm hết bài này nhưng đừng nộp", mode: "agent", score: true, check: (r) => r?.score === 6 && !r.submitted },
  { site: "native-paged.html", name: "agent: trang này", task: "Làm trang này thôi", mode: "agent", score: true, check: (r) => r?.score === 3 },
  { site: "hello.html", task: "Điền form liên hệ: tên Nguyen Van A, email a@example.com rồi gửi", mode: "agent", check: (r) => r?.name === "Nguyen Van A" && r?.email === "a@example.com" },
  // Started on a browser page the extension can't read: the agent opens the site in that tab.
  {
    site: "hello.html",
    start: "chrome://version/",
    name: "from a browser page",
    task: "Mở http://localhost:5173/hello.html rồi điền form liên hệ: tên Nguyen Van A, email a@example.com và gửi",
    mode: "agent",
    check: (r) => r?.name === "Nguyen Van A" && r?.email === "a@example.com",
  },
];

if (!fs.existsSync(path.join(EXT, "manifest.json"))) {
  console.error("Build first: npm run build");
  process.exit(1);
}
const fixtures = startFixtures();
const mock = REAL ? null : startMockLLM();
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "fa-e2e-"));
const ctx = await chromium.launchPersistentContext(userData, {
  channel: "chromium",
  headless: process.env.HEADED ? false : true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});

let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const extId = new URL(sw.url()).host;
// A fresh install opens Settings by itself (onInstalled), sometimes in the page we are about to use:
// let it open, close it, then open the panel (again if that navigation still gets cut off).
await ctx.waitForEvent("page", { predicate: (p) => p.url().includes("options.html"), timeout: 3000 }).catch(() => null);
for (const p of ctx.pages()) if (p.url().includes("options.html")) await p.close();
const panel = await ctx.newPage();
for (let i = 0; ; i++) {
  try {
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
    break;
  } catch (e) {
    if (i >= 3 || !/interrupted by another navigation/.test(String(e))) throw e;
    await panel.waitForTimeout(500);
  }
}
const settings = REAL
  ? {
      providers: [{ id: "p_router", name: "9router", preset: "custom", protocol: "openai", baseUrl: process.env.ROUTER_URL || "http://localhost:20128/v1", apiKey: process.env.ROUTER_KEY || "" }],
      models: [{ id: "m", label: "eval", providerId: "p_router", model: process.env.MODEL || "9Router_Turbo" }],
      activeModelId: "m",
    }
  : {
      providers: [{ id: "p_mock", name: "mock", preset: "custom", protocol: "openai", baseUrl: "http://localhost:5199/v1", apiKey: "" }],
      models: [{ id: "m", label: "mock", providerId: "p_mock", model: "mock-fast" }],
      activeModelId: "m",
    };
await panel.evaluate((s) => chrome.storage.local.set({ fa_settings: { ...s, cdpMode: "fallback", language: "vi" } }), settings);

const only = process.argv[2];
const results = [];
for (const c of CASES.filter((c) => !only || c.site.includes(only) || c.name?.includes(only))) {
  await panel.evaluate(() => chrome.storage.local.remove("fa_profiles"));
  const page = await ctx.newPage();
  await page.goto(c.start || `${BASE}/${c.site}`);
  await page.waitForLoadState("load");
  await page.waitForTimeout(300);
  // Match patterns can't name a chrome:// page: compare the URLs.
  const tabId = await panel.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url?.split("?")[0] === url)?.id, page.url().split("?")[0]);
  const ui = await ctx.newPage();
  await ui.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  await page.bringToFront();
  await ui.click("[data-dd=mode]");
  await ui.click(`.dd-menu [data-value=${c.mode}]`);
  await ui.fill("textarea", c.task);
  if (c.flow) {
    await runQuiz(c, page, ui);
    await ui.close();
    await page.close();
    continue;
  }
  if (c.attachFile) {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fa-up-")), c.attachFile.name);
    fs.writeFileSync(p, c.attachFile.text);
    await ui.setInputFiles("[data-attach-input]", [p]);
    await ui.waitForSelector(".composer .att:not(.reading)");
  }
  if (c.attach) {
    const f = makeFiles();
    const png = path.join(f.dir, "anh.png");
    await page.screenshot({ path: png });
    await ui.setInputFiles("[data-attach-input]", [f.txt, f.pdf, f.docx, f.xlsx, png, f.bin]);
    // Drop a file onto the panel, as when dragging it from the desktop.
    await ui.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["Kéo thả: MARK-DROP-5555"], "keo-tha.txt", { type: "text/plain" }));
      document.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
      document.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    for (const end = Date.now() + 20000; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
      const st = await ui.evaluate(() => ({ n: document.querySelectorAll(".composer .att").length, reading: document.querySelectorAll(".composer .att.reading").length }));
      if (st.n === 7 && !st.reading) break;
    }
    const chips = await ui.evaluate(() => [...document.querySelectorAll(".composer .att")].map((e) => `${e.dataset.att}${e.classList.contains("bad") ? " ✗ " + e.title : ""}`));
    if (process.env.VERBOSE) console.log("      chips:", chips.join(" | "));
  }
  const t0 = Date.now();
  await ui.click("button.primary");
  // SHOT=dir: a picture of the site while the agent works (frame, cursor).
  if (process.env.SHOT) {
    await page.bringToFront();
    await page.waitForTimeout(Number(process.env.SHOT_MS || 700));
    await page.screenshot({ path: path.join(process.env.SHOT, `${(c.name || c.site).replace(/[^\w.-]+/g, "_")}.png`), caret: "initial" });
  }
  // The panel publishes per-task metrics on <html data-metrics> when a task ends (not shown in the UI).
  let metrics = "TIMEOUT";
  for (const end = Date.now() + (REAL ? 240_000 : 60_000); Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    const m = await ui.evaluate(() => document.documentElement.dataset.metrics);
    // Playwright's click waits for animation frames, which never come while the panel tab is in the background.
    // Answer the agent's options card: tick an option, or type into "Khác".
    if (c.choose && (await ui.evaluate(() => !!document.querySelector(".choice:not(.done)")))) {
      await ui.evaluate((ch) => {
        const card = document.querySelector(".choice:not(.done)");
        card.querySelector(`[data-opt="${ch.pick || "__other"}"]`).click();
        if (ch.other) {
          const inp = card.querySelector(".other-input");
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(inp, ch.other);
          inp.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }, c.choose);
      await new Promise((r) => setTimeout(r, 100));
      await ui.evaluate(() => document.querySelector(".choice:not(.done) [data-choice-submit]")?.click());
    }
    if (m) {
      metrics = m;
      break;
    }
  }
  const ms = Date.now() - t0;
  const result = c.score
    ? await page.evaluate(() => ({ ...window.score(), submitted: !!window.__result }))
    : await page.evaluate(() => window.__result || null);
  const log = await ui.evaluate(() => [...document.querySelectorAll(".msg,.step")].map((e) => e.textContent).join("\n"));
  // Quiz mode: one model call per screen of questions (checked with the deterministic mock only).
  const calls = Number(/^(\d+) lượt gọi LLM/.exec(metrics)?.[1] ?? -1);
  const callsOk = REAL || c.calls == null || calls === c.calls;
  if (!callsOk) console.log(`      expected ${c.calls} LLM calls, got ${calls}`);
  const pass = callsOk && (c.check ? c.check(result, metrics, log) : (result?.score ?? 0) >= c.min);
  results.push({ site: c.name || c.site, pass, score: result ? `${result.score ?? ""}/${result.total ?? ""}` : "-", ms, metrics: metrics.replace("⏱ ", "") });
  console.log(`${pass ? "PASS" : "FAIL"}  ${(c.name || c.site).padEnd(22)} score=${results.at(-1).score}  ${ms}ms  ${results.at(-1).metrics}`);
  if (!pass || process.env.VERBOSE) console.log(log.split("\n").map((l) => "      " + l).join("\n") + (c.attachFile ? "\n      result: " + JSON.stringify(result) : ""));
  await ui.close();
  await page.close();
}
/** Plays one quiz as the user would: bring up each screen, press Solve, move on. */
async function runQuiz(c, page, ui) {
  const frame = () => (c.frame ? page.frames().find((f) => f.url().includes(c.frame)) : page.mainFrame());
  const t0 = Date.now();
  let calls = 0;
  let last = "";
  const lines = [];
  let ok = true;
  for (const step of c.flow) {
    if (step === "solve") {
      await ui.evaluate(() => {
        delete document.documentElement.dataset.metrics;
        document.querySelector("[data-solve=go]")?.click();
      });
      let m = "";
      for (const end = Date.now() + (REAL ? 120_000 : 30_000); Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
        m = await ui.evaluate(() => (document.querySelector("[data-solve=stop]") ? "" : document.documentElement.dataset.metrics || ""));
        if (m) break;
      }
      calls += Number(/^(\d+) lượt gọi LLM/.exec(m)?.[1] ?? 0);
      last = await ui.evaluate(() => document.querySelector("[data-quiz-line]")?.dataset.quizLine || "");
      lines.push(`[${last}] ` + (await ui.evaluate(() => document.querySelector("[data-quiz-line]")?.textContent || "")) + (m ? "" : " (TIMEOUT)"));
    } else if (step.expect) {
      if (last !== step.expect) ok = false;
    } else if (step.wait) await page.waitForTimeout(step.wait);
    else if (step.scroll) await frame().evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    else if (step.reload) await page.reload({ waitUntil: "load" });
    else
      await frame().evaluate((st) => {
        const el = st.text
          ? [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === st.text)
          : st.shadow
            ? document.querySelector(st.click)?.shadowRoot?.querySelector(st.shadow)
            : document.querySelector(st.click);
        el?.click();
      }, step);
  }
  const ms = Date.now() - t0;
  const result = await frame().evaluate(() => window.__result || (window.score ? window.score() : null));
  const callsOk = REAL || c.calls == null || calls === c.calls;
  if (!callsOk) console.log(`      expected ${c.calls} LLM calls, got ${calls}`);
  const pass = ok && callsOk && (c.check ? c.check(result, lines) : (result?.score ?? 0) >= c.min);
  results.push({ site: c.name || c.site, pass, score: result?.score != null ? `${result.score}/${result.total}` : "-", ms, metrics: `${calls} lượt gọi LLM` });
  console.log(`${pass ? "PASS" : "FAIL"}  ${(c.name || c.site).padEnd(22)} score=${results.at(-1).score}  ${ms}ms  ${calls} lượt gọi LLM`);
  if (!pass || process.env.VERBOSE) console.log(lines.map((l) => "      " + l).join("\n"));
}

if (!only || "theme".includes(only)) {
  // Theme "auto" follows the site: dark page → dark panel, light page → light panel.
  const page = await ctx.newPage();
  await page.goto(`${BASE}/dark.html`);
  const tabId = await panel.evaluate(async (url) => (await chrome.tabs.query({ url })).at(0)?.id, page.url());
  const ui = await ctx.newPage();
  await ui.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  // Poll from Node: in-page waits stall while the panel tab is in the background.
  const themeIs = async (t) => {
    for (const end = Date.now() + 8000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
      if ((await ui.evaluate(() => document.documentElement.dataset.theme)) === t) return true;
    }
    return false;
  };
  const dark = await themeIs("dark");
  await page.goto(`${BASE}/hello.html`);
  const light = await themeIs("light");
  const pass = dark && light;
  results.push({ site: "theme-auto", pass, score: `${+dark + +light}/2`, ms: 0, metrics: "" });
  console.log(`${pass ? "PASS" : "FAIL"}  ${"theme-auto".padEnd(22)} dark site→${dark ? "dark" : "✗"}, light site→${light ? "light" : "✗"}`);
  await ui.close();
  await page.close();
}
if (!only || "transfer".includes(only)) {
  // Clone the setup to another Chrome profile: export (encrypted) in this one, import in a fresh one.
  const KEY = "sk-clone-test-123";
  await panel.evaluate(async (k) => {
    const s = (await chrome.storage.local.get("fa_settings")).fa_settings;
    await chrome.storage.local.set({ fa_settings: { ...s, providers: s.providers.map((p) => ({ ...p, apiKey: k })), models: [...s.models, { id: "m_x", label: "Clone me", providerId: s.providers[0].id, model: "x-model" }], activeModelId: "m_x" } });
  }, KEY);
  const ui = await ctx.newPage();
  await ui.goto(`chrome-extension://${extId}/sidepanel.html`);
  await ui.click("[data-nav=settings]");
  await ui.click("[data-sec=transfer]");
  await ui.click("[data-transfer=export]");
  await ui.fill(".set input[type=password]", "mat-khau-123");
  await ui.click("[data-transfer=create]");
  await ui.waitForSelector("textarea.code", { timeout: 15000 });
  const blob = await ui.inputValue("textarea.code");
  await ui.close();

  const ctx2 = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "fa-e2e-b-")), {
    channel: "chromium",
    headless: process.env.HEADED ? false : true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const sw2 = ctx2.serviceWorkers()[0] || (await ctx2.waitForEvent("serviceworker"));
  const ui2 = await ctx2.newPage();
  await ui2.goto(`chrome-extension://${new URL(sw2.url()).host}/sidepanel.html`);
  await ui2.click("[data-nav=settings]");
  await ui2.click("[data-sec=transfer]");
  await ui2.click("[data-transfer=import]");
  await ui2.fill("textarea.code", blob);
  await ui2.fill(".set input[type=password]", "sai-mat-khau");
  await ui2.click("[data-transfer=apply]");
  const wrong = await ui2.waitForSelector("[data-transfer-msg=error]", { timeout: 15000 }).then((e) => e.textContent());
  await ui2.fill(".set input[type=password]", "mat-khau-123");
  await ui2.click("[data-transfer=apply]");
  await ui2.waitForSelector("[data-transfer-msg=ok]", { timeout: 15000 });
  const got = await ui2.evaluate(async () => (await chrome.storage.local.get("fa_settings")).fa_settings);
  if (process.env.VERBOSE) console.log(JSON.stringify({ key: got?.providers?.map((p) => p.apiKey), active: got?.activeModelId, models: got?.models?.map((m) => m.id) }));
  await ctx2.close();
  const pass = !blob.includes(KEY) && /Sai mật khẩu|Wrong passphrase/.test(wrong) && got?.providers?.[0]?.apiKey === KEY && got?.activeModelId === "m_x" && got?.models?.some((m) => m.model === "x-model");
  results.push({ site: "transfer-clone", pass, score: "-", ms: 0, metrics: "" });
  console.log(`${pass ? "PASS" : "FAIL"}  ${"transfer-clone".padEnd(22)} export ${blob.length} chars · key hidden: ${!blob.includes(KEY)} · wrong pass rejected: ${/Sai mật khẩu|Wrong passphrase/.test(wrong)} · cloned key+models: ${got?.providers?.[0]?.apiKey === KEY && got?.activeModelId === "m_x"}`);
}
await ctx.close();
fixtures.close();
mock?.close();
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed${mock ? ` · mock LLM calls: ${mock.stats.calls}` : ""}`);
fs.writeFileSync(path.join(ROOT, "test-results.json"), JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);

import { defineConfig } from "wxt";
import preact from "@preact/preset-vite";
import { resolve } from "node:path";

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: "src",
  outDir: ".output",
  manifest: {
    name: "FastAgent — Fast BYOK Browser Agent",
    short_name: "FastAgent",
    description:
      "Fast AI browser agent with your own model (9router, OpenAI, Anthropic, OpenRouter, Groq, Gemini, Ollama). Reads the page and fills forms and quizzes with very few model calls.",
    minimum_chrome_version: "116",
    permissions: ["sidePanel", "storage", "unlimitedStorage", "scripting", "tabs", "activeTab", "webNavigation", "debugger"],
    host_permissions: ["<all_urls>"],
    action: { default_title: "Open FastAgent (Alt+Shift+F)" },
    commands: {
      _execute_action: { suggested_key: { default: "Alt+Shift+F" }, description: "Open the FastAgent side panel" },
    },
  },
  // `npm run dev` opens Chrome with the extension loaded (needs the web-ext dev dependency).
  // The profile is kept in .wxt/chrome-data so settings (API keys, models) survive restarts.
  webExt: {
    chromiumProfile: resolve(".wxt/chrome-data"),
    keepProfileChanges: true,
  },
  vite: () => ({ plugins: [preact()] }),
});

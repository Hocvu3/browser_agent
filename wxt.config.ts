import { defineConfig } from "wxt";
import preact from "@preact/preset-vite";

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
  vite: () => ({ plugins: [preact()] }),
});
